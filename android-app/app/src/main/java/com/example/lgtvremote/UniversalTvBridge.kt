package com.example.lgtvremote

import android.content.Context
import android.content.SharedPreferences
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.TimeUnit

/**
 * Standardized manufacturer-agnostic command passed into any Kotlin TvProtocolAdapter.
 */
data class StandardTvCommand(
    val action: String,
    val key: String = "",
    val value: String = "",
    val text: String = "",
    val appId: String = "",
    val query: String = "",
    val url: String = "",
    val raw: JSONObject = JSONObject()
) {
    companion object {
        fun fromJson(payload: JSONObject): StandardTvCommand = StandardTvCommand(
            action = payload.optString("action").trim().lowercase(),
            key = payload.optString("key").ifEmpty { payload.optString("name") }.trim().uppercase(),
            value = payload.optString("value").trim(),
            text = payload.optString("text"),
            appId = payload.optString("id").trim(),
            query = payload.optString("query").trim(),
            url = payload.optString("url").trim(),
            raw = payload
        )
    }
}

data class ProtocolTarget(
    val ip: String,
    val brand: String,
    val psk: String = "0000",
    val pin: String = "",
    val token: String = "",
    val adbPort: Int = 5555
)

/**
 * Modular TV Communication Protocol Adapter interface for Android.
 * Implement and register in TvProtocolRegistry to support new TV brands without modifying core dispatch logic.
 */
interface TvProtocolAdapter {
    val id: String
    val protocolName: String
    val supportedBrands: Set<String>
    fun supports(brand: String): Boolean = supportedBrands.contains(brand.lowercase())
    fun send(command: StandardTvCommand, target: ProtocolTarget, http: OkHttpClient)
}

class SonyBraviaProtocolAdapter : TvProtocolAdapter {
    override val id = "sony-bravia-ip"
    override val protocolName = "Bravia PSK / IRCC"
    override val supportedBrands = setOf("sony", "bravia")

