package com.example.lgtvremote.tiles

import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import androidx.annotation.RequiresApi
import com.example.lgtvremote.R
import com.example.lgtvremote.ir.IrBlasterController
import com.example.lgtvremote.widget.TvRemoteWidgetProvider
import com.example.lgtvremote.widget.TvWidgetDispatcher
import java.util.concurrent.Executors

/**
 * Android Quick Settings Tile for one-tap TV Power toggle directly from the notification shade
 * or lock screen, without launching the full remote app.
 */
@RequiresApi(Build.VERSION_CODES.N)
class TvPowerTileService : TileService() {

    private val executor = Executors.newSingleThreadExecutor()

    override fun onStartListening() {
        super.onStartListening()
        refreshTile()
    }

    override fun onClick() {
        super.onClick()
        executor.execute {
            val dispatcher = TvWidgetDispatcher(applicationContext)
            val updated = dispatcher.executeWidgetAction(TvWidgetDispatcher.ACTION_POWER)
            // If Wi-Fi wake/off failed (e.g., TV in deep sleep without WoL), fall back to IR Blaster when available
            if (updated.statusText == "TV Offline") {
                val ir = IrBlasterController(applicationContext)
                if (ir.hasIrEmitter()) {
                    ir.transmit(updated.brand, "power")
                }
            }
            TvRemoteWidgetProvider.syncFromApp(
                applicationContext,
                powerOn = updated.powerOn,
                statusText = updated.statusText
            )
            refreshTile()
        }
    }

    private fun refreshTile() {
        val tile = qsTile ?: return
        val snap = TvWidgetDispatcher(applicationContext).readSnapshot()
        tile.label = getString(R.string.qs_tile_power_label)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = snap.tvLabel
        }
        tile.state = if (snap.powerOn) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.updateTile()
    }
}
