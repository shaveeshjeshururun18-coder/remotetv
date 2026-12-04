package com.example.lgtvremote

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import android.util.Log
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.security.cert.X509Certificate
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

class LGTVClient(private val context: Context) {
    private val tag = "LGTVClient"
    private val prefs: SharedPreferences = context.getSharedPreferences("lgtv_prefs", Context.MODE_PRIVATE)

    var host: String = prefs.getString("tv_host", "192.168.1.2") ?: "192.168.1.2"
    var mac: String = prefs.getString("tv_mac", "f0:86:20:08:a0:16") ?: "f0:86:20:08:a0:16"
    var clientKey: String = prefs.getString("tv_key_$host", prefs.getString("tv_key", "")) ?: ""
    var pcServerUrl: String = prefs.getString("pc_url", "http://192.168.1.9:8088") ?: "http://192.168.1.9:8088"
    var connMode: String = prefs.getString("conn_mode", "direct") ?: "direct" // "direct" or "pc"

    private val okHttpClient = createUnsafeOkHttpClient()

    private var webSocket: WebSocket? = null
    private var pointerSocket: WebSocket? = null
    private val reqCounter = AtomicInteger(1)
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile var isConnected: Boolean = false
    @Volatile var isRegistered: Boolean = false
    @Volatile var connectionStatusText: String = "Connecting..."
    @Volatile var currentVolume: Int = 20
    @Volatile var isMuted: Boolean = false
    @Volatile var currentAppId: String = ""
    @Volatile var currentAppTitle: String = ""
    @Volatile var tvModel: String = "LG webOS TV"

    val apps = mutableListOf<JSONObject>()
    val sources = mutableListOf<JSONObject>()

    private var activePort = 3000
    private var isReconnecting = false

    init {
        connect()
    }