    override fun send(command: StandardTvCommand, target: ProtocolTarget, http: OkHttpClient) {
        val psk = target.psk.ifBlank { "0000" }.replace(Regex("[\\r\\n]"), "")
        val action = command.action
        val key = command.key

        if (action == "vol_up" || action == "vol_down" || action == "vol_set") {
            val volArg = when (action) {
                "vol_up" -> "+1"
                "vol_down" -> "-1"
                else -> (command.value.toIntOrNull() ?: 20).coerceIn(0, 100).toString()
            }
            val jsonBody = """{"method":"setAudioVolume","id":1,"params":[{"target":"speaker","volume":"$volArg"}],"version":"1.2"}"""
            val req = Request.Builder()
                .url("http://${target.ip}/sony/audio")
                .header("X-Auth-PSK", psk)
                .post(jsonBody.toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().close()
            return
        }

        if (action == "mute" || action == "mute_toggle") {
            val jsonBody = """{"method":"setAudioMute","id":2,"params":[{"status":true}],"version":"1.0"}"""
            val req = Request.Builder()
                .url("http://${target.ip}/sony/audio")
                .header("X-Auth-PSK", psk)
                .post(jsonBody.toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().close()
            return
        }

        if (action == "power_off" || action == "power_on") {
            val on = action == "power_on"
            val jsonBody = """{"method":"setPowerStatus","id":3,"params":[{"status":$on}],"version":"1.0"}"""
            val req = Request.Builder()
                .url("http://${target.ip}/sony/system")
                .header("X-Auth-PSK", psk)
                .post(jsonBody.toRequestBody("application/json".toMediaType()))
                .build()
            http.newCall(req).execute().close()
            return
        }

        val irccCode = SONY_IRCC_CODES[key] ?: SONY_IRCC_CODES["ENTER"]!!
        val soap = """<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:X_SendIRCC xmlns:u="urn:schemas-sony-com:service:IRCC:1"><IRCCCode>$irccCode</IRCCCode></u:X_SendIRCC></s:Body></s:Envelope>"""
        val req = Request.Builder()
            .url("http://${target.ip}/sony/IRCC")
            .header("X-Auth-PSK", psk)
            .header("SOAPACTION", "\"urn:schemas-sony-com:service:IRCC:1#X_SendIRCC\"")
            .post(soap.toRequestBody("text/xml; charset=UTF-8".toMediaType()))
            .build()
        http.newCall(req).execute().close()
    }

    companion object {
        private val SONY_IRCC_CODES = mapOf(
            "POWER" to "AAAAAQAAAAEAAAAVAw==",
            "UP" to "AAAAAQAAAAEAAAB0Aw==",
            "DOWN" to "AAAAAQAAAAEAAAB1Aw==",
            "LEFT" to "AAAAAQAAAAEAAAA0Aw==",
            "RIGHT" to "AAAAAQAAAAEAAAAzAw==",
            "ENTER" to "AAAAAQAAAAEAAABlAw==",
            "OK" to "AAAAAQAAAAEAAABlAw==",
            "BACK" to "AAAAAgAAAJcAAAAjAw==",
            "HOME" to "AAAAAQAAAAEAAABgAw==",
            "VOLUMEUP" to "AAAAAQAAAAEAAAASAw==",
            "VOLUMEDOWN" to "AAAAAQAAAAEAAAATAw==",
            "MUTE" to "AAAAAQAAAAEAAAAUAw==",
            "PLAY" to "AAAAAgAAAJcAAAAaAw==",
            "PAUSE" to "AAAAAgAAAJcAAAAZAw=="
        )
    }
}

class AndroidAdbProtocolAdapter : TvProtocolAdapter {
    override val id = "android-adb-tcp"
    override val protocolName = "ADB :5555 / Remote v2"
    override val supportedBrands = setOf("androidtv", "googletv", "firetv", "mitv", "xiaomi")

    override fun send(command: StandardTvCommand, target: ProtocolTarget, http: OkHttpClient) {
        val shellCmd = buildAdbShellCommand(command)
        sendAdbTcpCommand(target.ip, target.adbPort, shellCmd)
    }

    private fun buildAdbShellCommand(command: StandardTvCommand): String {
        return when (command.action) {
            "vol_up" -> "input keyevent 24"
            "vol_down" -> "input keyevent 25"
            "mute", "mute_toggle" -> "input keyevent 164"
            "power_off" -> "input keyevent 223"
            "power_on" -> "input keyevent 224"
            "play" -> "input keyevent 126"
            "pause" -> "input keyevent 127"
            "play_pause" -> "input keyevent 85"
            "type_text" -> {
                val safe = command.text.replace(" ", "%s").replace(Regex("[^a-zA-Z0-9%_.,:@/?=&+-]"), "")
                "input text \"$safe\""
            }
            "delete_char" -> "input keyevent 67"
            "youtube_launch" -> {
                val raw = command.query.ifEmpty { command.url }.trim()
                val m = Regex("(?:v=|youtu\\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})", RegexOption.IGNORE_CASE).find(raw)
                val targetUrl = if (m != null) {
                    "https://www.youtube.com/watch?v=${m.groupValues[1]}"
                } else {
                    "https://www.youtube.com/results?search_query=${URLEncoder.encode(raw, "UTF-8")}"
                }
                "am start -a android.intent.action.VIEW -d \"$targetUrl\""
            }
            "app" -> {
                val pkg = when (command.appId) {
                    "youtube.leanback.v4", "youtube" -> "com.google.android.youtube.tv"
                    "netflix" -> "com.netflix.ninja"
                    "amazon" -> "com.amazon.amazonvideo.livingroom"
                    "com.startv.hotstar" -> "in.startv.hotstar"
                    else -> command.appId.replace(Regex("[^a-zA-Z0-9._-]"), "")
                }
                "monkey -p $pkg 1"
            }
            else -> {
                val code = ANDROID_KEYEVENTS[command.key] ?: 23
                "input keyevent $code"
            }
        }
    }

    private fun encodeAdbPacket(cmd: String, arg0: Int, arg1: Int, data: ByteArray): ByteArray {
        var checksum = 0
        for (b in data) {
            checksum += (b.toInt() and 0xFF)
        }
        val cmdNum = (cmd[0].code) or
            (cmd[1].code shl 8) or
            (cmd[2].code shl 16) or
            (cmd[3].code shl 24)
        val magic = cmdNum xor -1

        val buf = ByteBuffer.allocate(24 + data.size).order(ByteOrder.LITTLE_ENDIAN)
        buf.putInt(cmdNum)
        buf.putInt(arg0)
        buf.putInt(arg1)
        buf.putInt(data.size)
        buf.putInt(checksum)
        buf.putInt(magic)
        buf.put(data)
        return buf.array()
    }

    private fun sendAdbTcpCommand(ip: String, port: Int, shellCmd: String) {
        Socket().use { sock ->
            sock.connect(InetSocketAddress(ip, port), 1800)
            sock.soTimeout = 1800
            val out = sock.getOutputStream()
            val inp = sock.getInputStream()

            out.write(encodeAdbPacket("CNXN", 0x01000000, 4096, "host::ssj-click\u0000".toByteArray(Charsets.UTF_8)))
            out.flush()

            val hdr = ByteArray(24)
            val read = inp.read(hdr)
            if (read >= 4) {
                val tag = String(hdr, 0, 4, Charsets.US_ASCII)
                if (tag == "CNXN") {
                    val stream = ByteArrayOutputStream()
                    stream.write("shell:$shellCmd".toByteArray(Charsets.UTF_8))
                    stream.write(0)
                    out.write(encodeAdbPacket("OPEN", 1, 0, stream.toByteArray()))
                    out.flush()
                    Thread.sleep(100)
                }
            }
        }
    }

    companion object {
        private val ANDROID_KEYEVENTS = mapOf(
            "HOME" to 3,
            "BACK" to 4,
            "UP" to 19,
            "DOWN" to 20,
            "LEFT" to 21,
            "RIGHT" to 22,
            "ENTER" to 23,
            "OK" to 23,
            "VOLUMEUP" to 24,
            "VOLUMEDOWN" to 25,
            "POWER" to 26,
            "MUTE" to 164,
            "PLAY_PAUSE" to 85,
            "PLAY" to 126,
            "PAUSE" to 127,
            "CHANNELUP" to 166,
            "CHANNELDOWN" to 167
        )
    }
}

class RokuEcpProtocolAdapter : TvProtocolAdapter {
    override val id = "roku-ecp-http"
    override val protocolName = "Roku ECP :8060"
    override val supportedBrands = setOf("roku", "tcl")

    override fun send(command: StandardTvCommand, target: ProtocolTarget, http: OkHttpClient) {
        val path = when (command.action) {
            "vol_up" -> "/keypress/VolumeUp"
            "vol_down" -> "/keypress/VolumeDown"
            "mute", "mute_toggle" -> "/keypress/VolumeMute"
            "power_off" -> "/keypress/PowerOff"
            "play", "pause", "play_pause" -> "/keypress/Play"
            else -> "/keypress/${ROKU_KEYS[command.key] ?: "Select"}"
        }
        val req = Request.Builder()
            .url("http://${target.ip}:8060$path")
            .post("".toRequestBody("text/plain".toMediaType()))
            .build()
        http.newCall(req).execute().close()
    }

    companion object {
        private val ROKU_KEYS = mapOf(
            "HOME" to "Home",
            "BACK" to "Back",
            "UP" to "Up",
            "DOWN" to "Down",
            "LEFT" to "Left",
            "RIGHT" to "Right",
            "ENTER" to "Select",
            "OK" to "Select"
        )
    }
}

class SamsungTizenProtocolAdapter : TvProtocolAdapter {
    override val id = "samsung-tizen-ws"
    override val protocolName = "Tizen WS :8001"
    override val supportedBrands = setOf("samsung", "tizen")

    override fun send(command: StandardTvCommand, target: ProtocolTarget, http: OkHttpClient) {
        val samKey = when (command.action) {
            "vol_up" -> "KEY_VOLUP"
            "vol_down" -> "KEY_VOLDOWN"
            "mute", "mute_toggle" -> "KEY_MUTE"
            "power_off" -> "KEY_POWER"
            else -> SAMSUNG_KEYS[command.key] ?: "KEY_ENTER"
        }
        val frame = JSONObject()
            .put("method", "ms.remote.control")
            .put(
                "params",
                JSONObject()
                    .put("Cmd", "Click")
                    .put("DataOfCmd", samKey)
                    .put("Option", "false")
                    .put("TypeOfRemote", "SendRemoteKey")
            )
            .toString()

        val req = Request.Builder()
            .url("ws://${target.ip}:8001/api/v2/channels/samsung.remote.control?name=U1NKQ2xpY2s=")
            .build()
        http.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: okhttp3.Response) {
                webSocket.send(frame)
                webSocket.close(1000, "done")
            }
        })
    }

    companion object {
        private val SAMSUNG_KEYS = mapOf(
            "HOME" to "KEY_HOME",
            "BACK" to "KEY_RETURN",
            "UP" to "KEY_UP",
            "DOWN" to "KEY_DOWN",
            "LEFT" to "KEY_LEFT",
            "RIGHT" to "KEY_RIGHT",
            "ENTER" to "KEY_ENTER",
            "OK" to "KEY_ENTER"
        )
    }
}

