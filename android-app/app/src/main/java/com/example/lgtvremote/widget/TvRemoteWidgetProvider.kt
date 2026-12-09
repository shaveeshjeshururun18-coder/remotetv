package com.example.lgtvremote.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews
import com.example.lgtvremote.MainActivity
import com.example.lgtvremote.R

/**
 * Android Home Screen Quick Remote Widget (Power, Mute, Volume Down, Volume Up).
 * Dispatches commands directly over Wi-Fi via TvWidgetDispatcher without opening MainActivity.
 */
class TvRemoteWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        val snapshot = TvWidgetDispatcher(context).readSnapshot()
        for (widgetId in appWidgetIds) {
            appWidgetManager.updateAppWidget(widgetId, buildRemoteViews(context, snapshot))
        }
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        val action = intent.action ?: return
        if (!TvWidgetDispatcher.ALLOWED_ACTIONS.contains(action)) return

        val pendingResult = goAsync()
        Thread {
            try {
                val dispatcher = TvWidgetDispatcher(context)
                val updated = dispatcher.executeWidgetAction(action)
                updateAllWidgets(context, updated)
            } finally {
                pendingResult.finish()
            }
        }.start()
    }

    companion object {
        private const val REQ_OPEN_APP = 100
        private const val REQ_POWER = 101
        private const val REQ_MUTE = 102
        private const val REQ_VOL_DOWN = 103
        private const val REQ_VOL_UP = 104

        fun syncFromApp(
            context: Context,
            tvLabel: String? = null,
            brand: String? = null,
            volume: Int? = null,
            muted: Boolean? = null,
            powerOn: Boolean? = null,
            statusText: String? = null
        ) {
            try {
                val dispatcher = TvWidgetDispatcher(context)
                val snapshot = dispatcher.saveFromApp(
                    tvLabel = tvLabel,
                    brand = brand,
                    volume = volume,
                    muted = muted,
                    powerOn = powerOn,
                    statusText = statusText
                )
                updateAllWidgets(context, snapshot)
            } catch (_: Exception) {
                // Avoid impacting foreground UI if launcher widget manager is unavailable
            }
        }

        fun requestPinWidget(context: Context): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
            return try {
                val mgr = AppWidgetManager.getInstance(context)
                if (!mgr.isRequestPinAppWidgetSupported) return false
                val provider = ComponentName(context, TvRemoteWidgetProvider::class.java)
                mgr.requestPinAppWidget(provider, null, null)
            } catch (_: Exception) {
                false
            }
        }

        fun updateAllWidgets(context: Context, snapshot: WidgetSnapshot) {
            val mgr = AppWidgetManager.getInstance(context)
            val component = ComponentName(context, TvRemoteWidgetProvider::class.java)
            val ids = mgr.getAppWidgetIds(component)
            if (ids.isEmpty()) return
            val views = buildRemoteViews(context, snapshot)
            for (id in ids) {
                mgr.updateAppWidget(id, views)
            }
        }

        private fun buildRemoteViews(context: Context, snapshot: WidgetSnapshot): RemoteViews {
            val views = RemoteViews(context.packageName, R.layout.widget_tv_remote)
            views.setTextViewText(R.id.widget_tv_title, snapshot.tvLabel)
            views.setTextViewText(R.id.widget_status_text, snapshot.statusText)
            views.setTextViewText(
                R.id.widget_vol_level,
                if (snapshot.muted) "MUTE" else "${snapshot.volume}%"
            )
            views.setInt(
                R.id.widget_btn_mute,
                "setBackgroundResource",
                if (snapshot.muted) R.drawable.widget_btn_mute_active else R.drawable.widget_btn_mute
            )

            // Header tap opens the full SSJ Click app
            val openAppIntent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val openAppPending = PendingIntent.getActivity(
                context,
                REQ_OPEN_APP,
                openAppIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            views.setOnClickPendingIntent(R.id.widget_header, openAppPending)

            // Quick-access button PendingIntents (explicit component + FLAG_IMMUTABLE)
            views.setOnClickPendingIntent(
                R.id.widget_btn_power,
                actionPendingIntent(context, TvWidgetDispatcher.ACTION_POWER, REQ_POWER)
            )
            views.setOnClickPendingIntent(
                R.id.widget_btn_mute,
                actionPendingIntent(context, TvWidgetDispatcher.ACTION_MUTE, REQ_MUTE)
            )
            views.setOnClickPendingIntent(
                R.id.widget_btn_vol_down,
                actionPendingIntent(context, TvWidgetDispatcher.ACTION_VOL_DOWN, REQ_VOL_DOWN)
            )
            views.setOnClickPendingIntent(
                R.id.widget_btn_vol_up,
                actionPendingIntent(context, TvWidgetDispatcher.ACTION_VOL_UP, REQ_VOL_UP)
            )

            return views
        }

        private fun actionPendingIntent(context: Context, action: String, requestCode: Int): PendingIntent {
            val intent = Intent(context, TvRemoteWidgetProvider::class.java).apply {
                this.action = action
            }
            return PendingIntent.getBroadcast(
                context,
                requestCode,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        }
    }
}
