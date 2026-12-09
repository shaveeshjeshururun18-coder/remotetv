package com.example.lgtvremote.mirror

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.util.DisplayMetrics
import android.view.WindowManager
import com.example.lgtvremote.MainActivity
import com.example.lgtvremote.R
import com.example.lgtvremote.UniversalTvBridge
import com.example.lgtvremote.widget.TvWidgetDispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.security.SecureRandom
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Foreground MediaProjection service that captures the Android device screen via
 * VirtualDisplay + ImageReader, encodes frames as JPEG at a throttled FPS, streams them
 * over a tokenized local Wi-Fi MJPEG server, and automatically opens the mirror URL on
 * the connected Smart TV (LG webOS or UniversalTvBridge brands).
 */
class ScreenMirrorService : Service() {

    companion object {
        const val ACTION_START = "com.example.lgtvremote.mirror.ACTION_START"
        const val ACTION_STOP = "com.example.lgtvremote.mirror.ACTION_STOP"

        const val EXTRA_RESULT_CODE = "result_code"
        const val EXTRA_RESULT_DATA = "result_data"
        const val EXTRA_TV_IP = "tv_ip"
        const val EXTRA_TV_BRAND = "tv_brand"
        const val EXTRA_QUALITY = "quality"
        const val EXTRA_FPS = "fps"
        const val EXTRA_JPEG_QUALITY = "jpeg_quality"

        private const val CHANNEL_ID = "ssj_screen_mirror_channel"
        private const val NOTIFICATION_ID = 4021

        @Volatile
        var isMirroring: Boolean = false
            private set

        @Volatile
        var activeViewerUrl: String = ""
            private set

        @Volatile
        var activeStreamUrl: String = ""
            private set

        @Volatile
        var activeQuality: String = "720p"
            private set

        @Volatile
        var activeFps: Int = 15
            private set

        @Volatile
        var activeTvTarget: String = ""
            private set

        @Volatile
        var lastErrorMessage: String = ""
            private set

        private val stateListeners = mutableSetOf<(JSONObject) -> Unit>()

        fun addStateListener(listener: (JSONObject) -> Unit) {
            synchronized(stateListeners) { stateListeners.add(listener) }
        }

        fun removeStateListener(listener: (JSONObject) -> Unit) {
            synchronized(stateListeners) { stateListeners.remove(listener) }
        }

        fun getStatusJson(): JSONObject = JSONObject().apply {
            put("active", isMirroring)
            put("viewerUrl", activeViewerUrl)
            put("streamUrl", activeStreamUrl)
            put("quality", activeQuality)
            put("fps", activeFps)
            put("tvTarget", activeTvTarget)
            put("error", lastErrorMessage)
            put("transport", "android_mediaprojection_mjpeg")
        }

        private fun notifyListeners() {
            val snap = getStatusJson()
            val copy = synchronized(stateListeners) { stateListeners.toList() }
            for (listener in copy) {
                try { listener(snap) } catch (_: Exception) {}
            }
        }
    }

    private var mediaProjection: MediaProjection? = null
    private var virtualDisplay: VirtualDisplay? = null
    private var imageReader: ImageReader? = null
    private var httpServer: ScreenMirrorHttpServer? = null
    private var captureThread: HandlerThread? = null
    private var captureHandler: Handler? = null

    private val stopping = AtomicBoolean(false)
    private val lastFrameMs = AtomicLong(0L)
    private var minFrameIntervalMs: Long = 66L
    private var jpegQuality: Int = 68

    private val projectionCallback = object : MediaProjection.Callback() {
        override fun onStop() {
            stopMirroringSession()
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopMirroringSession()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, Activity.RESULT_CANCELED)
                val resultData: Intent? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra(EXTRA_RESULT_DATA)
                }
                if (resultCode != Activity.RESULT_OK || resultData == null) {
                    lastErrorMessage = "Screen capture permission was not granted."
                    notifyListeners()
                    stopSelf()
                    return START_NOT_STICKY
                }

                val tvIp = intent.getStringExtra(EXTRA_TV_IP)?.trim().orEmpty()
                val tvBrand = intent.getStringExtra(EXTRA_TV_BRAND)?.trim()?.lowercase().orEmpty().ifBlank { "lg" }
                val quality = intent.getStringExtra(EXTRA_QUALITY)?.trim()?.lowercase().orEmpty().ifBlank { "720p" }
                val fps = intent.getIntExtra(EXTRA_FPS, 15).coerceIn(5, 30)
                val jpegQ = intent.getIntExtra(EXTRA_JPEG_QUALITY, 68).coerceIn(40, 90)

