package com.example.lgtvremote.ir

import android.content.Context
import android.hardware.ConsumerIrManager
import org.json.JSONObject

/**
 * Native Android IR Blaster fallback controller using ConsumerIrManager.
 * Supports NEC (LG, Roku/TCL, Hisense, Soundbars), Samsung32, and Sony SIRC-12
 * so devices with an IR emitter can power on deep-sleep TVs and control non-smart AV gear.
 */
class IrBlasterController(context: Context) {

    private val irManager: ConsumerIrManager? = try {
        context.applicationContext.getSystemService(Context.CONSUMER_IR_SERVICE) as? ConsumerIrManager
    } catch (_: Exception) {
        null
    }

    fun hasIrEmitter(): Boolean {
        return try {
            irManager?.hasIrEmitter() == true
        } catch (_: Exception) {
            false
        }
    }

    fun transmit(brand: String, command: String): JSONObject {
        val normBrand = resolveBrand(brand)
        val normCmd = command.trim().lowercase()
        val spec = lookupCode(normBrand, normCmd)
            ?: return JSONObject()
                .put("ok", false)
                .put("available", hasIrEmitter())
                .put("error", "Unsupported IR brand or command ($normBrand/$normCmd).")

        if (!hasIrEmitter()) {
            return JSONObject()
                .put("ok", false)
                .put("available", false)
                .put("brand", normBrand)
                .put("command", normCmd)
                .put("frequencyHz", spec.frequencyHz)
                .put("error", "This Android device does not have a built-in IR blaster.")
        }

        val pattern = when (spec.protocol) {
            "samsung32" -> encodeSamsung32(spec.code)
            "sony_sirc12" -> encodeSirc12(spec.code)
            else -> encodeNec(spec.code)
        }

        return try {
            irManager?.transmit(spec.frequencyHz, pattern)
            JSONObject()
                .put("ok", true)
                .put("available", true)
                .put("brand", normBrand)
                .put("command", normCmd)
                .put("protocol", spec.protocol)
                .put("frequencyHz", spec.frequencyHz)
                .put("pulseCount", pattern.size)
        } catch (e: Exception) {
            JSONObject()
                .put("ok", false)
                .put("available", true)
                .put("error", e.message ?: "IR transmit failed")
        }
    }

    private data class IrCodeSpec(val protocol: String, val frequencyHz: Int, val code: Long)

    private fun resolveBrand(brand: String): String {
        return when (brand.trim().lowercase()) {
            "tcl" -> "roku"
            "vizio", "philips" -> "lg"
            "lg", "samsung", "sony", "roku", "hisense", "soundbar" -> brand.trim().lowercase()
            else -> "lg"
        }
    }

    private fun lookupCode(brand: String, cmd: String): IrCodeSpec? {
        val map = when (brand) {
            "lg" -> Pair("nec" to 38000, mapOf(
                "power" to 0x20DF10EFL,
                "mute" to 0x20DF906FL,
                "vol_up" to 0x20DF40BFL,
                "vol_down" to 0x20DFC03FL,
                "input" to 0x20DFD02FL,
                "up" to 0x20DF02FDL,
                "down" to 0x20DF827DL,
                "left" to 0x20DFE01FL,
                "right" to 0x20DF609FL,
                "ok" to 0x20DF22DDL,
                "back" to 0x20DF14EBL,
                "home" to 0x20DF3EC1L
            ))
            "samsung" -> Pair("samsung32" to 38000, mapOf(
                "power" to 0xE0E040BFL,
                "mute" to 0xE0E0F00FL,
                "vol_up" to 0xE0E0E01FL,
                "vol_down" to 0xE0E0D02FL,
                "input" to 0xE0E0807FL,
                "up" to 0xE0E006F9L,
                "down" to 0xE0E08679L,
                "left" to 0xE0E0A659L,
                "right" to 0xE0E046B9L,
                "ok" to 0xE0E016E9L,
                "back" to 0xE0E01AE5L,
                "home" to 0xE0E09E61L
            ))
            "sony" -> Pair("sony_sirc12" to 40000, mapOf(
                "power" to 0x095L,
                "mute" to 0x094L,
                "vol_up" to 0x092L,
                "vol_down" to 0x093L,
                "input" to 0x0A5L,
                "up" to 0x0F4L,
                "down" to 0x0F5L,
                "left" to 0x0B4L,
                "right" to 0x0B3L,
                "ok" to 0x0E5L,
                "back" to 0x0E3L,
                "home" to 0x0E0L
            ))
            "roku" -> Pair("nec" to 38000, mapOf(
                "power" to 0x5743E817L,
                "mute" to 0x574304FBL,
                "vol_up" to 0x5743F00FL,
                "vol_down" to 0x574308F7L,
                "input" to 0x57436897L,
                "up" to 0x57439867L,
                "down" to 0x5743CC33L,
                "left" to 0x57437887L,
                "right" to 0x5743B44BL,
                "ok" to 0x574354ABL,
                "back" to 0x57436699L,
                "home" to 0x5743C03FL
            ))
            "hisense" -> Pair("nec" to 38000, mapOf(
                "power" to 0x00BF0DF2L,
                "mute" to 0x00BF0EF1L,
                "vol_up" to 0x00BF44BBL,
                "vol_down" to 0x00BF43BCL,
                "input" to 0x00BF12EDL,
                "up" to 0x00BF16E9L,
                "down" to 0x00BF17E8L,
                "left" to 0x00BF19E6L,
                "right" to 0x00BF18E7L,
                "ok" to 0x00BF15EAL,
                "back" to 0x00BF48B7L,
                "home" to 0x00BF4AB5L
            ))
            "soundbar" -> Pair("nec" to 38000, mapOf(
                "power" to 0x00FF00FFL,
                "mute" to 0x00FF40BFL,
                "vol_up" to 0x00FF807FL,
                "vol_down" to 0x00FF906FL,
                "input" to 0x00FF20DFL
            ))
            else -> return null
        }

        val code = map.second[cmd] ?: return null
        return IrCodeSpec(map.first.first, map.first.second, code)
    }

    private fun encodeNec(code: Long): IntArray {
        val out = IntArray(67)
        out[0] = 9000
        out[1] = 4500
        var idx = 2
        for (bit in 31 downTo 0) {
            val isOne = ((code ushr bit) and 1L) == 1L
            out[idx++] = 560
            out[idx++] = if (isOne) 1690 else 560
        }
        out[idx] = 560
        return out
    }

    private fun encodeSamsung32(code: Long): IntArray {
        val out = IntArray(67)
        out[0] = 4500
        out[1] = 4500
        var idx = 2
        for (bit in 31 downTo 0) {
            val isOne = ((code ushr bit) and 1L) == 1L
            out[idx++] = 560
            out[idx++] = if (isOne) 1690 else 560
        }
        out[idx] = 560
        return out
    }

    private fun encodeSirc12(code: Long): IntArray {
        val out = IntArray(25)
        out[0] = 2400
        var idx = 1
        for (bit in 0 until 12) {
            val isOne = ((code ushr bit) and 1L) == 1L
            out[idx++] = 600
            out[idx++] = if (isOne) 1200 else 600
        }
        return out
    }
}