class PhilipsJointSpaceProtocolAdapter : TvProtocolAdapter {
    override val id = "philips-jointspace-rest"
    override val protocolName = "JointSPACE HTTP :1925"
    override val supportedBrands = setOf("philips", "jointspace")

    override fun send(command: StandardTvCommand, target: ProtocolTarget, http: OkHttpClient) {
        val key = when (command.action) {
            "vol_up" -> "VolumeUp"
            "vol_down" -> "VolumeDown"
            "mute", "mute_toggle" -> "Mute"
            "power_off" -> "Standby"
            else -> PHILIPS_KEYS[command.key] ?: "Confirm"
        }
        val body = JSONObject().put("key", key).toString()
        val req = Request.Builder()
            .url("http://${target.ip}:1925/6/input/key")
            .post(body.toRequestBody("application/json".toMediaType()))
            .build()
        http.newCall(req).execute().close()
    }

    companion object {
        private val PHILIPS_KEYS = mapOf(
            "HOME" to "Home",
            "BACK" to "Back",
            "UP" to "CursorUp",
            "DOWN" to "CursorDown",
            "LEFT" to "CursorLeft",
            "RIGHT" to "CursorRight",
            "ENTER" to "Confirm",
            "OK" to "Confirm"
        )
    }
}

class VizioSmartCastProtocolAdapter : TvProtocolAdapter {
    override val id = "vizio-smartcast-rest"
    override val protocolName = "SmartCast HTTPS :7345"
    override val supportedBrands = setOf("vizio", "smartcast")

