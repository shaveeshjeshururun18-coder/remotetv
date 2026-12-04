package com.example.lgtvremote

import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.VibrationEffect
import android.os.Vibrator
import android.webkit.JavascriptInterface
import org.json.JSONObject

class WebAppInterface(
    private val context: Context,
    private val tv: LGTVClient,
    private val onOpenSettings: (() -> Unit)? = null
) {
    private val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
    private val mainHandler = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun vibrate(ms: Long) {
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
    fun openSettings() {
        mainHandler.post {
            onOpenSettings?.invoke()
        }
    }

    @JavascriptInterface
    fun getState(): String {
        return if (tv.connMode == "pc") {
            val pcState = tv.getFromPc("state")
            if (pcState.isNotBlank() && pcState != "{}") pcState else tv.getStateJson()
        } else {
            tv.getStateJson()
        }
    }

    @JavascriptInterface
    fun getMeta(): String {
        return if (tv.connMode == "pc") {
            val pcMeta = tv.getFromPc("meta")
            if (pcMeta.isNotBlank() && pcMeta != "{}") pcMeta else tv.getMetaJson()
        } else {
            tv.getMetaJson()
        }
    }

    @JavascriptInterface
    fun getSettings(): String {
        val obj = JSONObject().apply {
            put("host", tv.host)
            put("mac", tv.mac)
            put("pc_url", tv.pcServerUrl)
            put("mode", tv.connMode)
            put("client_key", tv.clientKey)
            put("connected", tv.isConnected && tv.isRegistered)
            put("status_text", tv.connectionStatusText)
        }
        return obj.toString()
    }

    @JavascriptInterface
    fun saveSettings(host: String, mac: String, pcUrl: String, mode: String): String {
        tv.updateSettings(host, mac, pcUrl, mode)
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun wakeOnLan() {
        tv.wakeOnLan()
    }

    @JavascriptInterface
    fun reconnect() {
        tv.disconnect()
        tv.connect()
    }

    @JavascriptInterface
    fun discoverTvs(): String {
        return tv.discoverTvsJson()
    }

    @JavascriptInterface
    fun mouse(bodyJson: String) {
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
        try {
            if (tv.connMode == "pc") {
                val endpoint = if (url.contains("action")) "action" else if (url.contains("mouse")) "mouse" else "action"
                return tv.forwardToPc(endpoint, bodyJson)
            }

            val d = JSONObject(bodyJson)
            val a = d.optString("action")

            when (a) {
                "vol_set" -> {
                    val v = d.optInt("value", tv.currentVolume)
                    tv.setVolume(v)
                }
                "vol_up" -> tv.volumeUp()
                "vol_down" -> tv.volumeDown()
                "mute_toggle" -> tv.toggleMute()
                "mute" -> tv.setMute(d.optBoolean("value", true))
                "power_on", "wol" -> tv.wakeOnLan()
                "power_off" -> tv.powerOff()
                "power_toggle" -> {
                    if (tv.isConnected && tv.isRegistered) {
                        tv.powerOff()
                    } else {
                        tv.wakeOnLan()
                        tv.connect()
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
                "sound_output" -> {
                    val out = d.optString("output")
                    if (out.isNotBlank()) tv.sendRequest("ssap://audio/changeSoundOutput", JSONObject().put("output", out))
                }
                "play" -> tv.play()
                "pause" -> tv.pause()
                "play_pause" -> {
                    tv.play()
                }
                "stop" -> tv.stop()
                "rewind" -> tv.rewind()
                "fast_forward" -> tv.fastForward()
                "screen_off" -> tv.screenOff()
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
