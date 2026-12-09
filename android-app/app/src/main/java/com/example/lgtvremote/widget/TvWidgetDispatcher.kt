package com.example.lgtvremote.widget

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import com.example.lgtvremote.UniversalTvBridge
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.security.cert.X509Certificate
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

data class WidgetSnapshot(
    val tvLabel: String,
    val brand: String,
    val volume: Int,
    val muted: Boolean,
    val powerOn: Boolean,
    val statusText: String
)

/**
 * Headless background command dispatcher for the Android Home Screen Widget.
 * Executes Power, Mute, and Volume commands over local Wi-Fi without launching MainActivity.
 * Supports LG webOS (one-shot SSAP WebSocket + Wake-on-LAN), PC Server relay mode,
 * and all additional TV brands through UniversalTvBridge / TvProtocolRegistry.
 */
class TvWidgetDispatcher(private val context: Context) {

    private val appContext = context.applicationContext
    private val lgPrefs = appContext.getSharedPreferences("lgtv_prefs", Context.MODE_PRIVATE)
    private val widgetPrefs = appContext.getSharedPreferences("tv_widget_prefs", Context.MODE_PRIVATE)
    private val universalBridge = UniversalTvBridge(appContext)
    private val http: OkHttpClient = createClient()

    fun readSnapshot(): WidgetSnapshot {
        val brand = universalBridge.activeBrand.ifBlank { "lg" }
        val host = if (brand != "lg" && universalBridge.activeIp.isNotBlank()) {
            universalBridge.activeIp
        } else {
            lgPrefs.getString("tv_host", "192.168.1.2") ?: "192.168.1.2"
        }
        val defaultLabel = "${brandDisplayName(brand)} · $host"
        val tvLabel = widgetPrefs.getString("tv_label", defaultLabel)?.ifBlank { defaultLabel } ?: defaultLabel
        val volume = widgetPrefs.getInt("volume", 20).coerceIn(0, 100)
        val muted = widgetPrefs.getBoolean("muted", false)
        val powerOn = widgetPrefs.getBoolean("power_on", true)
        val statusText = widgetPrefs.getString("status_text", if (muted) "Muted" else if (powerOn) "Ready" else "Standby")
            ?: "Ready"
        return WidgetSnapshot(tvLabel, brand, volume, muted, powerOn, statusText)
    }

    fun saveFromApp(
        tvLabel: String? = null,
        brand: String? = null,
        volume: Int? = null,
        muted: Boolean? = null,
        powerOn: Boolean? = null,
        statusText: String? = null
    ): WidgetSnapshot {
        val editor = widgetPrefs.edit()
        if (!tvLabel.isNullOrBlank()) editor.putString("tv_label", tvLabel.trim())
        if (!brand.isNullOrBlank()) editor.putString("brand", brand.trim().lowercase())
        if (volume != null) editor.putInt("volume", volume.coerceIn(0, 100))
        if (muted != null) editor.putBoolean("muted", muted)
        if (powerOn != null) editor.putBoolean("power_on", powerOn)
        if (!statusText.isNullOrBlank()) editor.putString("status_text", statusText.trim())
        editor.apply()
        return readSnapshot()
    }

    /**
     * Executes an allowlisted quick-access widget command and returns the updated snapshot.
     */
    fun executeWidgetAction(actionKey: String): WidgetSnapshot {
        if (!ALLOWED_ACTIONS.contains(actionKey)) {
            return readSnapshot()
        }

        triggerHapticFeedback(actionKey)
        val current = readSnapshot()
        var nextVolume = current.volume
        var nextMuted = current.muted
        var nextPower = current.powerOn
        var statusLabel = "Sent"

        when (actionKey) {
            ACTION_VOL_UP -> {
                nextVolume = (current.volume + 1).coerceIn(0, 100)
                nextMuted = false
                statusLabel = "Vol $nextVolume%"
            }
            ACTION_VOL_DOWN -> {
                nextVolume = (current.volume - 1).coerceIn(0, 100)
                statusLabel = "Vol $nextVolume%"
            }
            ACTION_MUTE -> {
                nextMuted = !current.muted
                statusLabel = if (nextMuted) "Muted" else "Unmuted"
            }
            ACTION_POWER -> {
                nextPower = !current.powerOn
                statusLabel = if (nextPower) "Waking TV" else "Power Off"
            }
        }

        val delivered = dispatchToActiveTv(actionKey, nextMuted, nextPower)
        val finalStatus = if (delivered) statusLabel else "TV Offline"

        return saveFromApp(
            volume = nextVolume,
            muted = nextMuted,
            powerOn = nextPower,
            statusText = finalStatus
        )
    }

