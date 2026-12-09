package com.example.lgtvremote.mirror

import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.security.MessageDigest
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/**
 * Lightweight embedded HTTP server that serves a tokenized fullscreen TV viewer page
 * and a low-latency MJPEG stream (`multipart/x-mixed-replace`) over the local Wi-Fi network.
 */
class ScreenMirrorHttpServer(
    private val sessionToken: String,
    private val preferredPort: Int = 8765
) {
    companion object {
        private const val BOUNDARY = "ssjclickframe"
        private const val MAX_CLIENTS = 4
        private const val MAX_FRAME_BYTES = 2 * 1024 * 1024
    }

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private val clientPool: ExecutorService = Executors.newCachedThreadPool()
    private val activeStreams = CopyOnWriteArrayList<StreamClient>()
    private val latestFrame = AtomicReference<ByteArray?>(null)
    private val frameSequence = AtomicLong(0L)

    @Volatile
    var boundPort: Int = 0
        private set

    private class StreamClient(val socket: Socket, val out: OutputStream) {
        val lock = Any()
    }

    fun start(): Int {
        if (!running.compareAndSet(false, true)) return boundPort
        val ss = try {
            ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress("0.0.0.0", preferredPort))
            }
        } catch (_: Exception) {
            ServerSocket().apply {
                reuseAddress = true
                bind(InetSocketAddress("0.0.0.0", 0))
            }
        }
        serverSocket = ss
        boundPort = ss.localPort

        acceptThread = Thread({
            while (running.get()) {
                try {
                    val sock = ss.accept()
                    sock.soTimeout = 10_000
                    sock.tcpNoDelay = true
                    clientPool.execute { handleConnection(sock) }
                } catch (_: Exception) {
                    if (!running.get()) break
                }
            }
        }, "ScreenMirrorHttpAccept").apply {
            isDaemon = true
            start()
        }
        return boundPort
    }

    fun publishJpegFrame(jpegBytes: ByteArray) {
        if (!running.get()) return
        if (jpegBytes.size < 4 || jpegBytes.size > MAX_FRAME_BYTES) return
        // Verify JPEG SOI marker (0xFF 0xD8)
        if (jpegBytes[0] != 0xFF.toByte() || jpegBytes[1] != 0xD8.toByte()) return

        latestFrame.set(jpegBytes)
        frameSequence.incrementAndGet()

        val header = buildString {
            append("--").append(BOUNDARY).append("\r\n")
            append("Content-Type: image/jpeg\r\n")
            append("Content-Length: ").append(jpegBytes.size).append("\r\n\r\n")
        }.toByteArray(Charsets.US_ASCII)
        val trailer = "\r\n".toByteArray(Charsets.US_ASCII)

        for (client in activeStreams) {
            try {
                synchronized(client.lock) {
                    client.out.write(header)
                    client.out.write(jpegBytes)
                    client.out.write(trailer)
                    client.out.flush()
                }
            } catch (_: Exception) {
                activeStreams.remove(client)
                try { client.socket.close() } catch (_: Exception) {}
            }
        }
    }

    fun viewerCount(): Int = activeStreams.size

    fun totalFramesPublished(): Long = frameSequence.get()

    fun stop() {
        if (!running.compareAndSet(true, false)) return
        for (client in activeStreams) {
            try { client.socket.close() } catch (_: Exception) {}
        }
        activeStreams.clear()
        try { serverSocket?.close() } catch (_: Exception) {}
        serverSocket = null
        boundPort = 0
        latestFrame.set(null)
    }

    private fun handleConnection(socket: Socket) {
        var keepOpen = false
        try {
            val reader = BufferedReader(InputStreamReader(socket.getInputStream(), Charsets.US_ASCII))
            val requestLine = reader.readLine() ?: return
            // Drain headers up to empty line (bounded to avoid slowloris/header flood)
            var headerLines = 0
            while (headerLines < 40) {
                val line = reader.readLine() ?: break
                if (line.isEmpty()) break
                headerLines++
            }

            val parts = requestLine.split(" ")
            if (parts.size < 2 || parts[0] != "GET") {
                writeSimpleResponse(socket.getOutputStream(), "405 Method Not Allowed", "text/plain", "Method Not Allowed")
                return
            }

            val fullPath = parts[1]
            val pathOnly = fullPath.substringBefore('?')
            val query = fullPath.substringAfter('?', "")
            val tokenParam = extractQueryParam(query, "token")

            if (!constantTimeEquals(tokenParam, sessionToken)) {
                writeSimpleResponse(socket.getOutputStream(), "403 Forbidden", "text/plain", "Invalid or missing mirror token")
                return
            }

            when (pathOnly) {
                "/", "/mirror" -> {
                    val html = renderTvViewerHtml(sessionToken)
                    writeSimpleResponse(socket.getOutputStream(), "200 OK", "text/html; charset=utf-8", html)
                }
                "/stream" -> {
                    if (activeStreams.size >= MAX_CLIENTS) {
                        writeSimpleResponse(socket.getOutputStream(), "503 Service Unavailable", "text/plain", "Viewer limit reached")
                        return
                    }
                    socket.soTimeout = 0
                    val out = socket.getOutputStream()
                    val respHeaders = buildString {
                        append("HTTP/1.1 200 OK\r\n")
                        append("Content-Type: multipart/x-mixed-replace; boundary=").append(BOUNDARY).append("\r\n")
                        append("Cache-Control: no-store, no-cache, must-revalidate\r\n")
                        append("Pragma: no-cache\r\n")
                        append("Connection: close\r\n\r\n")
                    }.toByteArray(Charsets.US_ASCII)
                    out.write(respHeaders)
                    out.flush()

                    val client = StreamClient(socket, out)
                    activeStreams.add(client)
                    keepOpen = true

                    // Push the most recent frame immediately so the TV paints without waiting
                    latestFrame.get()?.let { frame ->
                        try {
                            val hdr = buildString {
                                append("--").append(BOUNDARY).append("\r\n")
                                append("Content-Type: image/jpeg\r\n")
                                append("Content-Length: ").append(frame.size).append("\r\n\r\n")
                            }.toByteArray(Charsets.US_ASCII)
                            synchronized(client.lock) {
                                out.write(hdr)
                                out.write(frame)
                                out.write("\r\n".toByteArray(Charsets.US_ASCII))
                                out.flush()
                            }
                        } catch (_: Exception) {
                            activeStreams.remove(client)
                            keepOpen = false
                        }
                    }
                }
                "/health" -> {
                    val json = """{"ok":true,"viewers":${activeStreams.size},"frames":${frameSequence.get()}}"""
                    writeSimpleResponse(socket.getOutputStream(), "200 OK", "application/json", json)
                }
                else -> {
                    writeSimpleResponse(socket.getOutputStream(), "404 Not Found", "text/plain", "Not Found")
                }
            }
        } catch (_: Exception) {
            keepOpen = false
        } finally {
            if (!keepOpen) {
                try { socket.close() } catch (_: Exception) {}
            }
        }
    }

    private fun extractQueryParam(query: String, key: String): String {
        if (query.isEmpty()) return ""
        for (pair in query.split('&')) {
            val idx = pair.indexOf('=')
            if (idx > 0 && pair.substring(0, idx) == key) {
                return pair.substring(idx + 1).trim()
            }
        }
        return ""
    }

    private fun constantTimeEquals(a: String, b: String): Boolean {
        if (a.isEmpty() || b.isEmpty()) return false
        return MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))
    }

    private fun writeSimpleResponse(out: OutputStream, status: String, contentType: String, body: String) {
        val bytes = body.toByteArray(Charsets.UTF_8)
        val headers = buildString {
            append("HTTP/1.1 ").append(status).append("\r\n")
            append("Content-Type: ").append(contentType).append("\r\n")
            append("Content-Length: ").append(bytes.size).append("\r\n")
            append("Cache-Control: no-store\r\n")
            append("Connection: close\r\n\r\n")
        }.toByteArray(Charsets.US_ASCII)
        out.write(headers)
        out.write(bytes)
        out.flush()
    }

    private fun renderTvViewerHtml(token: String): String {
        val safeToken = token.replace(Regex("[^a-fA-F0-9]"), "")
        return """
            <!doctype html>
            <html lang="en">
            <head>
              <meta charset="utf-8" />
              <meta name="viewport" content="width=device-width,initial-scale=1" />
              <title>SSJ Click Screen Mirror</title>
              <style>
                html, body { margin:0; padding:0; width:100%; height:100%; background:#000; overflow:hidden; display:flex; align-items:center; justify-content:center; font-family:system-ui,sans-serif; }
                img#screen { max-width:100vw; max-height:100vh; width:100%; height:100%; object-fit:contain; background:#000; }
                #badge { position:fixed; top:16px; right:20px; background:rgba(12,16,26,0.72); color:#e2e8f0; border:1px solid rgba(255,255,255,0.16); border-radius:999px; padding:6px 12px; font-size:12px; opacity:0.85; transition:opacity 0.6s; }
              </style>
            </head>
            <body>
              <img id="screen" src="/stream?token=$safeToken" alt="Mirrored Mobile Screen" />
              <div id="badge">Live Screen Mirror</div>
              <script>
                setTimeout(function () { var b = document.getElementById('badge'); if (b) b.style.opacity = '0'; }, 4000);
                var img = document.getElementById('screen');
                img.onerror = function () { setTimeout(function () { img.src = '/stream?token=$safeToken&r=' + Date.now(); }, 1500); };
              </script>
            </body>
            </html>
        """.trimIndent()
    }
}
