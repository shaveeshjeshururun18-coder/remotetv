package com.example.lgtvremote

import android.content.Context
import android.content.SharedPreferences
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.example.lgtvremote.security.LocalTvTlsHelper
import okhttp3.*
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.MulticastSocket
import java.util.concurrent.atomic.AtomicInteger

class LGTVClient(private val context: Context) {
    private val tag = "LGTVClient"
    private val prefs: SharedPreferences = context.getSharedPreferences("lgtv_prefs", Context.MODE_PRIVATE)

    var host: String = prefs.getString("tv_host", "192.168.1.2") ?: "192.168.1.2"
    var mac: String = prefs.getString("tv_mac", "f0:86:20:08:a0:16") ?: "f0:86:20:08:a0:16"
    var clientKey: String = prefs.getString("tv_key_$host", prefs.getString("tv_key", "")) ?: ""
    var pcServerUrl: String = prefs.getString("pc_url", "http://192.168.1.9:8088") ?: "http://192.168.1.9:8088"
    var connMode: String = prefs.getString("conn_mode", "direct") ?: "direct" // "direct" or "pc"

    // Standard platform-verified TLS client for PC server HTTP(S) and general network calls
    private val standardOkHttpClient: OkHttpClient = LocalTvTlsHelper.createStandardOkHttpClient()
    // Narrowly scoped RFC1918 LAN TV WebSocket client using user-approved SHA-256 cert pins for wss://:3001
    @Volatile private var tvOkHttpClient: OkHttpClient = buildTvOkHttpClient(host)

    private var webSocket: WebSocket? = null
    private var pointerSocket: WebSocket? = null
    private val reqCounter = AtomicInteger(1)
    private val mainHandler = Handler(Looper.getMainLooper())

    @Volatile var isConnected: Boolean = false
    @Volatile var isRegistered: Boolean = false
    @Volatile var connectionStatusText: String = "Connecting..."
    @Volatile var currentVolume: Int = 20
    @Volatile var isMuted: Boolean = false
    @Volatile var isPlaying: Boolean = false
    @Volatile var currentAppId: String = ""
    @Volatile var currentAppTitle: String = ""
    @Volatile var tvModel: String = "LG webOS TV"
    @Volatile var isImeFocused: Boolean = false
    @Volatile var imeContentType: String = "text"
    @Volatile var imeSessionId: Int = 0
    @Volatile var onImeStateChanged: ((JSONObject) -> Unit)? = null
    @Volatile var onTlsCertificateApprovalRequired: ((host: String, fingerprint: String) -> Unit)? = null

    var pcAuthToken: String = prefs.getString("pc_auth_token", "") ?: ""
    val apps = mutableListOf<JSONObject>()
    val sources = mutableListOf<JSONObject>()

    // Prefer encrypted wss:// on port 3001 (with user-approved SHA-256 cert pinning) by default
    private var activePort = 3001
    private var isReconnecting = false

    init {
        connect()
    }

    private fun buildTvOkHttpClient(targetHost: String): OkHttpClient {
        return LocalTvTlsHelper.createPinnedLanTvOkHttpClient(
            expectedTvHost = targetHost,
            pinnedFingerprintProvider = { ip -> prefs.getString("tv_cert_pin_$ip", null) },
            onUnknownCertificate = { ip, fingerprint ->
                mainHandler.post {
                    onTlsCertificateApprovalRequired?.invoke(ip, fingerprint)
                }
            }
        )
    }

    fun approveTvCertificatePin(targetHost: String, fingerprint: String) {
        val cleanHost = targetHost.trim()
        val cleanFp = fingerprint.trim().uppercase()
        if (cleanHost.isEmpty() || cleanFp.isEmpty()) return
        prefs.edit().putString("tv_cert_pin_$cleanHost", cleanFp).apply()
        tvOkHttpClient = buildTvOkHttpClient(host)
        disconnect()
        connect()
    }