    private fun dispatchToActiveTv(actionKey: String, targetMuted: Boolean, targetPowerOn: Boolean): Boolean {
        val connMode = lgPrefs.getString("conn_mode", "direct") ?: "direct"
        if (connMode == "pc") {
            val pcUrl = (lgPrefs.getString("pc_url", "") ?: "").trim().trimEnd('/')
            return forwardToPcServer(pcUrl, actionKey, targetMuted, targetPowerOn)
        }

        val activeBrand = universalBridge.activeBrand.ifBlank { "lg" }
        val activeBridgeIp = universalBridge.activeIp.trim()
        if (activeBrand != "lg" && activeBridgeIp.isNotBlank()) {
            if (!isPrivateLanIpv4(activeBridgeIp)) return false
            val payload = buildBridgePayload(actionKey, targetMuted, targetPowerOn)
            val res = JSONObject(universalBridge.dispatchAction(payload))
            return res.optBoolean("ok", false)
        }

        val host = (lgPrefs.getString("tv_host", "192.168.1.2") ?: "192.168.1.2").trim()
        val mac = (lgPrefs.getString("tv_mac", "") ?: "").trim()
        if (!isPrivateLanIpv4(host)) return false

        if (actionKey == ACTION_POWER && targetPowerOn) {
            val woken = sendWakeOnLan(mac, host)
            if (woken) return true
        }

        val clientKey = lgPrefs.getString("tv_key_$host", lgPrefs.getString("tv_key", "")) ?: ""
        val (uri, payloadObj) = when (actionKey) {
            ACTION_VOL_UP -> "ssap://audio/volumeUp" to JSONObject()
            ACTION_VOL_DOWN -> "ssap://audio/volumeDown" to JSONObject()
            ACTION_MUTE -> "ssap://audio/setMute" to JSONObject().put("mute", targetMuted)
            ACTION_POWER -> "ssap://system/turnOff" to JSONObject()
            else -> return false
        }

        val sent = sendLgWebOsOneShot(host, clientKey, uri, payloadObj)
        if (!sent && actionKey == ACTION_POWER) {
            return sendWakeOnLan(mac, host)
        }
        return sent
    }

    private fun buildBridgePayload(actionKey: String, targetMuted: Boolean, targetPowerOn: Boolean): JSONObject {
        return when (actionKey) {
            ACTION_VOL_UP -> JSONObject().put("action", "vol_up")
            ACTION_VOL_DOWN -> JSONObject().put("action", "vol_down")
            ACTION_MUTE -> JSONObject().put("action", "mute_toggle").put("value", targetMuted)
            ACTION_POWER -> JSONObject().put("action", if (targetPowerOn) "power_on" else "power_off")
            else -> JSONObject().put("action", "key").put("key", "OK")
        }
    }

    private fun forwardToPcServer(pcUrl: String, actionKey: String, targetMuted: Boolean, targetPowerOn: Boolean): Boolean {
        if (!pcUrl.startsWith("http://") && !pcUrl.startsWith("https://")) return false
        return try {
            val host = java.net.URI(pcUrl).host ?: return false
            if (!isPrivateLanIpv4(host)) return false
            val body = buildBridgePayload(actionKey, targetMuted, targetPowerOn).toString()
            val req = Request.Builder()
                .url("$pcUrl/api/action")
                .post(body.toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().use { it.isSuccessful }
        } catch (_: Exception) {
            false
        }
    }

    private fun sendLgWebOsOneShot(host: String, clientKey: String, uri: String, payload: JSONObject): Boolean {
        val ports = intArrayOf(3000, 3001)
        for (port in ports) {
            val scheme = if (port == 3001) "wss" else "ws"
            val latch = CountDownLatch(1)
            var commandSent = false

            val req = Request.Builder().url("$scheme://$host:$port/").build()
            val ws = http.newWebSocket(req, object : WebSocketListener() {
                override fun onOpen(webSocket: WebSocket, response: Response) {
                    val regPayload = JSONObject().apply {
                        put("forcePairing", false)
                        put("pairingType", "PROMPT")
                        if (clientKey.isNotBlank()) put("client-key", clientKey)
                        put(
                            "manifest",
                            JSONObject()
                                .put("manifestVersion", 1)
                                .put("permissions", JSONArray(listOf("CONTROL_AUDIO", "CONTROL_POWER")))
                        )
                    }
                    val reg = JSONObject()
                        .put("id", "widget_reg")
                        .put("type", "register")
                        .put("payload", regPayload)
                    webSocket.send(reg.toString())
                }

                override fun onMessage(webSocket: WebSocket, text: String) {
                    try {
                        val msg = JSONObject(text)
                        val type = msg.optString("type")
                        val id = msg.optString("id")
                        if (type == "registered" && !commandSent) {
                            commandSent = true
                            val cmd = JSONObject()
                                .put("id", "widget_cmd")
                                .put("type", "request")
                                .put("uri", uri)
                                .put("payload", payload)
                            webSocket.send(cmd.toString())
                        } else if (id == "widget_cmd") {
                            webSocket.close(1000, "done")
                            latch.countDown()
                        }
                    } catch (_: Exception) {
                        latch.countDown()
                    }
                }

                override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                    latch.countDown()
                }
            })

            latch.await(2200, TimeUnit.MILLISECONDS)
            try { ws.close(1000, "done") } catch (_: Exception) {}
            if (commandSent) return true
        }
        return false
    }

