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
 * Android Quick Settings Tile for instant TV Mute toggle from the notification shade or lock screen.
 */
@RequiresApi(Build.VERSION_CODES.N)
class TvMuteTileService : TileService() {

    private val executor = Executors.newSingleThreadExecutor()

    override fun onStartListening() {
        super.onStartListening()
        refreshTile()
    }

    override fun onClick() {
        super.onClick()
        executor.execute {
            val dispatcher = TvWidgetDispatcher(applicationContext)
            val updated = dispatcher.executeWidgetAction(TvWidgetDispatcher.ACTION_MUTE)
            if (updated.statusText == "TV Offline") {
                val ir = IrBlasterController(applicationContext)
                if (ir.hasIrEmitter()) {
                    ir.transmit(updated.brand, "mute")
                }
            }
            TvRemoteWidgetProvider.syncFromApp(
                applicationContext,
                muted = updated.muted,
                statusText = updated.statusText
            )
            refreshTile()
        }
    }

    private fun refreshTile() {
        val tile = qsTile ?: return
        val snap = TvWidgetDispatcher(applicationContext).readSnapshot()
        tile.label = getString(R.string.qs_tile_mute_label)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = if (snap.muted) "Muted · ${snap.tvLabel}" else "Vol ${snap.volume}%"
        }
        tile.state = if (snap.muted) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
        tile.updateTile()
    }
}