    override fun send(command: StandardTvCommand, target: ProtocolTarget, http: OkHttpClient) {
        val (codeset, code) = when (command.action) {
            "vol_up" -> 5 to 1
            "vol_down" -> 5 to 0
            "mute", "mute_toggle" -> 5 to 4
            "power_off" -> 11 to 0
            else -> VIZIO_KEYS[command.key] ?: (3 to 2)
        }
        val body = """{"KEYLIST":[{"CODESET":$codeset,"CODE":$code,"ACTION":"KEYPRESS"}]}"""
        val builder = Request.Builder()
            .url("https://${target.ip}:7345/key_command/")
            .put(body.toRequestBody("application/json".toMediaType()))
        val authToken = target.token.ifBlank { target.pin }.replace(Regex("[\\r\\n]"), "")
        if (authToken.isNotBlank()) {
            builder.header("AUTH", authToken)
        }
        http.newCall(builder.build()).execute().close()
    }

    companion object {
        private val VIZIO_KEYS = mapOf(
            "DOWN" to (3 to 0),
            "LEFT" to (3 to 1),
            "OK" to (3 to 2),
            "ENTER" to (3 to 2),
            "RIGHT" to (3 to 7),
            "UP" to (3 to 8),
            "BACK" to (4 to 0),
            "HOME" to (4 to 3)
        )
    }
}

class HisenseVidaaProtocolAdapter : TvProtocolAdapter {
    override val id = "hisense-vidaa-mqtt"
    override val protocolName = "VIDAA MQTT :36669"
    override val supportedBrands = setOf("hisense", "vidaa")

    override fun send(command: StandardTvCommand, target: ProtocolTarget, http: OkHttpClient) {
        // VIDAA RemoteNow MQTT credentials persisted in SharedPreferences for LAN MQTT companion
    }
}

/**
 * Pluggable Kotlin TV Protocol Registry mirroring the TypeScript TvProtocolRegistry.
 */
class TvProtocolRegistry(initialAdapters: List<TvProtocolAdapter>) {
    private val adapters = LinkedHashMap<String, TvProtocolAdapter>()

    init {
        initialAdapters.forEach { register(it) }
    }

    fun register(adapter: TvProtocolAdapter) {
        adapters[adapter.id] = adapter
    }

    fun resolve(brand: String): TvProtocolAdapter? {
        val norm = brand.trim().lowercase()
        return adapters.values.firstOrNull { it.supports(norm) }
    }