                startForegroundWithProjectionType(tvIp)
                startMirroringSession(resultCode, resultData, tvIp, tvBrand, quality, fps, jpegQ)
                return START_NOT_STICKY
            }
            else -> {
                stopSelf()
                return START_NOT_STICKY
            }
        }
    }

    private fun startForegroundWithProjectionType(tvIp: String) {
        ensureNotificationChannel()
        val notification = buildNotification(tvIp)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    getString(R.string.mirror_channel_name),
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = getString(R.string.mirror_channel_desc)
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }

    private fun buildNotification(tvIp: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            101,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = Intent(this, ScreenMirrorService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            102,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val subtitle = if (tvIp.isNotBlank()) {
            "Streaming phone screen to TV ($tvIp)"
        } else {
            "Streaming phone screen over local Wi-Fi"
        }

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        return builder
            .setContentTitle(getString(R.string.mirror_notification_title))
            .setContentText(subtitle)
            .setSmallIcon(R.drawable.ic_widget_power)
            .setOngoing(true)
            .setContentIntent(openPending)
            .addAction(
                Notification.Action.Builder(
                    null,
                    getString(R.string.mirror_stop_action),
                    stopPending
                ).build()
            )
            .build()
    }

    private fun startMirroringSession(
        resultCode: Int,
        resultData: Intent,
        tvIp: String,
        tvBrand: String,
        quality: String,
        fps: Int,
        jpegQ: Int
    ) {
        stopCaptureResourcesOnly()
        stopping.set(false)
        lastErrorMessage = ""

        try {
            val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val projection = mpm.getMediaProjection(resultCode, resultData)
            if (projection == null) {
                lastErrorMessage = "Unable to initialize MediaProjection session."
                notifyListeners()
                stopSelf()
                return
            }

            val token = generateSecureToken()
            val server = ScreenMirrorHttpServer(token)
            val port = server.start()
            val lanIp = resolveLocalWifiIpv4() ?: "127.0.0.1"

            val (captureW, captureH, densityDpi) = computeCaptureDimensions(quality)
            minFrameIntervalMs = (1000L / fps.coerceIn(5, 30)).coerceAtLeast(33L)
            jpegQuality = jpegQ.coerceIn(40, 90)

            val thread = HandlerThread("SSJMirrorCapture").apply { start() }
            val handler = Handler(thread.looper)
            captureThread = thread
            captureHandler = handler

            projection.registerCallback(projectionCallback, handler)

            val reader = ImageReader.newInstance(captureW, captureH, PixelFormat.RGBA_8888, 2)
            reader.setOnImageAvailableListener({ r ->
                val image = try { r.acquireLatestImage() } catch (_: Exception) { null } ?: return@setOnImageAvailableListener
                try {
                    val now = System.currentTimeMillis()
                    if (now - lastFrameMs.get() < minFrameIntervalMs) {
                        return@setOnImageAvailableListener
                    }
                    lastFrameMs.set(now)

                    val plane = image.planes[0]
                    val buffer = plane.buffer
                    val pixelStride = plane.pixelStride
                    val rowStride = plane.rowStride
                    val rowPadding = rowStride - pixelStride * captureW

                    val rawBmp = Bitmap.createBitmap(
                        captureW + rowPadding / pixelStride,
                        captureH,
                        Bitmap.Config.ARGB_8888
                    )
                    rawBmp.copyPixelsFromBuffer(buffer)

                    val finalBmp = if (rawBmp.width != captureW) {
                        val cropped = Bitmap.createBitmap(rawBmp, 0, 0, captureW, captureH)
                        rawBmp.recycle()
                        cropped
                    } else {
                        rawBmp
                    }

                    val baos = ByteArrayOutputStream(64 * 1024)
                    finalBmp.compress(Bitmap.CompressFormat.JPEG, jpegQuality, baos)
                    finalBmp.recycle()

                    server.publishJpegFrame(baos.toByteArray())
                } catch (_: Exception) {
                } finally {
                    try { image.close() } catch (_: Exception) {}
                }
            }, handler)

            val vDisplay = projection.createVirtualDisplay(
                "SSJClickScreenMirror",
                captureW,
                captureH,
                densityDpi,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                reader.surface,
                null,
                handler
            )

            mediaProjection = projection
            imageReader = reader
            virtualDisplay = vDisplay
            httpServer = server

            activeQuality = quality
            activeFps = fps
            activeTvTarget = tvIp
            activeViewerUrl = "http://$lanIp:$port/mirror?token=$token"
            activeStreamUrl = "http://$lanIp:$port/stream?token=$token"
            isMirroring = true
            notifyListeners()

            // Automatically open the mirror receiver page on the connected Smart TV
            if (tvIp.isNotBlank() && TvWidgetDispatcher.isPrivateLanIpv4(tvIp)) {
                val targetUrl = activeViewerUrl
                Thread({
                    openMirrorUrlOnTv(tvIp, tvBrand, targetUrl)
                }, "ScreenMirrorTvLaunch").start()
            }
        } catch (e: Exception) {
            lastErrorMessage = e.message ?: "Failed to start screen mirroring."
            stopMirroringSession()
        }
    }

    private fun computeCaptureDimensions(quality: String): Triple<Int, Int, Int> {
        val wm = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
        val metrics = DisplayMetrics()
        @Suppress("DEPRECATION")
        wm?.defaultDisplay?.getRealMetrics(metrics)
        val rawW = if (metrics.widthPixels > 0) metrics.widthPixels else 1080
        val rawH = if (metrics.heightPixels > 0) metrics.heightPixels else 1920
        val dpi = if (metrics.densityDpi > 0) metrics.densityDpi else 320

        val maxLongEdge = when (quality) {
            "480p" -> 854
            "1080p" -> 1920
            else -> 1280
        }
        val longEdge = maxOf(rawW, rawH)
        val scale = if (longEdge > maxLongEdge) maxLongEdge.toFloat() / longEdge.toFloat() else 1f
        val w = ((rawW * scale).toInt() and 0xFFFE).coerceAtLeast(320)
        val h = ((rawH * scale).toInt() and 0xFFFE).coerceAtLeast(320)
        return Triple(w, h, dpi)
    }

    private fun openMirrorUrlOnTv(tvIp: String, tvBrand: String, mirrorUrl: String) {
        try {
            if (tvBrand == "lg" || tvBrand == "webos") {
                sendLgWebOsOpenUrl(tvIp, mirrorUrl)
            } else {
                val bridge = UniversalTvBridge(applicationContext)
                bridge.setActiveTarget(tvBrand, tvIp)
                bridge.dispatchAction(
                    JSONObject()
                        .put("action", "open_url")
                        .put("url", mirrorUrl)
                )
            }
        } catch (_: Exception) {}
    }

    private fun sendLgWebOsOpenUrl(tvIp: String, mirrorUrl: String) {
        val prefs = applicationContext.getSharedPreferences("lgtv_prefs", Context.MODE_PRIVATE)
        val clientKey = prefs.getString("client_key", "") ?: ""
        val client = OkHttpClient.Builder()
            .connectTimeout(3, TimeUnit.SECONDS)
            .readTimeout(4, TimeUnit.SECONDS)
            .build()
        val latch = CountDownLatch(1)
        val req = Request.Builder().url("ws://$tvIp:3000").build()
        val ws = client.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                val regPayload = JSONObject().apply {
                    put("pairingType", "PROMPT")
                    if (clientKey.isNotBlank()) put("client-key", clientKey)
                    put(
                        "manifest",
                        JSONObject()
                            .put("manifestVersion", 1)
                            .put(
                                "permissions",
                                org.json.JSONArray(listOf("LAUNCH", "LAUNCH_WEBAPP", "CONTROL_DISPLAY"))
                            )
                    )
                }
                val reg = JSONObject()
                    .put("id", "mirror_reg")
                    .put("type", "register")
                    .put("payload", regPayload)
                webSocket.send(reg.toString())
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    val obj = JSONObject(text)
                    val type = obj.optString("type")
                    val id = obj.optString("id")
                    if (type == "registered") {
                        val openCmd = JSONObject()
                            .put("id", "mirror_open")
                            .put("type", "request")
                            .put("uri", "ssap://system.launcher/open")
                            .put("payload", JSONObject().put("target", mirrorUrl))
                        webSocket.send(openCmd.toString())
                    } else if (id == "mirror_open" && (type == "response" || type == "error")) {
                        latch.countDown()
                        webSocket.close(1000, "done")
                    }
                } catch (_: Exception) {}
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                latch.countDown()
            }
        })
        try {
            latch.await(4, TimeUnit.SECONDS)
        } catch (_: Exception) {
        } finally {
            try { ws.close(1000, "cleanup") } catch (_: Exception) {}
            client.dispatcher.executorService.shutdown()
        }
    }

    private fun resolveLocalWifiIpv4(): String? {
        try {
            val interfaces = NetworkInterface.getNetworkInterfaces() ?: return null
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback || iface.isVirtual) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (TvWidgetDispatcher.isPrivateLanIpv4(ip)) {
                            return ip
                        }
                    }
                }
            }
        } catch (_: Exception) {}
        return null
    }

    private fun generateSecureToken(): String {
        val bytes = ByteArray(16)
        SecureRandom().nextBytes(bytes)
        val sb = StringBuilder(32)
        for (b in bytes) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }

    private fun stopCaptureResourcesOnly() {
        try { virtualDisplay?.release() } catch (_: Exception) {}
        virtualDisplay = null

        try { imageReader?.close() } catch (_: Exception) {}
        imageReader = null

        try {
            mediaProjection?.unregisterCallback(projectionCallback)
            mediaProjection?.stop()
        } catch (_: Exception) {}
        mediaProjection = null

        try { httpServer?.stop() } catch (_: Exception) {}
        httpServer = null

        try { captureThread?.quitSafely() } catch (_: Exception) {}
        captureThread = null
        captureHandler = null
    }

    private fun stopMirroringSession() {
        if (!stopping.compareAndSet(false, true)) return
        stopCaptureResourcesOnly()
        isMirroring = false
        activeViewerUrl = ""
        activeStreamUrl = ""
        activeTvTarget = ""
        notifyListeners()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    override fun onDestroy() {
        stopMirroringSession()
        super.onDestroy()
    }
}
