package com.example.lgtvremote

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.webkit.JavascriptInterface
import com.example.lgtvremote.ir.IrBlasterController
import com.example.lgtvremote.mirror.ScreenMirrorService
import com.example.lgtvremote.widget.TvRemoteWidgetProvider
import com.example.lgtvremote.widget.TvWidgetDispatcher
import org.json.JSONObject

class WebAppInterface(
    private val context: Context,
    private val tv: LGTVClient,
    private val isTrustedOrigin: () -> Boolean = { true },
    private val onOpenSettings: (() -> Unit)? = null,
    private val onStartScreenMirror: ((quality: String, fps: Int, tvIp: String, tvBrand: String) -> Unit)? = null,
    private val onStopScreenMirror: (() -> Unit)? = null,
    private val onSetHardwareVolumeEnabled: ((Boolean) -> Unit)? = null,
    private val onIsHardwareVolumeEnabled: (() -> Boolean)? = null,
    private val onShowSoftKeyboard: (() -> Unit)? = null,
    private val onHideSoftKeyboard: (() -> Unit)? = null,
    private val onOpenDiscovery: (() -> Unit)? = null
) {
    private val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    private val mainHandler = Handler(Looper.getMainLooper())
    private val universalBridge = UniversalTvBridge(context)
    private val irBlaster = IrBlasterController(context)

    private fun rejectUntrustedJson(): String {
        return JSONObject()
            .put("ok", false)
            .put("error", "Native bridge access denied for untrusted WebView origin.")
            .toString()
    }

    @JavascriptInterface
    fun vibrate(ms: Long) {
        if (!isTrustedOrigin()) return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator?.vibrate(VibrationEffect.createOneShot(ms.coerceIn(5, 100), VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                @Suppress("DEPRECATION")
                vibrator?.vibrate(ms.coerceIn(5, 100))
            }
        } catch (_: Exception) {}
    }

    @JavascriptInterface
    fun vibratePattern(patternCsv: String) {
        if (!isTrustedOrigin()) return
        try {
            val pulses = patternCsv
                .split(",")
                .mapNotNull { it.trim().toLongOrNull()?.coerceIn(4, 120) }
                .take(8)
            if (pulses.isEmpty()) return
            if (pulses.size == 1) {
                vibrate(pulses[0])
                return
            }
            val timings = LongArray(pulses.size + 1)
            timings[0] = 0L
            for (i in pulses.indices) {
                timings[i + 1] = pulses[i]
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator?.vibrate(VibrationEffect.createWaveform(timings, -1))
            } else {
                @Suppress("DEPRECATION")
                vibrator?.vibrate(timings, -1)
            }
        } catch (_: Exception) {}
    }

    @JavascriptInterface
    fun openSettings() {
        if (!isTrustedOrigin()) return
        mainHandler.post {
            onOpenSettings?.invoke()
        }
    }

    @JavascriptInterface
    fun openNativeDiscovery() {
        if (!isTrustedOrigin()) return
        mainHandler.post {
            onOpenDiscovery?.invoke()
        }
    }

    @JavascriptInterface
    fun showSoftKeyboard() {
        if (!isTrustedOrigin()) return
        mainHandler.post {
            onShowSoftKeyboard?.invoke()
        }
    }

    @JavascriptInterface
    fun hideSoftKeyboard() {
        if (!isTrustedOrigin()) return
        mainHandler.post {
            onHideSoftKeyboard?.invoke()
        }
    }

    @JavascriptInterface
    fun getState(): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        return if (tv.connMode == "pc") {
            val pcState = tv.getFromPc("state")
            if (pcState.isNotBlank() && pcState != "{}") pcState else tv.getStateJson()
        } else {
            tv.getStateJson()
        }
    }

    @JavascriptInterface
    fun getMeta(): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        return if (tv.connMode == "pc") {
            val pcMeta = tv.getFromPc("meta")
            if (pcMeta.isNotBlank() && pcMeta != "{}") pcMeta else tv.getMetaJson()
        } else {
            tv.getMetaJson()
        }
    }

    @JavascriptInterface
    fun getSettings(): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        val obj = JSONObject().apply {
            put("host", tv.host)
            put("mac", tv.mac)
            put("pc_url", tv.pcServerUrl)
            put("mode", tv.connMode)
            put("has_client_key", tv.clientKey.isNotBlank())
            put("connected", tv.isConnected && tv.isRegistered)
            put("status_text", tv.connectionStatusText)
        }
        return obj.toString()
    }

    @JavascriptInterface
    fun saveSettings(host: String, mac: String, pcUrl: String, mode: String): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        tv.updateSettings(host, mac, pcUrl, mode)
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun wakeOnLan() {
        if (!isTrustedOrigin()) return
        tv.wakeOnLan()
    }

    @JavascriptInterface
    fun reconnect() {
        if (!isTrustedOrigin()) return
        tv.disconnect()
        tv.connect()
    }

    @JavascriptInterface
    fun discoverTvs(): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        return tv.discoverTvsJson()
    }

    @JavascriptInterface
    fun pairBridge(brand: String, ip: String, psk: String, pin: String, adbPort: Int): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        return universalBridge.pairBridge(brand, ip, psk, pin, adbPort)
    }

    @JavascriptInterface
    fun setActiveBrand(brand: String, ip: String): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        val res = universalBridge.setActiveTarget(brand, ip)
        val label = "${TvWidgetDispatcher.brandDisplayName(universalBridge.activeBrand)} · ${universalBridge.activeIp.ifBlank { tv.host }}"
        TvRemoteWidgetProvider.syncFromApp(context, tvLabel = label, brand = universalBridge.activeBrand, statusText = "Ready")
        return res
    }

    @JavascriptInterface
    fun pinHomeWidget(): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        val requested = TvRemoteWidgetProvider.requestPinWidget(context)
        return JSONObject()
            .put("ok", requested)
            .put("supported", requested)
            .toString()
    }

    @JavascriptInterface
    fun startScreenMirror(quality: String, fps: Int, tvIp: String, tvBrand: String): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        val safeQuality = when (quality.trim().lowercase()) {
            "480p", "720p", "1080p" -> quality.trim().lowercase()
            else -> "720p"
        }
        val safeFps = fps.coerceIn(5, 30)
        val safeIp = tvIp.trim().ifBlank { universalBridge.activeIp.ifBlank { tv.host } }
        val safeBrand = tvBrand.trim().lowercase().ifBlank { universalBridge.activeBrand }
        mainHandler.post {
            onStartScreenMirror?.invoke(safeQuality, safeFps, safeIp, safeBrand)
        }
        return JSONObject()
            .put("ok", true)
            .put("requested", true)
            .put("quality", safeQuality)
            .put("fps", safeFps)
            .put("tvIp", safeIp)
            .put("tvBrand", safeBrand)
            .toString()
    }

    @JavascriptInterface
    fun stopScreenMirror(): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        mainHandler.post {
            onStopScreenMirror?.invoke()
        }
        return JSONObject().put("ok", true).put("active", false).toString()
    }

    @JavascriptInterface
    fun getScreenMirrorStatus(): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        return ScreenMirrorService.getStatusJson().toString()
    }

    @JavascriptInterface
    fun hasIrBlaster(): Boolean {
        if (!isTrustedOrigin()) return false
        return irBlaster.hasIrEmitter()
    }

    @JavascriptInterface
    fun sendIrCommand(brand: String, command: String): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        return irBlaster.transmit(brand, command).toString()
    }

    @JavascriptInterface
    fun isHardwareVolumeEnabled(): Boolean {
        if (!isTrustedOrigin()) return false
        return onIsHardwareVolumeEnabled?.invoke() ?: true
    }

    @JavascriptInterface
    fun setHardwareVolumeEnabled(enabled: Boolean): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        onSetHardwareVolumeEnabled?.invoke(enabled)
        return JSONObject().put("ok", true).put("enabled", enabled).toString()
    }

    @JavascriptInterface
    fun mouse(bodyJson: String) {
        if (!isTrustedOrigin()) return
        try {
            if (tv.connMode == "pc") {
                Thread { tv.forwardToPc("mouse", bodyJson) }.start()
                return
            }
            val json = JSONObject(bodyJson)
            val op = json.optString("op")
            when (op) {
                "move" -> {
                    val dx = json.optInt("dx", 0)
                    val dy = json.optInt("dy", 0)
                    tv.sendPointerMove(dx, dy)
                }
                "click" -> {
                    tv.sendPointerClick()
                }
                "scroll" -> {
                    val dx = json.optInt("dx", 0)
                    val dy = json.optInt("dy", 0)
                    tv.sendPointerScroll(dx, dy)
                }
            }
        } catch (_: Exception) {}
    }

    @JavascriptInterface
    fun post(url: String, bodyJson: String): String {
        if (!isTrustedOrigin()) return rejectUntrustedJson()
        try {
            if (tv.connMode == "pc") {
                val endpoint = if (url.contains("action")) "action" else if (url.contains("mouse")) "mouse" else "action"
                return tv.forwardToPc(endpoint, bodyJson)
            }

            val d = JSONObject(bodyJson)
            if (universalBridge.activeBrand != "lg" && universalBridge.activeIp.isNotBlank()) {
                return universalBridge.dispatchAction(d)
            }
            val a = d.optString("action")

            when (a) {
                "vol_set" -> {
                    val v = d.optInt("value", tv.currentVolume).coerceIn(0, 100)
                    tv.setVolume(v)
                    TvRemoteWidgetProvider.syncFromApp(context, volume = v, muted = false, statusText = "Vol $v%")
                }
                "vol_up" -> {
                    tv.volumeUp()
                    val v = (tv.currentVolume + 1).coerceIn(0, 100)
                    TvRemoteWidgetProvider.syncFromApp(context, volume = v, muted = false, statusText = "Vol $v%")
                }
                "vol_down" -> {
                    tv.volumeDown()
                    val v = (tv.currentVolume - 1).coerceIn(0, 100)
                    TvRemoteWidgetProvider.syncFromApp(context, volume = v, statusText = "Vol $v%")
                }
                "mute_toggle" -> {
                    tv.toggleMute()
                    val nextMute = !tv.isMuted
                    TvRemoteWidgetProvider.syncFromApp(context, muted = nextMute, statusText = if (nextMute) "Muted" else "Unmuted")
                }
                "mute" -> {
                    val m = d.optBoolean("value", true)
                    tv.setMute(m)
                    TvRemoteWidgetProvider.syncFromApp(context, muted = m, statusText = if (m) "Muted" else "Unmuted")
                }
                "power_on", "wol" -> {
                    tv.wakeOnLan()
                    TvRemoteWidgetProvider.syncFromApp(context, powerOn = true, statusText = "Waking TV")
                }
                "power_off" -> {
                    tv.powerOff()
                    TvRemoteWidgetProvider.syncFromApp(context, powerOn = false, statusText = "Power Off")
                }
                "power_toggle" -> {
                    if (tv.isConnected && tv.isRegistered) {
                        tv.powerOff()
                        TvRemoteWidgetProvider.syncFromApp(context, powerOn = false, statusText = "Power Off")
                    } else {
                        tv.wakeOnLan()
                        tv.connect()
                        TvRemoteWidgetProvider.syncFromApp(context, powerOn = true, statusText = "Waking TV")
                    }
                }
                "key" -> {
                    val name = d.optString("name").ifEmpty { d.optString("key") }
                    tv.sendPointerKey(name)
                }
                "type_text" -> {
                    val text = d.optString("text")
                    tv.sendRequest("ssap://com.webos.service.ime/insertText", JSONObject().put("text", text).put("replace", 0))
                }
                "delete_char" -> {
                    val cnt = d.optInt("count", 1)
                    tv.sendRequest("ssap://com.webos.service.ime/deleteCharacters", JSONObject().put("count", cnt))
                }
                "ime_enter" -> {
                    tv.sendRequest("ssap://com.webos.service.ime/sendEnterKey", JSONObject())
                }
                "ime_clear" -> {
                    tv.sendRequest("ssap://com.webos.service.ime/deleteCharacters", JSONObject().put("count", 32))
                }
                "sound_output" -> {
                    val out = d.optString("output")
                    if (out.isNotBlank()) tv.sendRequest("ssap://audio/changeSoundOutput", JSONObject().put("output", out))
                }
                "play" -> tv.play()
                "pause" -> tv.pause()
                "play_pause" -> tv.togglePlayPause()
                "stop" -> tv.stop()
                "rewind" -> tv.rewind()
                "fast_forward" -> tv.fastForward()
                "screen_off" -> tv.screenOff()
                "screen_on" -> tv.sendRequest("ssap://com.webos.service.tvpower/power/turnOnScreen", JSONObject())
                "youtube_launch" -> {
                    val raw = d.optString("query").ifEmpty { d.optString("url") }.trim()
                    if (raw.isNotEmpty()) {
                        val m = Regex("(?:v=|youtu\\.be/|shorts/|embed/)([A-Za-z0-9_-]{11})", RegexOption.IGNORE_CASE).find(raw)
                        val target = if (m != null) "v=${m.groupValues[1]}" else "https://www.youtube.com/results?search_query=${java.net.URLEncoder.encode(raw, "UTF-8")}"
                        val params = JSONObject().put("contentTarget", target)
                        tv.sendRequest("ssap://system.launcher/launch", JSONObject().put("id", "youtube.leanback.v4").put("params", params))
                    }
                }
                "picture_setting" -> {
                    val settingsObj = d.optJSONObject("settings") ?: JSONObject().apply {
                        val k = d.optString("key")
                        if (k.isNotBlank()) put(k, d.optInt("value", 50).coerceIn(0, 100))
                    }
                    tv.sendRequest("ssap://settings/setSystemSettings", JSONObject().put("category", "picture").put("settings", settingsObj))
                }
                "app" -> {
                    val id = d.optString("id")
                    tv.launchApp(id)
                }
                "open_url" -> {
                    val u = d.optString("url")
                    tv.openUrl(u)
                }
                "message" -> {
                    val text = d.optString("text")
                    tv.sendToast(text)
                }
                "input" -> {
                    val id = d.optString("id")
                    tv.switchInput(id)
                }
            }
            return JSONObject().put("ok", true).toString()
        } catch (e: Exception) {
            return JSONObject().put("ok", false).put("error", e.message ?: "Unknown error").toString()
        }
    }
}
