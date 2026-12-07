// The BloodFlow Program — native bridge for Android.
// Called from Rust (src-tauri/plugins/native/src/lib.rs), never directly from JavaScript.
package com.gmwester.bloodflow.bridge

import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Build
import android.util.Base64
import android.webkit.WebView
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import org.json.JSONObject

@InvokeArg
class PinShortcutArgs {
    var id: String = ""
    var label: String = ""
    var iconPngBase64: String? = null
}

@InvokeArg
class IdArgs {
    var id: String = ""
}

@TauriPlugin
class NativePlugin(private val activity: Activity) : Plugin(activity) {

    companion object {
        /** Intent extra naming the module a shortcut or widget opens. */
        const val EXTRA_MODULE = "com.gmwester.bloodflow.MODULE"

        @Volatile
        var pendingModule: String? = null
    }

    override fun load(webView: WebView) {
        super.load(webView)
        capture(activity.intent)
    }

    override fun onNewIntent(intent: Intent) {
        capture(intent)
    }

    private fun capture(intent: Intent?) {
        val id = intent?.getStringExtra(EXTRA_MODULE) ?: return
        pendingModule = id
        intent.removeExtra(EXTRA_MODULE)
    }

    // ------------------------------------------------------------ shortcuts

    @Command
    fun shortcutsSupported(invoke: Invoke) {
        val ret = JSObject()
        ret.put("supported", ShortcutManagerCompat.isRequestPinShortcutSupported(activity))
        invoke.resolve(ret)
    }

    @Command
    fun pinShortcut(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(PinShortcutArgs::class.java)
            val launch = Intent(activity, activity.javaClass).apply {
                action = Intent.ACTION_VIEW
                putExtra(EXTRA_MODULE, args.id)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
            val bitmap = args.iconPngBase64?.let {
                val bytes = Base64.decode(it, Base64.DEFAULT)
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
            }
            val icon = if (bitmap != null) IconCompat.createWithAdaptiveBitmap(bitmap)
            else IconCompat.createWithResource(activity, activity.applicationInfo.icon)
            val info = ShortcutInfoCompat.Builder(activity, "module-${args.id}")
                .setShortLabel(args.label.take(24))
                .setLongLabel(args.label)
                .setIcon(icon)
                .setIntent(launch)
                .build()
            // Also list it in the long-press menu of the app icon.
            try { ShortcutManagerCompat.pushDynamicShortcut(activity, info) } catch (e: Exception) { }
            val requested = ShortcutManagerCompat.requestPinShortcut(activity, info, null)
            val ret = JSObject()
            ret.put("requested", requested)
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Could not create the shortcut")
        }
    }

    @Command
    fun removeShortcut(invoke: Invoke) {
        val args = invoke.parseArgs(IdArgs::class.java)
        val ids = listOf("module-${args.id}")
        try {
            ShortcutManagerCompat.removeDynamicShortcuts(activity, ids)
            // Pinned shortcuts cannot be deleted by apps, only disabled.
            ShortcutManagerCompat.disableShortcuts(activity, ids, "This module was removed")
        } catch (e: Exception) { }
        invoke.resolve()
    }

    @Command
    fun takeLaunchModule(invoke: Invoke) {
        val ret = JSObject()
        pendingModule?.let { ret.put("module", it) }
        pendingModule = null
        invoke.resolve(ret)
    }

    // ------------------------------------------------------------ home-screen widgets

    @Command
    fun widgetsSupported(invoke: Invoke) {
        val ret = JSObject()
        ret.put("supported", AppWidgetManager.getInstance(activity) != null)
        invoke.resolve(ret)
    }

    @Command
    fun syncWidgets(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val catalog = args.optJSONArray("catalog") ?: JSONArray()
            val palette = args.optJSONObject("palette") ?: JSONObject()
            WidgetStore.setCatalog(activity, catalog, palette)
            BloodFlowWidgetProvider.renderAll(activity)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Could not update widgets")
        }
    }

    @Command
    fun setWidgetData(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val key = WidgetStore.key(args.getString("module"), args.getString("widget"))
            WidgetStore.setData(activity, key, args.optJSONObject("data") ?: JSONObject())
            BloodFlowWidgetProvider.renderKey(activity, key)
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Could not update the widget")
        }
    }

    @Command
    fun pinWidget(invoke: Invoke) {
        val ret = JSObject()
        try {
            val args = invoke.getArgs()
            val key = WidgetStore.key(args.getString("module"), args.getString("widget"))
            val manager = AppWidgetManager.getInstance(activity)
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !manager.isRequestPinAppWidgetSupported) {
                ret.put("requested", false)
                invoke.resolve(ret)
                return
            }
            WidgetStore.setPendingPin(activity, key)
            val callback = Intent(activity, BloodFlowWidgetProvider::class.java)
                .setAction(BloodFlowWidgetProvider.ACTION_PINNED)
                .putExtra(BloodFlowWidgetProvider.EXTRA_KEY, key)
            // Mutable so the launcher can add the new widget id to the callback.
            val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
            val pi = PendingIntent.getBroadcast(activity, key.hashCode(), callback, PendingIntent.FLAG_UPDATE_CURRENT or mutable)
            ret.put("requested", manager.requestPinAppWidget(BloodFlowWidgetProvider.component(activity), null, pi))
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Could not add the widget")
        }
    }
}
