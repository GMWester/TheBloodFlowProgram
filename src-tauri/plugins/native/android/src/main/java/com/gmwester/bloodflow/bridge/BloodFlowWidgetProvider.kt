// The BloodFlow Program — native bridge. Home-screen widget.
package com.gmwester.bloodflow.bridge

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.BitmapFactory
import android.graphics.Color
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject

/**
 * One provider renders every module widget. What it shows depends on the widget type
 * declared in the module manifest (`widgets[].native.android.type`):
 *  - clock:     live time and date (TextClock, no updates needed)
 *  - text:      title / value / subtitle sent by the module with BloodFlow.widgets.update()
 *  - countdown: like text, plus a live countdown to `endsAt` (ms since epoch)
 *  - image:     a picture the module draws (`image`: base64 PNG, e.g. a map snapshot)
 */
class BloodFlowWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, manager: AppWidgetManager, appWidgetIds: IntArray) {
        for (id in appWidgetIds) render(context, manager, id)
    }

    override fun onDeleted(context: Context, appWidgetIds: IntArray) {
        for (id in appWidgetIds) WidgetStore.unassign(context, id)
    }

    override fun onReceive(context: Context, intent: Intent) {
        super.onReceive(context, intent)
        if (intent.action == ACTION_PINNED) {
            val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            val key = intent.getStringExtra(EXTRA_KEY)
            if (id != AppWidgetManager.INVALID_APPWIDGET_ID && key != null) {
                WidgetStore.assign(context, id, key)
                WidgetStore.takePendingPin(context)
                render(context, AppWidgetManager.getInstance(context), id)
            }
        }
    }

    companion object {
        const val ACTION_PINNED = "com.gmwester.bloodflow.bridge.WIDGET_PINNED"
        const val EXTRA_KEY = "com.gmwester.bloodflow.bridge.WIDGET_KEY"

        fun component(context: Context) = ComponentName(context, BloodFlowWidgetProvider::class.java)

        fun renderAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            for (id in manager.getAppWidgetIds(component(context))) render(context, manager, id)
        }

        fun renderKey(context: Context, key: String) {
            val manager = AppWidgetManager.getInstance(context)
            for (id in WidgetStore.idsFor(context, key)) render(context, manager, id)
        }

        private fun color(p: JSONObject, name: String, fallback: String): Int =
            try { Color.parseColor(p.optString(name, fallback)) } catch (e: Exception) { Color.parseColor(fallback) }

        private fun launchIntent(context: Context, module: String?): Intent {
            val intent = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: Intent()
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            if (module != null) {
                intent.action = Intent.ACTION_VIEW
                intent.putExtra(NativePlugin.EXTRA_MODULE, module)
            }
            return intent
        }

        fun render(context: Context, manager: AppWidgetManager, id: Int) {
            val views = RemoteViews(context.packageName, R.layout.bloodflow_widget)
            val key = WidgetStore.assignment(context, id)
            val entry = key?.let { WidgetStore.entry(context, it) }
            // Widget colours: the module's own widget palette if set, else the shared one.
            val all = WidgetStore.palette(context)
            val p = entry?.optString("module")?.let { all.optJSONObject("modules")?.optJSONObject(it) } ?: all
            val bg = color(p, "surface", "#2f2f2f")
            val text = color(p, "text", "#ececec")
            val muted = color(p, "muted", "#a8a8a8")
            val accent = color(p, "accentText", "#ff6a5c")
            views.setInt(R.id.bf_bg, "setColorFilter", bg)
            for (v in intArrayOf(R.id.bf_value, R.id.bf_clock_time, R.id.bf_chrono)) views.setTextColor(v, text)
            views.setTextColor(R.id.bf_title, accent)
            views.setTextColor(R.id.bf_subtitle, muted)
            views.setTextColor(R.id.bf_clock_date, muted)
            for (v in intArrayOf(R.id.bf_clock_time, R.id.bf_clock_date, R.id.bf_chrono, R.id.bf_image)) views.setViewVisibility(v, View.GONE)
            views.setViewVisibility(R.id.bf_value, View.VISIBLE)

            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

            if (key == null || entry == null) {
                views.setTextViewText(R.id.bf_title, "BloodFlow")
                views.setTextViewText(
                    R.id.bf_value,
                    context.getString(if (key == null) R.string.bloodflow_widget_unset else R.string.bloodflow_widget_missing)
                )
                views.setTextViewText(R.id.bf_subtitle, "")
                val configure = Intent(context, WidgetConfigActivity::class.java)
                    .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                views.setOnClickPendingIntent(R.id.bf_root, PendingIntent.getActivity(context, id, configure, flags))
                manager.updateAppWidget(id, views)
                return
            }

            val module = entry.optString("module")
            val data = WidgetStore.data(context, key)
            val type = entry.optString("type", "text")
            views.setTextViewText(R.id.bf_title, data.optString("title", "").ifEmpty { entry.optString("name") })
            entry.optString("iconPath", "").takeIf { it.isNotEmpty() }?.let { path ->
                BitmapFactory.decodeFile(path)?.let { views.setImageViewBitmap(R.id.bf_icon, it) }
            }
            views.setTextViewText(R.id.bf_subtitle, data.optString("subtitle", "").ifEmpty { entry.optString("moduleName") })

            when (type) {
                "clock" -> {
                    views.setViewVisibility(R.id.bf_clock_time, View.VISIBLE)
                    views.setViewVisibility(R.id.bf_clock_date, View.VISIBLE)
                    views.setViewVisibility(R.id.bf_value, View.GONE)
                    views.setTextViewText(R.id.bf_subtitle, data.optString("subtitle", ""))
                }
                "countdown" -> {
                    val endsAt = data.optLong("endsAt", 0L)
                    val left = endsAt - System.currentTimeMillis()
                    if (endsAt > 0 && left > 0) {
                        views.setViewVisibility(R.id.bf_chrono, View.VISIBLE)
                        views.setViewVisibility(R.id.bf_value, View.GONE)
                        views.setChronometer(R.id.bf_chrono, SystemClock.elapsedRealtime() + left, null, true)
                        views.setChronometerCountDown(R.id.bf_chrono, true)
                        scheduleRefresh(context, id, endsAt)
                    } else {
                        views.setTextViewText(R.id.bf_value, data.optString(if (endsAt > 0) "doneText" else "value", "").ifEmpty { if (endsAt > 0) "Finished" else "Nothing running" })
                    }
                }
                "image" -> {
                    val b64 = data.optString("image", "").substringAfter("base64,")
                    val bitmap = if (b64.isNotEmpty()) try {
                        val bytes = android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    } catch (e: Exception) { null } else null
                    if (bitmap != null) {
                        views.setViewVisibility(R.id.bf_image, View.VISIBLE)
                        views.setImageViewBitmap(R.id.bf_image, bitmap)
                        views.setViewVisibility(R.id.bf_value, View.GONE)
                    } else {
                        views.setTextViewText(R.id.bf_value, data.optString("value", "").ifEmpty { "Open the module to draw this widget" })
                    }
                }
                else -> views.setTextViewText(R.id.bf_value, data.optString("value", "").ifEmpty { entry.optString("description") })
            }
            views.setOnClickPendingIntent(R.id.bf_root, PendingIntent.getActivity(context, id, launchIntent(context, module), flags))
            manager.updateAppWidget(id, views)
        }

        /** Redraw a countdown widget once it reaches zero (inexact alarm, no permission needed). */
        private fun scheduleRefresh(context: Context, id: Int, at: Long) {
            val intent = Intent(context, BloodFlowWidgetProvider::class.java)
                .setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE)
                .putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, intArrayOf(id))
            val pi = PendingIntent.getBroadcast(context, 10_000 + id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val am = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
            am.set(AlarmManager.RTC, at + 500, pi)
        }
    }
}
