// The BloodFlow Program — native bridge. Shared state for home-screen widgets.
package com.gmwester.bloodflow.bridge

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject

/** Stores the widget catalog, theme colours, per-widget data and which module
 *  widget each placed home-screen widget shows. Keys are "module/widget". */
object WidgetStore {
    private const val PREFS = "bloodflow_widgets"
    private const val PENDING_TTL_MS = 120_000L

    private fun prefs(ctx: Context): SharedPreferences =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun key(module: String, widget: String) = "$module/$widget"

    fun setCatalog(ctx: Context, catalog: JSONArray, palette: JSONObject) {
        prefs(ctx).edit()
            .putString("catalog", catalog.toString())
            .putString("palette", palette.toString())
            .apply()
    }

    fun catalog(ctx: Context): JSONArray =
        try { JSONArray(prefs(ctx).getString("catalog", "[]")) } catch (e: Exception) { JSONArray() }

    fun palette(ctx: Context): JSONObject =
        try { JSONObject(prefs(ctx).getString("palette", "{}")) } catch (e: Exception) { JSONObject() }

    fun entry(ctx: Context, key: String): JSONObject? {
        val list = catalog(ctx)
        for (i in 0 until list.length()) {
            val e = list.optJSONObject(i) ?: continue
            if (key(e.optString("module"), e.optString("widget")) == key) return e
        }
        return null
    }

    fun assign(ctx: Context, appWidgetId: Int, key: String) {
        prefs(ctx).edit().putString("w.$appWidgetId", key).apply()
    }

    fun assignment(ctx: Context, appWidgetId: Int): String? = prefs(ctx).getString("w.$appWidgetId", null)

    fun unassign(ctx: Context, appWidgetId: Int) {
        prefs(ctx).edit().remove("w.$appWidgetId").apply()
    }

    fun idsFor(ctx: Context, key: String): List<Int> =
        prefs(ctx).all.filter { it.key.startsWith("w.") && it.value == key }
            .mapNotNull { it.key.removePrefix("w.").toIntOrNull() }

    fun setData(ctx: Context, key: String, data: JSONObject) {
        prefs(ctx).edit().putString("d.$key", data.toString()).apply()
    }

    fun data(ctx: Context, key: String): JSONObject =
        try { JSONObject(prefs(ctx).getString("d.$key", "{}")) } catch (e: Exception) { JSONObject() }

    /** Remembered just before asking the launcher to pin, so the new widget knows what to show. */
    fun setPendingPin(ctx: Context, key: String) {
        prefs(ctx).edit().putString("pending", key).putLong("pendingAt", System.currentTimeMillis()).apply()
    }

    fun takePendingPin(ctx: Context): String? {
        val p = prefs(ctx)
        val key = p.getString("pending", null) ?: return null
        val fresh = System.currentTimeMillis() - p.getLong("pendingAt", 0) < PENDING_TTL_MS
        p.edit().remove("pending").remove("pendingAt").apply()
        return if (fresh) key else null
    }
}