    fun updateSettings(newHost: String, newMac: String, newPcUrl: String, newMode: String = "direct") {
        host = newHost.trim()
        mac = newMac.trim()
        pcServerUrl = newPcUrl.trim()
        connMode = newMode.trim()
        tvOkHttpClient = buildTvOkHttpClient(host)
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

    fun isHostPaired(ip: String): Boolean {
        val cleanIp = ip.trim()
        if (cleanIp.isEmpty()) return false
        return !prefs.getString("tv_key_$cleanIp", "").isNullOrBlank()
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

            webSocket = tvOkHttpClient.newWebSocket(request, object : WebSocketListener() {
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

            Log.d(tag, "Sending registration (pairedKeyPresent=${clientKey.isNotBlank()})")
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
                    } else if (id == "ime_sub") {
                        handleImePayload(payload)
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
        sendRequest("com.webos.service.ime/registerRemoteKeyboard", JSONObject(), isSubscribe = true, reqId = "ime_sub")
    }

    private fun handleImePayload(payload: JSONObject) {
        var hasFocus = false
        var focused = false
        var cType = ""
        val widget = payload.optJSONObject("currentWidget")
        if (widget != null && widget.has("focus")) {
            hasFocus = true
            focused = widget.optBoolean("focus", false)
            cType = widget.optString("contentType", "")
        } else {
            val fc = payload.optJSONObject("focusChanged")
            if (fc != null && fc.has("value")) {
                hasFocus = true
                focused = fc.optBoolean("value", false)
                cType = fc.optString("contentType", payload.optString("contentType", ""))
            }
        }
        if (!hasFocus) return
        if (focused && !isImeFocused) {
            imeSessionId += 1
        }
        isImeFocused = focused
        if (cType.isNotBlank()) {
            imeContentType = cType.lowercase()
        } else if (focused) {
            imeContentType = when {
                currentAppId.contains("browser", ignoreCase = true) -> "url"
                currentAppId.contains("youtube", ignoreCase = true) ||
                    currentAppId.contains("netflix", ignoreCase = true) ||
                    currentAppId.contains("amazon", ignoreCase = true) -> "search"
                else -> "text"
            }
        }
        val eventPayload = JSONObject().apply {
            put("focused", isImeFocused)
            put("contentType", imeContentType)
            put("sessionId", imeSessionId)
            put("appId", currentAppId)
            put("appTitle", if (currentAppTitle.isNotBlank()) currentAppTitle else "Smart TV")
            put("source", "tv_auto")
        }
        onImeStateChanged?.invoke(eventPayload)
    }

    private fun connectPointerSocket(socketPath: String) {
        try {
            Log.d(tag, "Connecting pointer socket: $socketPath")
            val pReq = Request.Builder().url(socketPath).build()
            pointerSocket = tvOkHttpClient.newWebSocket(pReq, object : WebSocketListener() {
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
        isPlaying = true
        sendRequest("media.controls/play", JSONObject())
    }

    fun pause() {
        isPlaying = false
        sendRequest("media.controls/pause", JSONObject())
    }

    fun togglePlayPause() {
        if (isPlaying) pause() else play()
    }

    fun stop() {
        isPlaying = false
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
            put("ime_active", isImeFocused)
            put("ime_session_id", imeSessionId)
            put("ime_content_type", imeContentType)
            put("ime_app_title", if (currentAppTitle.isNotBlank()) currentAppTitle else "Live TV")
            put("ime_source", "tv_auto")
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

    private fun buildMdnsPtrQuery(services: List<String>): ByteArray {
        val out = ByteArrayOutputStream()
        // DNS header: ID=0, Flags=0, QDCOUNT=services.size, AN/NS/AR=0
        out.write(byteArrayOf(0, 0, 0, 0, ((services.size shr 8) and 0xFF).toByte(), (services.size and 0xFF).toByte(), 0, 0, 0, 0, 0, 0))
        for (svc in services) {
            for (label in svc.split('.').filter { it.isNotEmpty() }) {
                val lb = label.toByteArray(Charsets.UTF_8)
                out.write(lb.size and 0xFF)
                out.write(lb)
            }
            out.write(0) // Root terminator
            out.write(byteArrayOf(0x00, 0x0C)) // QTYPE = PTR (12)
            out.write(byteArrayOf(0x80.toByte(), 0x01)) // QCLASS = IN | QU unicast response bit
        }
        return out.toByteArray()
    }

    private fun classifyTvBrand(raw: String): Pair<String, String>? {
        val s = raw.lowercase()
        return when {
            s.contains("webos") || s.contains("lge-com") || s.contains("lg electronics") || s.contains("lg-smart-tv") || s.contains("lge-tv") || s.contains("lgtv") -> "lg" to "LG"
            s.contains("amzn-wplay") || s.contains("firetv") || s.contains("fire tv") || s.contains("amazon") -> "firetv" to "Fire TV"
            s.contains("xiaomi") || s.contains("mi-connect") || s.contains("mitv") || s.contains("patchwall") -> "mitv" to "Mi TV"
            s.contains("vidaa") || s.contains("hisense") || s.contains("remote-now") -> "hisense" to "Hisense"
            s.contains("sony") || s.contains("bravia") || s.contains("ircc") -> "sony" to "Sony"
            s.contains("roku") || s.contains("ecp") -> "roku" to "Roku"
            s.contains("samsung") || s.contains("tizen") || s.contains("samsungmsf") || s.contains("smartview") -> "samsung" to "Samsung"
            s.contains("androidtv") || s.contains("googlecast") || s.contains("google tv") || s.contains("android tv") -> "androidtv" to "Android TV"
            else -> null
        }
    }

    fun discoverTvsJson(): String {
        val found = linkedMapOf<String, JSONObject>()

        // 1. Universal RFC 6762 mDNS multicast discovery on 224.0.0.251:5353 for ALL 8 Smart TV brands
        val wifiMgr = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val mcastLock = try {
            wifiMgr?.createMulticastLock("ssj_universal_mdns_lock")?.apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) { null }

        try {
            val mdnsGroup = InetAddress.getByName("224.0.0.251")
            val mdnsQuery = buildMdnsPtrQuery(
                listOf(
                    "_webos._tcp.local",
                    "_lg-smart-tv._tcp.local",
                    "_samsungmsf._tcp.local",
                    "_smartview._tcp.local",
                    "_sony-bravia._tcp.local",
                    "_roku._tcp.local",
                    "_androidtvremote2._tcp.local",
                    "_amzn-wplay._tcp.local",
                    "_mi-connect._tcp.local",
                    "_googlecast._tcp.local",
                    "_vidaa._tcp.local",
                    "_airplay._tcp.local"
                )
            )
            val mcastSock = MulticastSocket().apply {
                soTimeout = 1100
                timeToLive = 255
            }
            try {
                mcastSock.send(DatagramPacket(mdnsQuery, mdnsQuery.size, mdnsGroup, 5353))
                val buf = ByteArray(4096)
                val deadline = System.currentTimeMillis() + 1100
                while (System.currentTimeMillis() < deadline) {
                    try {
                        val pkt = DatagramPacket(buf, buf.size)
                        mcastSock.receive(pkt)
                        val ip = pkt.address?.hostAddress ?: continue
                        val rawAscii = String(pkt.data, 0, pkt.length, Charsets.ISO_8859_1)
                        val classified = classifyTvBrand(rawAscii) ?: continue
                        val (brand, brandLabel) = classified
                        val isActive = ip == host
                        val paired = !prefs.getString("tv_key_$ip", "").isNullOrBlank()
                        found[ip] = JSONObject().apply {
                            put("ip", ip)
                            put("brand", brand)
                            put("brand_label", brandLabel)
                            put("paired", paired)
                            put("active", isActive)
                            put("discovery_protocol", "mDNS")
                            put("name", if (isActive && brand == "lg" && tvModel.isNotBlank()) "LG $tvModel" else "$brandLabel Smart TV ($ip)")
                        }
                    } catch (_: Exception) {
                        break
                    }
                }
            } finally {
                try { mcastSock.close() } catch (_: Exception) {}
            }
        } catch (_: Exception) {
        } finally {
            try {
                if (mcastLock?.isHeld == true) mcastLock.release()
            } catch (_: Exception) {}
        }

        // 2. Universal SSDP M-SEARCH fallback on 239.255.255.250:1900 across all Smart TV brands
        try {
            val sock = DatagramSocket()
            sock.soTimeout = 1300
            val group = InetAddress.getByName("239.255.255.250")
            val targets = listOf(
                "urn:lge-com:service:webos-second-screen:1",
                "urn:schemas-sony-com:service:IRCC:1",
                "roku:ecp",
                "urn:dial-multiscreen-org:service:dial:1",
                "ssdp:all"
            )
            for (st in targets) {
                val msg = (
                    "M-SEARCH * HTTP/1.1\r\n" +
                    "HOST: 239.255.255.250:1900\r\n" +
                    "MAN: \"ssdp:discover\"\r\n" +
                    "MX: 1\r\n" +
                    "ST: $st\r\n\r\n"
                ).toByteArray()
                sock.send(DatagramPacket(msg, msg.size, group, 1900))
            }
            val buf = ByteArray(2048)
            val deadline = System.currentTimeMillis() + 1300
            while (System.currentTimeMillis() < deadline) {
                try {
                    val pkt = DatagramPacket(buf, buf.size)
                    sock.receive(pkt)
                    val ip = pkt.address?.hostAddress ?: continue
                    val resp = String(pkt.data, 0, pkt.length)
                    val classified = classifyTvBrand(resp) ?: continue
                    val (brand, brandLabel) = classified
                    val isActive = ip == host
                    val paired = !prefs.getString("tv_key_$ip", "").isNullOrBlank()
                    val existing = found[ip]
                    if (existing != null) {
                        existing.put("discovery_protocol", "SSDP + mDNS")
                    } else {
                        found[ip] = JSONObject().apply {
                            put("ip", ip)
                            put("brand", brand)
                            put("brand_label", brandLabel)
                            put("paired", paired)
                            put("active", isActive)
                            put("discovery_protocol", "SSDP")
                            put("name", if (isActive && brand == "lg" && tvModel.isNotBlank()) "LG $tvModel" else "$brandLabel Smart TV ($ip)")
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
                put("brand", "lg")
                put("paired", !prefs.getString("tv_key_$host", "").isNullOrBlank())
                put("active", true)
                put("name", if (tvModel.isNotBlank()) "LG $tvModel" else "LG webOS TV ($host)")
            }
        }
        return JSONObject().apply {
            put("ok", true)
            put("devices", JSONArray(found.values.toList()))
            put("tvs", JSONArray(found.values.toList()))
            put("active_host", host)
        }.toString()
    }

    fun forwardToPc(endpoint: String, bodyJson: String): String {
        return try {
            val url = if (pcServerUrl.endsWith("/")) "${pcServerUrl}api/$endpoint" else "$pcServerUrl/api/$endpoint"
            val mediaType = "application/json; charset=utf-8".toMediaTypeOrNull()
            val body = bodyJson.toRequestBody(mediaType)
            val reqBuilder = Request.Builder().url(url).post(body)
            if (pcAuthToken.isNotBlank()) {
                reqBuilder.header("Authorization", "Bearer ${pcAuthToken.trim()}")
            }
            val resp = standardOkHttpClient.newCall(reqBuilder.build()).execute()
            resp.body?.string() ?: JSONObject().put("ok", true).toString()
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.localizedMessage ?: "PC server offline").toString()
        }
    }

    fun getFromPc(endpoint: String): String {
        return try {
            val url = if (pcServerUrl.endsWith("/")) "${pcServerUrl}api/$endpoint" else "$pcServerUrl/api/$endpoint"
            val reqBuilder = Request.Builder().url(url).get()
            if (pcAuthToken.isNotBlank()) {
                reqBuilder.header("Authorization", "Bearer ${pcAuthToken.trim()}")
            }
            val resp = standardOkHttpClient.newCall(reqBuilder.build()).execute()
            resp.body?.string() ?: "{}"
        } catch (e: Exception) {
            "{}"
        }
    }
}