    private fun sendWakeOnLan(macAddress: String, tvIp: String = ""): Boolean {
        val hex = macAddress.replace(":", "").replace("-", "").trim()
        if (hex.length != 12) return false
        return try {
            val macBytes = ByteArray(6) { i -> hex.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
            val packetBytes = ByteArray(6 + 16 * 6)
            for (i in 0..5) packetBytes[i] = 0xFF.toByte()
            for (i in 6 until packetBytes.size step 6) {
                System.arraycopy(macBytes, 0, packetBytes, i, 6)
            }
            val targets = linkedSetOf("255.255.255.255")
            if (isPrivateLanIpv4(tvIp)) {
                val parts = tvIp.trim().split(".")
                targets.add("${parts[0]}.${parts[1]}.${parts[2]}.255")
            }
            val ports = intArrayOf(9, 7)
            DatagramSocket().use { socket ->
                socket.broadcast = true
                for (target in targets) {
                    val broadcast = InetAddress.getByName(target)
                    for (port in ports) {
                        try {
                            socket.send(DatagramPacket(packetBytes, packetBytes.size, broadcast, port))
                        } catch (_: Exception) {}
                    }
                }
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun triggerHapticFeedback(actionKey: String) {
        try {
            val vibrator = appContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator ?: return
            val ms = when (actionKey) {
                ACTION_POWER -> 28L
                ACTION_MUTE -> 20L
                else -> 12L
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                vibrator.vibrate(ms)
            }
        } catch (_: Exception) {}
    }

    private fun createClient(): OkHttpClient {
        return try {
            val trustAll = arrayOf<TrustManager>(object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
            })
            val ssl = SSLContext.getInstance("TLS").apply {
                init(null, trustAll, java.security.SecureRandom())
            }
            OkHttpClient.Builder()
                .sslSocketFactory(ssl.socketFactory, trustAll[0] as X509TrustManager)
                .hostnameVerifier { _, _ -> true }
                .connectTimeout(1800, TimeUnit.MILLISECONDS)
                .readTimeout(1800, TimeUnit.MILLISECONDS)
                .writeTimeout(1800, TimeUnit.MILLISECONDS)
                .build()
        } catch (_: Exception) {
            OkHttpClient.Builder()
                .connectTimeout(1800, TimeUnit.MILLISECONDS)
                .build()
        }
    }

    companion object {
        const val ACTION_POWER = "com.example.lgtvremote.widget.ACTION_POWER"
        const val ACTION_MUTE = "com.example.lgtvremote.widget.ACTION_MUTE"
        const val ACTION_VOL_DOWN = "com.example.lgtvremote.widget.ACTION_VOL_DOWN"
        const val ACTION_VOL_UP = "com.example.lgtvremote.widget.ACTION_VOL_UP"

        val ALLOWED_ACTIONS = setOf(ACTION_POWER, ACTION_MUTE, ACTION_VOL_DOWN, ACTION_VOL_UP)

        fun isPrivateLanIpv4(ip: String): Boolean {
            val parts = ip.trim().split(".")
            if (parts.size != 4) return false
            val nums = parts.map { it.toIntOrNull() ?: return false }
            if (nums.any { it !in 0..255 }) return false
            val a = nums[0]
            val b = nums[1]
            return a == 10 || (a == 172 && b in 16..31) || (a == 192 && b == 168)
        }

        fun brandDisplayName(brand: String): String = when (brand.lowercase()) {
            "samsung" -> "Samsung TV"
            "sony" -> "Sony Bravia"
            "roku" -> "Roku TV"
            "androidtv" -> "Android TV"
            "firetv" -> "Fire TV"
            "mitv" -> "Mi TV"
            "hisense" -> "Hisense TV"
            "vizio" -> "Vizio TV"
            "philips" -> "Philips TV"
            else -> "LG webOS"
        }
    }
}