    private fun createUnsafeOkHttpClient(): OkHttpClient {
        try {
            val trustAllCerts = arrayOf<TrustManager>(object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
            })

            val sslContext = SSLContext.getInstance("TLS").apply {
                init(null, trustAllCerts, java.security.SecureRandom())
            }

            return OkHttpClient.Builder()
                .sslSocketFactory(sslContext.socketFactory, trustAllCerts[0] as X509TrustManager)
                .hostnameVerifier { _, _ -> true }
                .connectTimeout(5, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS)
                .pingInterval(15, TimeUnit.SECONDS)
                .build()
        } catch (e: Exception) {
            Log.e(tag, "Failed to create unsafe OkHttpClient", e)
            return OkHttpClient.Builder()
                .connectTimeout(5, TimeUnit.SECONDS)
                .pingInterval(15, TimeUnit.SECONDS)
                .build()
        }
    }

    fun updateSettings(newHost: String, newMac: String, newPcUrl: String, newMode: String = "direct") {
        host = newHost.trim()
        mac = newMac.trim()
        pcServerUrl = newPcUrl.trim()
        connMode = newMode.trim()
        // Load per-TV pairing key (blank for brand-new TVs so pairing prompt triggers cleanly)
        clientKey = prefs.getString("tv_key_$host", "") ?: ""
        prefs.edit()
            .putString("tv_host", host)
            .putString("tv_mac", mac)
            .putString("pc_url", pcServerUrl)
            .putString("conn_mode", connMode)
            .apply()
        disconnect()
        connect()
    }

    @Synchronized
    fun disconnect() {
        try { webSocket?.close(1000, "disconnect"); webSocket = null } catch (_: Exception) {}
        try { pointerSocket?.close(1000, "disconnect"); pointerSocket = null } catch (_: Exception) {}
        isConnected = false
        isRegistered = false
        connectionStatusText = "Disconnected"
    }

    @Synchronized
    fun connect() {
        if (connMode == "pc") {
            isConnected = true
            isRegistered = true
            connectionStatusText = "Connected via PC Server ($pcServerUrl)"
            return
        }

        if (isConnected && webSocket != null) return

        val scheme = if (activePort == 3001) "wss" else "ws"
        val wsUrl = "$scheme://$host:$activePort/"
        connectionStatusText = "Connecting to $host:$activePort..."
        Log.d(tag, "Connecting to $wsUrl...")

        try {
            val request = Request.Builder().url(wsUrl).build()

            webSocket = okHttpClient.newWebSocket(request, object : WebSocketListener() {
                override fun onOpen(ws: WebSocket, response: Response) {
                    Log.d(tag, "WebSocket opened to $host:$activePort")
                    isConnected = true
                    connectionStatusText = "Handshaking with TV..."

                    // webOS 4.0+ required sequence:
                    // 1. send hello
                    val hello = JSONObject().apply {
                        put("id", "hello")
                        put("type", "hello")
                        put("payload", JSONObject())
                    }
                    ws.send(hello.toString())

                    // 2. send pre-reg system info request
                    val sysReq = JSONObject().apply {
                        put("id", "get_sys_info")
                        put("type", "request")
                        put("uri", "ssap://system/getSystemInfo")
                        put("payload", JSONObject())
                    }
                    ws.send(sysReq.toString())

                    // 3. send registration
                    sendRegistration(ws)
                }

                override fun onMessage(ws: WebSocket, text: String) {
                    handleMessage(text)
                }

                override fun onClosed(ws: WebSocket, code: Int, reason: String) {
                    Log.d(tag, "WebSocket closed ($activePort): $reason")
                    isConnected = false
                    isRegistered = false
                    connectionStatusText = "Offline / Standby"
                    scheduleReconnect()
                }

                override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                    Log.w(tag, "WebSocket failure ($activePort): ${t.message}")
                    isConnected = false
                    isRegistered = false
                    connectionStatusText = "Connection error: ${t.localizedMessage ?: "TV offline"}"
                    scheduleReconnect()
                }
            })
        } catch (e: Exception) {
            Log.e(tag, "connect error", e)
            connectionStatusText = "Connection error: ${e.localizedMessage ?: "Failed to connect"}"
            scheduleReconnect()
        }
    }

    private fun scheduleReconnect() {
        if (isReconnecting) return
        isReconnecting = true

        // Fallback between port 3000 and 3001
        activePort = if (activePort == 3000) 3001 else 3000

        mainHandler.postDelayed({
            isReconnecting = false
            if (!isConnected && connMode == "direct") {
                connect()
            }
        }, 3000)
    }

    private fun sendRegistration(ws: WebSocket) {
        try {
            val permissions = JSONArray(listOf(
                "APP_TO_APP", "CLOSE", "CONTROL_AUDIO", "CONTROL_DISPLAY", "CONTROL_INPUT_JOYSTICK",
                "CONTROL_INPUT_MEDIA_PLAYBACK", "CONTROL_INPUT_MEDIA_RECORDING", "CONTROL_INPUT_TEXT",
                "CONTROL_INPUT_TV", "CONTROL_MOUSE_AND_KEYBOARD", "CONTROL_POWER", "CONTROL_TV_SCREEN",
                "LAUNCH", "LAUNCH_WEBAPP", "READ_APP_STATUS", "READ_COUNTRY_INFO", "READ_CURRENT_CHANNEL",
                "READ_INPUT_DEVICE_LIST", "READ_INSTALLED_APPS", "READ_LGE_SDX", "READ_LGE_TV_INPUT_EVENTS",
                "READ_NETWORK_STATE", "READ_NOTIFICATIONS", "READ_POWER_STATE", "READ_RUNNING_APPS",
                "READ_SETTINGS", "READ_TV_CHANNEL_LIST", "READ_TV_CURRENT_TIME", "READ_UPDATE_INFO",
                "SEARCH", "TEST_OPEN", "TEST_PROTECTED", "TEST_SECURE", "UPDATE_FROM_REMOTE_APP",
                "WRITE_NOTIFICATION_ALERT", "WRITE_NOTIFICATION_TOAST", "WRITE_SETTINGS"
            ))

            val manifest = JSONObject().apply {
                put("manifestVersion", 1)
                put("appVersion", "1.1")
                put("permissions", permissions)
            }

            val payload = JSONObject().apply {
                put("forcePairing", false)
                put("pairingType", "PROMPT")
                if (clientKey.isNotBlank()) {
                    put("client-key", clientKey)
                }
                put("manifest", manifest)
            }

            val reg = JSONObject().apply {
                put("type", "register")
                put("id", "register_0")
                put("payload", payload)
            }

            Log.d(tag, "Sending registration with key=${clientKey.take(8)}...")
            ws.send(reg.toString())
        } catch (e: Exception) {
            Log.e(tag, "sendRegistration error", e)
        }
    }

    private fun handleMessage(text: String) {
        try {
            val json = JSONObject(text)
            val type = json.optString("type")
            val id = json.optString("id")
            val payload = json.optJSONObject("payload") ?: JSONObject()

            when (type) {
                "hello" -> {
                    val model = payload.optString("deviceOSReleaseVersion")
                    Log.d(tag, "TV hello received, OS release: $model")
                }
                "registered" -> {
                    val key = payload.optString("client-key")
                    if (key.isNotBlank()) {
                        clientKey = key
                        prefs.edit()
                            .putString("tv_key_$host", key)
                            .putString("tv_key", key)
                            .apply()
                    }
                    isRegistered = true
                    connectionStatusText = "Connected · $tvModel"
                    Log.d(tag, "Registered successfully with TV!")
                    onRegistered()
                }
                "response" -> {
                    if (id == "get_sys_info") {
                        val m = payload.optString("modelName")
                        if (m.isNotBlank()) {
                            tvModel = m
                            if (isRegistered) connectionStatusText = "Connected · $tvModel"
                        }
                    } else if (id == "pointer_req") {
                        val socketPath = payload.optString("socketPath")
                        if (socketPath.isNotBlank()) {
                            connectPointerSocket(socketPath)
                        }
                    } else if (id == "launch_points_req") {
                        parseLaunchPoints(payload)
                    } else if (id == "apps_req") {
                        if (apps.isEmpty()) parseApps(payload)
                    } else if (id == "inputs_req") {
                        parseInputs(payload)
                    }
                }
            }

            // Subscription updates
            if (payload.has("volume")) {
                currentVolume = payload.optInt("volume", currentVolume)
            }
            if (payload.has("volumeStatus")) {
                val vs = payload.optJSONObject("volumeStatus")
                if (vs != null) {
                    if (vs.has("volume")) currentVolume = vs.optInt("volume", currentVolume)
                    if (vs.has("muteStatus")) isMuted = vs.optBoolean("muteStatus", isMuted)
                }
            }
            if (payload.has("muted")) {
                isMuted = payload.optBoolean("muted", isMuted)
            }
            if (payload.has("appId")) {
                currentAppId = payload.optString("appId")
                currentAppTitle = getAppTitle(currentAppId)
            }
        } catch (e: Exception) {
            Log.e(tag, "handleMessage error", e)
        }
    }

    private fun onRegistered() {
        sendRequest("audio/getVolume", JSONObject(), isSubscribe = true)
        sendRequest("audio/getVolumeStatus", JSONObject(), isSubscribe = true)
        sendRequest("com.webos.applicationManager/getForegroundAppInfo", JSONObject(), isSubscribe = true)
        sendRequest("com.webos.applicationManager/listLaunchPoints", JSONObject(), reqId = "launch_points_req")
        sendRequest("com.webos.applicationManager/listApps", JSONObject(), reqId = "apps_req")
        sendRequest("tv/getExternalInputList", JSONObject(), reqId = "inputs_req")
        sendRequest("com.webos.service.networkinput/getPointerInputSocket", JSONObject(), reqId = "pointer_req")
    }

    private fun connectPointerSocket(socketPath: String) {
        try {
            Log.d(tag, "Connecting pointer socket: $socketPath")
            val pReq = Request.Builder().url(socketPath).build()
            pointerSocket = okHttpClient.newWebSocket(pReq, object : WebSocketListener() {
                override fun onOpen(ws: WebSocket, response: Response) {
                    Log.d(tag, "Pointer socket connected!")
                }
                override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                    Log.w(tag, "Pointer socket failed: ${t.message}")
                    pointerSocket = null
                }
            })
        } catch (e: Exception) {
            Log.e(tag, "connectPointerSocket error", e)
        }
    }

    fun sendPointerKey(name: String) {
        val p = pointerSocket
        if (p != null) {
            p.send("type:button\nname:$name\n\n")
        } else {
            // Re-request pointer socket
            sendRequest("com.webos.service.networkinput/getPointerInputSocket", JSONObject(), reqId = "pointer_req")
            // Fallback endpoints for core keys
            when (name) {
                "HOME" -> sendRequest("system.launcher/open", JSONObject())
                "BACK" -> sendRequest("system/close", JSONObject())
                "ENTER" -> sendRequest("system/close", JSONObject())
                else -> {}
            }
        }
    }

    fun sendPointerMove(dx: Int, dy: Int) {
        pointerSocket?.send("type:move\ndx:$dx\ndy:$dy\ndown:0\n\n")
    }

    fun sendPointerClick() {
        pointerSocket?.send("type:click\n\n")
    }

    fun sendPointerScroll(dx: Int, dy: Int) {
        pointerSocket?.send("type:scroll\ndx:$dx\ndy:$dy\n\n")
    }

    fun sendRequest(uri: String, payload: JSONObject, isSubscribe: Boolean = false, reqId: String? = null): String {
        val id = reqId ?: "req_${reqCounter.getAndIncrement()}"
        val type = if (isSubscribe) "subscribe" else "request"
        val ssapUri = if (uri.startsWith("ssap://")) uri else "ssap://$uri"

        val req = JSONObject().apply {
            put("id", id)
            put("type", type)
            put("uri", ssapUri)
            put("payload", payload)
        }

        val ws = webSocket
        if (ws != null && isConnected) {
            ws.send(req.toString())
        } else {
            connect()
        }
        return id
    }

    fun setVolume(vol: Int) {
        val clamped = vol.coerceIn(0, 100)
        currentVolume = clamped
        sendRequest("audio/setVolume", JSONObject().put("volume", clamped))
    }

    fun volumeUp() {
        sendRequest("audio/volumeUp", JSONObject())
    }

    fun volumeDown() {
        sendRequest("audio/volumeDown", JSONObject())
    }

    fun setMute(mute: Boolean) {
        isMuted = mute
        sendRequest("audio/setMute", JSONObject().put("mute", mute))
    }

    fun toggleMute() {
        setMute(!isMuted)
    }

    fun powerOff() {
        sendRequest("system/turnOff", JSONObject())
    }

    fun wakeOnLan() {
        Thread {
            try {
                val cleanMac = mac.replace(":", "").replace("-", "")
                if (cleanMac.length != 12) return@Thread
                val macBytes = ByteArray(6) { i -> cleanMac.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
                val bytes = ByteArray(6 + 16 * 6)
                for (i in 0 until 6) bytes[i] = 0xFF.toByte()
                for (i in 0 until 16) {
                    System.arraycopy(macBytes, 0, bytes, 6 + i * 6, 6)
                }
                val address = InetAddress.getByName("255.255.255.255")
                val packet = DatagramPacket(bytes, bytes.size, address, 9)
                DatagramSocket().use { socket ->
                    socket.broadcast = true
                    socket.send(packet)
                }
                Log.d(tag, "Wake-on-LAN magic packet broadcasted to $mac")
            } catch (e: Exception) {
                Log.e(tag, "wakeOnLan error", e)
            }
        }.start()
    }

    fun launchApp(appId: String) {
        sendRequest("system.launcher/launch", JSONObject().put("id", appId))
    }

    fun openUrl(url: String) {
        sendRequest("system.launcher/open", JSONObject().put("target", url))
    }

    fun sendToast(msg: String) {
        sendRequest("system.notifications/createToast", JSONObject().put("message", msg))
    }

    fun switchInput(inputId: String) {
        sendRequest("tv/switchInput", JSONObject().put("inputId", inputId))
    }

    fun play() {
        sendRequest("media.controls/play", JSONObject())
    }

    fun pause() {
        sendRequest("media.controls/pause", JSONObject())
    }

    fun stop() {
        sendRequest("media.controls/stop", JSONObject())
    }

    fun rewind() {
        sendRequest("media.controls/rewind", JSONObject())
    }

    fun fastForward() {
        sendRequest("media.controls/fastForward", JSONObject())
    }

    fun screenOff() {
        sendRequest("com.webos.service.tvpower/power/turnOffScreen", JSONObject())
    }

    private fun parseLaunchPoints(payload: JSONObject) {
        val list = payload.optJSONArray("launchPoints") ?: return
        apps.clear()
        for (i in 0 until list.length()) {
            val a = list.optJSONObject(i) ?: continue
            val id = a.optString("id")
            val title = a.optString("title", id)
            val icon = a.optString("icon", "")
            val largeIcon = a.optString("largeIcon", "")
            val finalIcon = if (icon.startsWith("http")) icon else if (largeIcon.startsWith("http")) largeIcon else icon
            apps.add(JSONObject().apply {
                put("id", id)
                put("title", title)
                put("icon_url", finalIcon)
                put("removable", a.optBoolean("removable", false))
            })
        }
        if (currentAppId.isNotBlank()) {
            currentAppTitle = getAppTitle(currentAppId)
        }
    }

    private fun parseApps(payload: JSONObject) {
        val appList = payload.optJSONArray("apps") ?: return
        apps.clear()
        for (i in 0 until appList.length()) {
            val a = appList.optJSONObject(i) ?: continue
            apps.add(JSONObject().apply {
                put("id", a.optString("id"))
                put("title", a.optString("title", a.optString("id")))
                put("icon_url", a.optString("largeIcon", a.optString("icon", "")))
                put("removable", a.optBoolean("removable", false))
            })
        }
    }

    private fun parseInputs(payload: JSONObject) {
        val inputList = payload.optJSONArray("devices") ?: return
        sources.clear()
        for (i in 0 until inputList.length()) {
            val dev = inputList.optJSONObject(i) ?: continue
            sources.add(JSONObject().apply {
                put("id", dev.optString("id"))
                put("label", dev.optString("label", dev.optString("id")))
            })
        }
    }

    private fun getAppTitle(id: String): String {
        for (a in apps) {
            if (a.optString("id") == id) return a.optString("title")
        }
        return id
    }

    fun getStateJson(): String {
        val obj = JSONObject().apply {
            put("connected", isConnected && isRegistered)
            put("power", if (isConnected && isRegistered) "on" else "off")
            put("screen", if (isConnected && isRegistered) "on" else "off")
            put("volume", currentVolume)
            put("muted", isMuted)
            put("app_id", currentAppId)
            put("app", if (currentAppTitle.isNotBlank()) currentAppTitle else "Live TV")
            put("model", tvModel)
            put("host", host)
            put("mac", mac)
            put("pc_url", pcServerUrl)
            put("mode", connMode)
            put("status_text", connectionStatusText)
            put("notify_enabled", true)
        }
        return obj.toString()
    }

    fun getMetaJson(): String {
        val obj = JSONObject().apply {
            put("apps", JSONArray(apps))
            put("sources", JSONArray(sources))
        }
        return obj.toString()
    }

    fun discoverTvsJson(): String {
        val found = linkedMapOf<String, JSONObject>()
        try {
            val msg = (
                "M-SEARCH * HTTP/1.1\r\n" +
                "HOST: 239.255.255.250:1900\r\n" +
                "MAN: \"ssdp:discover\"\r\n" +
                "MX: 2\r\n" +
                "ST: urn:lge-com:service:webos-second-screen:1\r\n\r\n"
            ).toByteArray()
            val sock = DatagramSocket()
            sock.soTimeout = 1800
            val group = InetAddress.getByName("239.255.255.250")
            sock.send(DatagramPacket(msg, msg.size, group, 1900))
            val buf = ByteArray(2048)
            val deadline = System.currentTimeMillis() + 1800
            while (System.currentTimeMillis() < deadline) {
                try {
                    val pkt = DatagramPacket(buf, buf.size)
                    sock.receive(pkt)
                    val ip = pkt.address?.hostAddress ?: continue
                    val resp = String(pkt.data, 0, pkt.length)
                    if (resp.contains("lge", true) || resp.contains("webos", true) || resp.contains("LG", false)) {
                        val isActive = ip == host
                        val paired = !prefs.getString("tv_key_$ip", "").isNullOrBlank()
                        found[ip] = JSONObject().apply {
                            put("ip", ip)
                            put("paired", paired)
                            put("active", isActive)
                            put("name", if (isActive && tvModel.isNotBlank()) "LG $tvModel" else "LG webOS TV ($ip)")
                        }
                    }
                } catch (_: Exception) {
                    break
                }
            }
            sock.close()
        } catch (_: Exception) {}
        if (host.isNotBlank() && !found.containsKey(host)) {
            found[host] = JSONObject().apply {
                put("ip", host)
                put("paired", !prefs.getString("tv_key_$host", "").isNullOrBlank())
                put("active", true)
                put("name", if (tvModel.isNotBlank()) "LG $tvModel" else "LG webOS TV ($host)")
            }
        }
        return JSONObject().apply {
            put("ok", true)
            put("tvs", JSONArray(found.values.toList()))
            put("active_host", host)
        }.toString()
    }

    fun forwardToPc(endpoint: String, bodyJson: String): String {
        return try {
            val url = if (pcServerUrl.endsWith("/")) "${pcServerUrl}api/$endpoint" else "$pcServerUrl/api/$endpoint"
            val mediaType = "application/json; charset=utf-8".toMediaTypeOrNull()
            val body = bodyJson.toRequestBody(mediaType)
            val req = Request.Builder().url(url).post(body).build()
            val resp = okHttpClient.newCall(req).execute()
            resp.body?.string() ?: JSONObject().put("ok", true).toString()
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.localizedMessage ?: "PC server offline").toString()
        }
    }

    fun getFromPc(endpoint: String): String {
        return try {
            val url = if (pcServerUrl.endsWith("/")) "${pcServerUrl}api/$endpoint" else "$pcServerUrl/api/$endpoint"
            val req = Request.Builder().url(url).get().build()
            val resp = okHttpClient.newCall(req).execute()
            resp.body?.string() ?: "{}"
        } catch (e: Exception) {
            "{}"
        }
    }
}
