package com.example.lgtvremote.discovery

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiManager
import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.ProducerScope
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.channelFlow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.ByteArrayOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.MulticastSocket
import java.net.Socket
import java.util.concurrent.TimeUnit

sealed interface ScanEvent {
    data class StageChanged(val stage: ScanStage, val progress: Float) : ScanEvent
    data class TvFound(val tv: DiscoveredLgTv) : ScanEvent
    data class Completed(val durationMs: Long) : ScanEvent
    data class Failed(val message: String, val isWifiDisconnected: Boolean = false) : ScanEvent
}

interface LgTvScanner {
    fun scan(): Flow<ScanEvent>
}

/**
 * Multi-protocol local LAN discovery engine for LG webOS Smart TVs.
 *
 * Runs SSDP M-SEARCH (239.255.255.250:1900), RFC 6762 mDNS (224.0.0.251:5353),
 * UPnP XML device description fetching, and webOS SSAP TCP port (3000/3001) probes
 * concurrently so discovered TVs stream into the Compose UI immediately.
 */
class AndroidLgWebOsDiscoveryEngine(
    private val context: Context,
    private val activeHostProvider: () -> String,
    private val activeModelProvider: () -> String,
    private val isPairedProvider: (String) -> Boolean,
) : LgTvScanner {

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(1200, TimeUnit.MILLISECONDS)
        .readTimeout(1200, TimeUnit.MILLISECONDS)
        .build()

    override fun scan(): Flow<ScanEvent> = channelFlow {
        val startedAt = System.currentTimeMillis()
        send(ScanEvent.StageChanged(ScanStage.CHECKING_WIFI, 0.1f))

        if (!isWifiConnected()) {
            send(
                ScanEvent.Failed(
                    message = "Connect your phone to the same Wi-Fi network as your LG TV to scan.",
                    isWifiDisconnected = true,
                )
            )
            return@channelFlow
        }

        val activeHost = activeHostProvider().trim()
        val wifiMgr = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val multicastLock = try {
            wifiMgr?.createMulticastLock("lg_webos_compose_discovery")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
            null
        }

        try {
            send(ScanEvent.StageChanged(ScanStage.SCANNING_SSDP, 0.28f))

            coroutineScope {
                val ssdpJob = async(Dispatchers.IO) {
                    runSsdpScan(this@channelFlow, activeHost)
                }
                val mdnsJob = async(Dispatchers.IO) {
                    send(ScanEvent.StageChanged(ScanStage.SCANNING_MDNS, 0.55f))
                    runMdnsScan(this@channelFlow, activeHost)
                }
                val savedProbeJob = async(Dispatchers.IO) {
                    if (LgDiscoveryParser.isValidIpv4(activeHost)) {
                        probeWebOsHost(activeHost)?.let { (port, latency) ->
                            val model = activeModelProvider().ifBlank { "LG webOS TV" }
                            send(
                                ScanEvent.TvFound(
                                    DiscoveredLgTv(
                                        ip = activeHost,
                                        name = if (model.startsWith("LG", ignoreCase = true)) model else "LG $model",
                                        modelName = model,
                                        port = port,
                                        protocol = DiscoveryProtocol.SAVED,
                                        isPaired = isPairedProvider(activeHost),
                                        isActive = true,
                                        latencyMs = latency,
                                    )
                                )
                            )
                        }
                    }
                }

                ssdpJob.await()
                mdnsJob.await()
                send(ScanEvent.StageChanged(ScanStage.VERIFYING_WEBOS, 0.85f))
                savedProbeJob.await()
            }

            val elapsed = (System.currentTimeMillis() - startedAt).coerceAtLeast(1L)
            send(ScanEvent.StageChanged(ScanStage.COMPLETED, 1.0f))
            send(ScanEvent.Completed(durationMs = elapsed))
        } catch (e: Exception) {
            if (isActive) {
                send(
                    ScanEvent.Failed(
                        message = e.localizedMessage ?: "Unable to scan local Wi-Fi network.",
                        isWifiDisconnected = false,
                    )
                )
            }
        } finally {
            try {
                if (multicastLock?.isHeld == true) {
                    multicastLock.release()
                }
            } catch (_: Exception) {
            }
        }
    }.flowOn(Dispatchers.IO)

    private suspend fun runSsdpScan(scope: ProducerScope<ScanEvent>, activeHost: String) {
        val seenLocations = mutableSetOf<String>()
        var socket: DatagramSocket? = null
        try {
            socket = DatagramSocket().apply {
                soTimeout = 700
                reuseAddress = true
            }
            val group = InetAddress.getByName("239.255.255.250")
            val searchTargets = listOf(
                "urn:lge-com:service:webos-second-screen:1",
                "urn:dial-multiscreen-org:service:dial:1",
                "ssdp:all",
            )
            for (st in searchTargets) {
                val payload = (
                    "M-SEARCH * HTTP/1.1\r\n" +
                        "HOST: 239.255.255.250:1900\r\n" +
                        "MAN: \"ssdp:discover\"\r\n" +
                        "MX: 2\r\n" +
                        "ST: $st\r\n\r\n"
                    ).toByteArray(Charsets.UTF_8)
                socket.send(DatagramPacket(payload, payload.size, group, 1900))
            }

            val buffer = ByteArray(4096)
            val deadline = System.currentTimeMillis() + 2400L
            while (scope.isActive && System.currentTimeMillis() < deadline) {
                try {
                    val packet = DatagramPacket(buffer, buffer.size)
                    socket.receive(packet)
                    val ip = packet.address?.hostAddress ?: continue
                    val raw = String(packet.data, 0, packet.length, Charsets.UTF_8)
                    if (!LgDiscoveryParser.isLgWebOsResponse(raw)) continue

                    val serverHeader = LgDiscoveryParser.extractHeader(raw, "SERVER")
                    val usn = LgDiscoveryParser.extractHeader(raw, "USN")
                    val location = LgDiscoveryParser.extractHeader(raw, "LOCATION")
                    val webOsVersion = LgDiscoveryParser.extractWebOsVersion(serverHeader ?: raw)

                    val probe = probeWebOsHost(ip)
                    val initialTv = DiscoveredLgTv(
                        ip = ip,
                        name = if (ip == activeHost && activeModelProvider().isNotBlank()) {
                            activeModelProvider()
                        } else {
                            "LG webOS TV ($ip)"
                        },
                        modelName = "LG webOS TV",
                        webOsVersion = webOsVersion,
                        usn = usn,
                        port = probe?.first ?: 3000,
                        protocol = DiscoveryProtocol.SSDP,
                        isPaired = isPairedProvider(ip),
                        isActive = ip == activeHost,
                        latencyMs = probe?.second,
                    )
                    scope.send(ScanEvent.TvFound(initialTv))

                    // Enrich asynchronously with UPnP XML friendlyName and modelName
                    if (!location.isNullOrBlank() && seenLocations.add(location)) {
                        val upnp = fetchUpnpDescription(location)
                        if (upnp != null) {
                            val friendly = upnp.friendlyName?.takeIf { it.isNotBlank() } ?: initialTv.name
                            val model = upnp.modelName
                                ?: upnp.modelNumber
                                ?: initialTv.modelName
                            scope.send(
                                ScanEvent.TvFound(
                                    initialTv.copy(
                                        name = friendly,
                                        modelName = model,
                                    )
                                )
                            )
                        }
                    }
                } catch (_: Exception) {
                    // Socket timeout on individual read; continue until deadline
                }
            }
        } catch (_: Exception) {
        } finally {
            try {
                socket?.close()
            } catch (_: Exception) {
            }
        }
    }

    private suspend fun runMdnsScan(scope: ProducerScope<ScanEvent>, activeHost: String) {
        var socket: MulticastSocket? = null
        try {
            val mdnsGroup = InetAddress.getByName("224.0.0.251")
            val queryBytes = buildMdnsPtrQuery(
                listOf(
                    "_webos._tcp.local",
                    "_lg-smart-tv._tcp.local",
                )
            )
            socket = MulticastSocket().apply {
                soTimeout = 700
                timeToLive = 255
            }
            val querySentAt = System.currentTimeMillis()
            socket.send(DatagramPacket(queryBytes, queryBytes.size, mdnsGroup, 5353))

            val buffer = ByteArray(4096)
            val deadline = System.currentTimeMillis() + 2000L
            while (scope.isActive && System.currentTimeMillis() < deadline) {
                try {
                    val packet = DatagramPacket(buffer, buffer.size)
                    socket.receive(packet)
                    val ip = packet.address?.hostAddress ?: continue
                    val rawAscii = String(packet.data, 0, packet.length, Charsets.ISO_8859_1)
                    if (!LgDiscoveryParser.isLgWebOsResponse(rawAscii)) continue

                    val rttMs = (System.currentTimeMillis() - querySentAt).toInt().coerceIn(1, 2000)
                    val friendly = LgDiscoveryParser.extractMdnsFriendlyName(rawAscii, ip)
                    val probe = probeWebOsHost(ip)
                    scope.send(
                        ScanEvent.TvFound(
                            DiscoveredLgTv(
                                ip = ip,
                                name = friendly,
                                modelName = "LG webOS TV",
                                webOsVersion = LgDiscoveryParser.extractWebOsVersion(rawAscii),
                                port = probe?.first ?: 3000,
                                protocol = DiscoveryProtocol.MDNS,
                                isPaired = isPairedProvider(ip),
                                isActive = ip == activeHost,
                                latencyMs = probe?.second ?: rttMs,
                            )
                        )
                    )
                } catch (_: Exception) {
                    // Socket timeout; loop until deadline
                }
            }
        } catch (_: Exception) {
        } finally {
            try {
                socket?.close()
            } catch (_: Exception) {
            }
        }
    }

    private suspend fun fetchUpnpDescription(locationUrl: String): UpnpTvInfo? {
        return withTimeoutOrNull(1300L) {
            try {
                val request = Request.Builder().url(locationUrl).get().build()
                httpClient.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) return@withTimeoutOrNull null
                    val body = response.body?.string().orEmpty()
                    LgDiscoveryParser.parseUpnpDeviceDescription(body)
                }
            } catch (_: Exception) {
                null
            }
        }
    }

    /**
     * Checks LG webOS SSAP ports (3000 plaintext / 3001 TLS) to verify reachability and measure latency.
     */
    private fun probeWebOsHost(ip: String): Pair<Int, Int>? {
        val ports = intArrayOf(3000, 3001)
        for (port in ports) {
            val start = System.currentTimeMillis()
            try {
                Socket().use { socket ->
                    socket.connect(InetSocketAddress(ip, port), 450)
                    val latency = (System.currentTimeMillis() - start).toInt().coerceAtLeast(1)
                    return port to latency
                }
            } catch (_: Exception) {
            }
        }
        return null
    }

    private fun isWifiConnected(): Boolean {
        return try {
            val cm = context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                ?: return true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                val network = cm.activeNetwork ?: return false
                val caps = cm.getNetworkCapabilities(network) ?: return false
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
            } else {
                @Suppress("DEPRECATION")
                val info = cm.activeNetworkInfo
                @Suppress("DEPRECATION")
                info != null && info.isConnected && info.type == ConnectivityManager.TYPE_WIFI
            }
        } catch (_: Exception) {
            true
        }
    }

    private fun buildMdnsPtrQuery(services: List<String>): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(
            byteArrayOf(
                0, 0, 0, 0,
                ((services.size shr 8) and 0xFF).toByte(),
                (services.size and 0xFF).toByte(),
                0, 0, 0, 0, 0, 0,
            )
        )
        for (service in services) {
            for (label in service.split('.').filter { it.isNotEmpty() }) {
                val bytes = label.toByteArray(Charsets.UTF_8)
                out.write(bytes.size and 0xFF)
                out.write(bytes)
            }
            out.write(0)
            out.write(byteArrayOf(0x00, 0x0C)) // PTR
            out.write(byteArrayOf(0x80.toByte(), 0x01)) // IN + QU
        }
        return out.toByteArray()
    }
}