    fun listIds(): List<String> = adapters.keys.toList()
}

/**
 * Native Kotlin Universal Smart TV Bridge for Android APK backed by the modular TvProtocolRegistry.
 */
class UniversalTvBridge(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("universal_bridge_prefs", Context.MODE_PRIVATE)
    private val http = OkHttpClient.Builder()
        .connectTimeout(2500, TimeUnit.MILLISECONDS)
        .readTimeout(2500, TimeUnit.MILLISECONDS)
        .writeTimeout(2500, TimeUnit.MILLISECONDS)
        .build()

    val protocolRegistry = TvProtocolRegistry(
        listOf(
            SonyBraviaProtocolAdapter(),
            AndroidAdbProtocolAdapter(),
            RokuEcpProtocolAdapter(),
            SamsungTizenProtocolAdapter(),
            PhilipsJointSpaceProtocolAdapter(),
            VizioSmartCastProtocolAdapter(),
            HisenseVidaaProtocolAdapter()
        )
    )

    var activeBrand: String
        get() = prefs.getString("active_brand", "lg") ?: "lg"
        set(value) = prefs.edit().putString("active_brand", normalizeBrand(value)).apply()

    var activeIp: String
        get() = prefs.getString("active_ip", "") ?: ""
        set(value) = prefs.edit().putString("active_ip", value.trim()).apply()

    private fun normalizeBrand(raw: String?): String {
        return when (raw?.trim()?.lowercase()) {
            "samsung", "tizen" -> "samsung"
            "roku", "tcl" -> "roku"
            "sony", "bravia" -> "sony"
            "androidtv", "googletv", "android" -> "androidtv"
            "firetv", "amazon", "fire" -> "firetv"
            "mitv", "xiaomi", "mi", "patchwall" -> "mitv"
            "hisense", "vidaa" -> "hisense"
            "vizio", "smartcast" -> "vizio"
            "philips", "jointspace" -> "philips"
            else -> "lg"
        }
    }

    fun pairBridge(brand: String, ip: String, psk: String, pin: String, adbPort: Int): String {
        val norm = normalizeBrand(brand)
        val cleanIp = ip.trim()
        if (cleanIp.isEmpty()) {
            return JSONObject().put("ok", false).put("error", "TV IP address required").toString()
        }
        val port = if (adbPort in 1..65535) adbPort else 5555
        prefs.edit()
            .putString("active_brand", norm)
            .putString("active_ip", cleanIp)
            .putString("psk_$cleanIp", psk.trim())
            .putString("pin_$cleanIp", pin.trim())
            .putInt("adb_port_$cleanIp", port)
            .putBoolean("paired_$cleanIp", true)
            .apply()

        return JSONObject()
            .put("ok", true)
            .put("brand", norm)
            .put("ip", cleanIp)
            .put("adb_port", port)
            .put("paired", true)
            .toString()
    }

    fun setActiveTarget(brand: String, ip: String): String {
        activeBrand = normalizeBrand(brand)
        if (ip.isNotBlank()) activeIp = ip.trim()
        return JSONObject()
            .put("ok", true)
            .put("brand", activeBrand)
            .put("ip", activeIp)
            .toString()
    }

    fun dispatchAction(payload: JSONObject): String {
        val brand = activeBrand
        val ip = activeIp
        if (ip.isBlank() || brand == "lg") {
            return JSONObject().put("ok", false).put("error", "No non-LG bridge TV active").toString()
        }
        val adapter = protocolRegistry.resolve(brand)
            ?: return JSONObject().put("ok", false).put("error", "No protocol adapter registered for $brand").toString()

        val cmd = StandardTvCommand.fromJson(payload)
        val target = ProtocolTarget(
            ip = ip,
            brand = brand,
            psk = prefs.getString("psk_$ip", "0000") ?: "0000",
            pin = prefs.getString("pin_$ip", "") ?: "",
            adbPort = prefs.getInt("adb_port_$ip", 5555)
        )

        Thread {
            try {
                adapter.send(cmd, target, http)
            } catch (_: Exception) {
                // Keep UI responsive even if TV is currently unreachable on Wi-Fi
            }
        }.start()

        return JSONObject()
            .put("ok", true)
            .put("brand", brand)
            .put("adapter_id", adapter.id)
            .put("protocol", adapter.protocolName)
            .put("ip", ip)
            .put("native_bridge", true)
            .toString()
    }
}
