// The BloodFlow Program — native bridge for Android.
// Called from Rust (src-tauri/plugins/native/src/lib.rs), never directly from JavaScript.
package com.gmwester.bloodflow.bridge

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.ContentUris
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.media.MediaMetadataRetriever
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Process
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.provider.Settings
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Size
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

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

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_AUDIO], alias = "mediaNew"),
        Permission(strings = [Manifest.permission.READ_EXTERNAL_STORAGE], alias = "mediaOld"),
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone"),
    ]
)
class NativePlugin(private val activity: Activity) : Plugin(activity) {

    companion object {
        /** Intent extra naming the module a shortcut or widget opens. */
        const val EXTRA_MODULE = "com.gmwester.bloodflow.MODULE"

        @Volatile
        var pendingModule: String? = null
    }

    private var webView: WebView? = null
    private var insets = JSObject().apply { put("top", 0); put("bottom", 0); put("left", 0); put("right", 0) }

    override fun load(webView: WebView) {
        super.load(webView)
        this.webView = webView
        // The page itself never zooms: pinching belongs to the module (pictures, drawings, maps).
        webView.settings.setSupportZoom(false)
        webView.settings.builtInZoomControls = false
        webView.settings.displayZoomControls = false
        capture(activity.intent)
        watchInsets(webView)
    }

    /**
     * Android draws apps edge to edge (behind the status and navigation bars) and the web
     * view does not report those areas to CSS. Measure them here and hand them to the page
     * as CSS variables (--sys-top/bottom/left/right, in CSS px); the keyboard counts as bottom.
     */
    private fun watchInsets(webView: WebView) {
        ViewCompat.setOnApplyWindowInsetsListener(webView) { _, windowInsets ->
            val bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            val d = activity.resources.displayMetrics.density
            val next = JSObject()
            next.put("top", (bars.top / d).toDouble())
            next.put("bottom", (maxOf(bars.bottom, ime.bottom) / d).toDouble())
            next.put("left", (bars.left / d).toDouble())
            next.put("right", (bars.right / d).toDouble())
            insets = next
            pushInsets()
            windowInsets
        }
        ViewCompat.requestApplyInsets(webView)
    }

    private fun pushInsets() {
        val i = insets
        val js = "(function(){var s=document.documentElement&&document.documentElement.style;if(!s)return;" +
            "s.setProperty('--sys-top','${i.optDouble("top")}px');s.setProperty('--sys-bottom','${i.optDouble("bottom")}px');" +
            "s.setProperty('--sys-left','${i.optDouble("left")}px');s.setProperty('--sys-right','${i.optDouble("right")}px');" +
            "window.dispatchEvent(new Event('bloodflow-insets'));})()"
        webView?.post { webView?.evaluateJavascript(js, null) }
    }

    @Command
    fun systemInsets(invoke: Invoke) {
        pushInsets()
        invoke.resolve(insets)
    }

    @InvokeArg
    class AppIconArgs {
        var style: String = "dark"
    }

    /**
     * Launcher icon style. The app manifest has one activity-alias per style
     * (.IconDark, .IconLight, .IconOled, .IconClear); exactly one is enabled.
     * The new one is enabled before the others are disabled so the app never
     * disappears from the launcher.
     */
    @Command
    fun setAppIcon(invoke: Invoke) {
        val args = invoke.parseArgs(AppIconArgs::class.java)
        val styles = mapOf("dark" to "IconDark", "light" to "IconLight", "oled" to "IconOled", "clear" to "IconClear")
        val wanted = styles[args.style] ?: return invoke.reject("Unknown icon style")
        try {
            val pm = activity.packageManager
            val pkg = activity.packageName
            fun component(name: String) = ComponentName(pkg, "$pkg.$name")
            pm.setComponentEnabledSetting(component(wanted), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
            for (name in styles.values) {
                if (name != wanted) {
                    pm.setComponentEnabledSetting(component(name), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP)
                }
            }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Could not change the app icon")
        }
    }

    @InvokeArg
    class SystemBarsArgs {
        var dark: Boolean = true
    }

    /** Status/navigation bar icons: light icons on dark themes, dark icons on light themes. */
    @Command
    fun setSystemBars(invoke: Invoke) {
        val args = invoke.parseArgs(SystemBarsArgs::class.java)
        activity.runOnUiThread {
            val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
            controller.isAppearanceLightStatusBars = !args.dark
            controller.isAppearanceLightNavigationBars = !args.dark
        }
        invoke.resolve()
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

    // ------------------------------------------------------------ documents (files from other apps)

    private fun displayName(uri: Uri): String {
        try {
            activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (i >= 0) c.getString(i)?.let { if (it.isNotBlank()) return it }
                }
            }
        } catch (e: Exception) { }
        return uri.lastPathSegment?.substringAfterLast('/')?.ifBlank { null } ?: "file"
    }

    /** The real file behind a media library URI, when the app may read it directly. */
    private fun directPath(uri: Uri): String? {
        if (uri.host != MediaStore.AUTHORITY) return null // host: "0@media" has the user in front
        try {
            activity.contentResolver.query(uri, arrayOf(MediaStore.MediaColumns.DATA), null, null, null)?.use { c ->
                if (c.moveToFirst()) {
                    val p = c.getString(0)
                    if (p != null && File(p).canRead()) return p
                }
            }
        } catch (e: Exception) { }
        return null
    }

    private fun safeFileName(name: String): String =
        name.map { if (it.isISOControl() || "/\\:*?\"<>|".indexOf(it) >= 0) '_' else it }.joinToString("").trim().ifEmpty { "file" }.take(180)

    /** Copy a content:// document into the app cache so the app can read it as a file. */
    @Command
    fun importUri(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val uri = Uri.parse(args.getString("uri"))
            val name = displayName(uri)
            val ret = JSObject()
            ret.put("name", name)
            val writable = activity.checkUriPermission(uri, Process.myPid(), Process.myUid(), Intent.FLAG_GRANT_WRITE_URI_PERMISSION) == PackageManager.PERMISSION_GRANTED
            val direct = directPath(uri)
            if (direct != null) {
                ret.put("path", direct)
                ret.put("writable", File(direct).canWrite())
                ret.put("copied", false)
                invoke.resolve(ret)
                return
            }
            val dir = File(args.getString("dir"))
            dir.mkdirs()
            val out = File(dir, safeFileName(name))
            val input = activity.contentResolver.openInputStream(uri) ?: throw Exception("The file could not be opened")
            input.use { i -> FileOutputStream(out).use { o -> i.copyTo(o, 1 shl 16) } }
            ret.put("path", out.absolutePath)
            ret.put("writable", writable)
            ret.put("copied", true)
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject(e.message ?: "The file could not be read")
        }
    }

    /**
     * Name and type of a document another app handed over, without copying it: BloodFlow
     * first checks whether any installed module opens it (Samsung's My Files offers BloodFlow
     * for every file it does not know the type of).
     */
    @Command
    fun uriInfo(invoke: Invoke) {
        try {
            val uri = Uri.parse(invoke.getArgs().getString("uri"))
            val ret = JSObject()
            ret.put("name", displayName(uri))
            ret.put("mime", try { activity.contentResolver.getType(uri) ?: "" } catch (e: Exception) { "" })
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject(e.message ?: "The file could not be read")
        }
    }

    /** "Open with" for a document BloodFlow cannot open itself: every other app that can. */
    @Command
    fun viewElsewhere(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val uri = Uri.parse(args.getString("uri"))
            var mime = args.optString("mime", "")
            if (mime.isBlank()) mime = try { activity.contentResolver.getType(uri) ?: "" } catch (e: Exception) { "" }
            if (mime.isBlank()) mime = "*/*"
            val view = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            val chooser = Intent.createChooser(view, args.optString("title", "Open with"))
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                chooser.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(activity, activity.javaClass)))
            }
            chooser.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            activity.runOnUiThread {
                try { activity.startActivity(chooser) } catch (e: Exception) { }
            }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "No other app opens this file")
        }
    }

    /** Write a local file back into a content:// document (after the module saved it). */
    @Command
    fun exportToUri(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val uri = Uri.parse(args.getString("uri"))
            val out = activity.contentResolver.openOutputStream(uri, "wt") ?: throw Exception("The document could not be written")
            out.use { o -> FileInputStream(File(args.getString("path"))).use { it.copyTo(o, 1 shl 16) } }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "The document could not be saved")
        }
    }

    @Command
    fun pickDocuments(invoke: Invoke) {
        val args = invoke.getArgs()
        val list = args.optJSONArray("mimeTypes") ?: JSONArray()
        val mimes = (0 until list.length()).map { list.getString(it) }.filter { it.isNotBlank() }
        // Our own document types are unknown to most file providers: show everything then.
        val known = mimes.isNotEmpty() && mimes.none { it.contains("/x-") || it == "application/octet-stream" }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = if (known && mimes.size == 1) mimes[0] else "*/*"
            if (known && mimes.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, args.optBoolean("multiple", false))
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        activity.runOnUiThread { startActivityForResult(invoke, intent, "pickResult") }
    }

    @ActivityCallback
    fun pickResult(invoke: Invoke, result: ActivityResult) {
        val uris = JSONArray()
        val data = result.data
        if (result.resultCode == Activity.RESULT_OK && data != null) {
            val all = ArrayList<Uri>()
            data.clipData?.let { clip -> for (i in 0 until clip.itemCount) all.add(clip.getItemAt(i).uri) }
            if (all.isEmpty()) data.data?.let { all.add(it) }
            for (u in all) {
                try {
                    activity.contentResolver.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                } catch (e: Exception) {
                    try { activity.contentResolver.takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (e2: Exception) { }
                }
                uris.put(u.toString())
            }
        }
        val ret = JSObject()
        ret.put("uris", uris)
        invoke.resolve(ret)
    }

    @Command
    fun createDocument(invoke: Invoke) {
        val args = invoke.getArgs()
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            val m = args.optString("mime", "application/octet-stream")
            type = if (m.contains("/x-")) "application/octet-stream" else m
            putExtra(Intent.EXTRA_TITLE, args.optString("name", "Untitled"))
        }
        activity.runOnUiThread { startActivityForResult(invoke, intent, "createResult") }
    }

    @ActivityCallback
    fun createResult(invoke: Invoke, result: ActivityResult) {
        val ret = JSObject()
        val uri = result.data?.data
        if (result.resultCode == Activity.RESULT_OK && uri != null) {
            ret.put("uri", uri.toString())
            ret.put("name", displayName(uri))
        }
        invoke.resolve(ret)
    }

    // ------------------------------------------------------------ photo, video and music library

    private fun granted(p: String) = ContextCompat.checkSelfPermission(activity, p) == PackageManager.PERMISSION_GRANTED

    private fun visualGranted(): Boolean =
        if (Build.VERSION.SDK_INT >= 33) {
            granted(Manifest.permission.READ_MEDIA_IMAGES) || granted(Manifest.permission.READ_MEDIA_VIDEO) ||
                (Build.VERSION.SDK_INT >= 34 && granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED))
        } else {
            granted(Manifest.permission.READ_EXTERNAL_STORAGE)
        }

    private fun audioGranted(): Boolean =
        if (Build.VERSION.SDK_INT >= 33) granted(Manifest.permission.READ_MEDIA_AUDIO) else granted(Manifest.permission.READ_EXTERNAL_STORAGE)

    /** Only some photos and videos were allowed (Android 14+ "Select photos"). */
    private fun visualPartial(): Boolean =
        Build.VERSION.SDK_INT >= 34 && !granted(Manifest.permission.READ_MEDIA_IMAGES) && !granted(Manifest.permission.READ_MEDIA_VIDEO) &&
            granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)

    /** "All files" access: every file in shared storage, not only photos, videos and music. */
    private fun allFiles(): Boolean =
        if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager()
        else Build.VERSION.SDK_INT < 29 && granted(Manifest.permission.READ_EXTERNAL_STORAGE)

    private fun accessInfo(): JSObject {
        val ret = JSObject()
        ret.put("media", if (visualPartial()) "partial" else if (visualGranted()) "granted" else "denied")
        ret.put("audio", audioGranted())
        ret.put("allFiles", allFiles())
        ret.put("allFilesPossible", Build.VERSION.SDK_INT >= 30)
        return ret
    }

    @Command
    fun mediaAccess(invoke: Invoke) {
        invoke.resolve(accessInfo())
    }

    /**
     * Ask for the library permissions (or, with allFiles, open Android's "All files access"
     * page for BloodFlow). Once Android stops asking (denied twice), the app's settings page
     * opens instead. Resolves with the same answer as mediaAccess.
     */
    @Command
    fun mediaRequestAccess(invoke: Invoke) {
        val args = invoke.getArgs()
        if (args.optBoolean("allFiles", false) && Build.VERSION.SDK_INT >= 30) {
            if (Environment.isExternalStorageManager()) { invoke.resolve(accessInfo()); return }
            val intent = try {
                Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + activity.packageName))
            } catch (e: Exception) { Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION) }
            activity.runOnUiThread {
                try { startActivityForResult(invoke, intent, "accessSettingsResult") }
                catch (e: Exception) { startActivityForResult(invoke, Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION), "accessSettingsResult") }
            }
            return
        }
        if (args.optBoolean("settings", false)) {
            openAppDetails(invoke, activity.packageName)
            return
        }
        if (visualGranted() && audioGranted() && !visualPartial()) { invoke.resolve(accessInfo()); return }
        activity.runOnUiThread { requestPermissionForAlias(if (Build.VERSION.SDK_INT >= 33) "mediaNew" else "mediaOld", invoke, "accessPermissionResult") }
    }

    @PermissionCallback
    fun accessPermissionResult(invoke: Invoke) {
        invoke.resolve(accessInfo())
    }

    @ActivityCallback
    fun accessSettingsResult(invoke: Invoke, result: ActivityResult) {
        invoke.resolve(accessInfo())
    }

    private fun openAppDetails(invoke: Invoke, pkg: String) {
        val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))
        activity.runOnUiThread {
            try { startActivityForResult(invoke, intent, "accessSettingsResult") }
            catch (e: Exception) { invoke.reject(e.message ?: "The settings could not be opened") }
        }
    }

    @Command
    fun mediaQuery(invoke: Invoke) {
        if (!visualGranted() && !audioGranted() && !allFiles()) {
            activity.runOnUiThread { requestPermissionForAlias(if (Build.VERSION.SDK_INT >= 33) "mediaNew" else "mediaOld", invoke, "mediaPermissionResult") }
            return
        }
        Thread { doMediaQuery(invoke) }.start()
    }

    @PermissionCallback
    fun mediaPermissionResult(invoke: Invoke) {
        if (visualGranted() || audioGranted() || allFiles()) Thread { doMediaQuery(invoke) }.start()
        else invoke.reject("Allow BloodFlow to see your photos, videos and music to show them here")
    }

    private fun doMediaQuery(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val kinds = args.optJSONArray("kinds") ?: JSONArray()
            val wanted = (0 until kinds.length()).map { kinds.getString(it) }
            fun want(k: String) = wanted.isEmpty() || wanted.contains(k)
            val offset = args.optInt("offset", 0).coerceAtLeast(0)
            val limit = args.optInt("limit", 200).coerceIn(1, 500)
            val types = ArrayList<String>()
            if (want("image") && (visualGranted() || allFiles())) types.add(MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE.toString())
            if (want("video") && (visualGranted() || allFiles())) types.add(MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO.toString())
            if (want("audio") && (audioGranted() || allFiles())) types.add(MediaStore.Files.FileColumns.MEDIA_TYPE_AUDIO.toString())
            // Other files (BloodFlow documents, 3D models) are only visible with "All files" access.
            val others = (0 until (args.optJSONArray("extensions")?.length() ?: 0))
                .map { args.getJSONArray("extensions").getString(it).lowercase().filter { ch -> ch.isLetterOrDigit() } }
                .filter { it.isNotEmpty() }
            val parts = ArrayList<String>()
            val params = ArrayList<String>()
            if (types.isNotEmpty()) parts.add("${MediaStore.Files.FileColumns.MEDIA_TYPE} IN (${types.joinToString(",")})")
            if (others.isNotEmpty() && allFiles()) {
                val like = others.joinToString(" OR ") { "${MediaStore.MediaColumns.DISPLAY_NAME} LIKE ?" }
                others.forEach { params.add("%.$it") }
                parts.add("(${MediaStore.Files.FileColumns.MEDIA_TYPE} = ${MediaStore.Files.FileColumns.MEDIA_TYPE_NONE} AND ($like))")
            }
            val items = JSONArray()
            if (parts.isNotEmpty()) {
                val selection = parts.joinToString(" OR ")
                activity.contentResolver.query(MediaStore.Files.getContentUri("external"), null, selection, params.toTypedArray(),
                    "${MediaStore.MediaColumns.DATE_MODIFIED} DESC")?.use { c ->
                    fun col(n: String) = c.getColumnIndex(n)
                    val iId = col(MediaStore.MediaColumns._ID)
                    val iData = col(MediaStore.MediaColumns.DATA)
                    val iName = col(MediaStore.MediaColumns.DISPLAY_NAME)
                    val iMime = col(MediaStore.MediaColumns.MIME_TYPE)
                    val iSize = col(MediaStore.MediaColumns.SIZE)
                    val iMod = col(MediaStore.MediaColumns.DATE_MODIFIED)
                    val iTaken = col("datetaken")
                    val iW = col(MediaStore.MediaColumns.WIDTH)
                    val iH = col(MediaStore.MediaColumns.HEIGHT)
                    val iDur = col("duration")
                    val iBucket = col("bucket_display_name")
                    val iType = col(MediaStore.Files.FileColumns.MEDIA_TYPE)
                    if (offset == 0 || c.moveToPosition(offset - 1)) {
                        while (items.length() < limit && c.moveToNext()) {
                            val id = c.getLong(iId)
                            val type = if (iType >= 0) c.getInt(iType) else MediaStore.Files.FileColumns.MEDIA_TYPE_NONE
                            val base = when (type) {
                                MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO -> MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                                MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE -> MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                                MediaStore.Files.FileColumns.MEDIA_TYPE_AUDIO -> MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                                else -> MediaStore.Files.getContentUri("external")
                            }
                            val o = JSONObject()
                            o.put("uri", ContentUris.withAppendedId(base, id).toString())
                            // Without a readable path the app copies the file from its uri when it is opened.
                            if (iData >= 0) c.getString(iData)?.let { if (File(it).canRead()) o.put("path", it) }
                            o.put("name", if (iName >= 0) c.getString(iName) ?: "file" else "file")
                            if (iMime >= 0) o.put("mime", c.getString(iMime) ?: "")
                            if (iSize >= 0) o.put("size", c.getLong(iSize))
                            val modified = if (iMod >= 0) c.getLong(iMod) else 0L
                            o.put("modified", modified)
                            o.put("taken", if (iTaken >= 0 && !c.isNull(iTaken) && c.getLong(iTaken) > 0) c.getLong(iTaken) / 1000 else modified)
                            if (iW >= 0) o.put("width", c.getInt(iW))
                            if (iH >= 0) o.put("height", c.getInt(iH))
                            if (iDur >= 0 && !c.isNull(iDur)) o.put("duration", c.getLong(iDur) / 1000.0)
                            if (iBucket >= 0) o.put("folder", c.getString(iBucket) ?: "")
                            items.put(o)
                        }
                    }
                }
            }
            val ret = JSObject()
            ret.put("items", items)
            ret.put("access", accessInfo())
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Could not read the photo library")
        }
    }

    // ------------------------------------------------------------ folders

    /** Pick a folder; answers its real path (phone storage or memory card) when there is one. */
    @Command
    fun pickFolder(invoke: Invoke) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        activity.runOnUiThread { startActivityForResult(invoke, intent, "folderResult") }
    }

    @ActivityCallback
    fun folderResult(invoke: Invoke, result: ActivityResult) {
        val ret = JSObject()
        val uri = result.data?.data
        if (result.resultCode == Activity.RESULT_OK && uri != null) {
            try { activity.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION) } catch (e: Exception) { }
            ret.put("uri", uri.toString())
            treePath(uri)?.let { ret.put("path", it) }
            ret.put("name", try { DocumentsContract.getTreeDocumentId(uri).substringAfter(':').substringAfterLast('/').ifEmpty { "Phone" } } catch (e: Exception) { "Folder" })
        }
        invoke.resolve(ret)
    }

    /** "primary:DCIM/Camera" -> /storage/emulated/0/DCIM/Camera; memory cards: /storage/<id>/... */
    private fun treePath(uri: Uri): String? {
        if (uri.authority != "com.android.externalstorage.documents") return null
        return try {
            val id = DocumentsContract.getTreeDocumentId(uri)
            val volume = id.substringBefore(':')
            val rel = id.substringAfter(':', "")
            val base = if (volume.equals("primary", true)) Environment.getExternalStorageDirectory().absolutePath else "/storage/$volume"
            if (rel.isEmpty()) base else "$base/$rel"
        } catch (e: Exception) { null }
    }

    /**
     * The phone's storage for "All files" access: the standard folders, app media (WhatsApp,
     * Telegram ... keep their pictures in Android/media), the whole internal storage, and every
     * memory card or USB drive that is in. Android never lets apps read Android/data and
     * Android/obb, whatever access they have.
     */
    @Command
    fun storageFolders(invoke: Invoke) {
        val ret = JSObject()
        val list = JSONArray()
        if (allFiles()) {
            val root = Environment.getExternalStorageDirectory()
            val dirs = arrayListOf(
                "camera" to Environment.DIRECTORY_DCIM, "pictures" to Environment.DIRECTORY_PICTURES,
                "videos" to Environment.DIRECTORY_MOVIES, "music" to Environment.DIRECTORY_MUSIC,
                "downloads" to Environment.DIRECTORY_DOWNLOADS, "documents" to Environment.DIRECTORY_DOCUMENTS,
                "recordings" to "Recordings", "appmedia" to "Android/media",
            )
            for ((id, dir) in dirs) {
                val f = File(root, dir)
                if (f.isDirectory) list.put(JSONObject().put("id", id).put("path", f.absolutePath))
            }
            if (root.isDirectory) list.put(JSONObject().put("id", "storage").put("path", root.absolutePath).put("name", "Phone storage"))
            // memory cards and USB drives
            try {
                val sm = activity.getSystemService(Context.STORAGE_SERVICE) as android.os.storage.StorageManager
                for (v in sm.storageVolumes) {
                    if (v.isPrimary || v.state != Environment.MEDIA_MOUNTED) continue
                    val dir = if (Build.VERSION.SDK_INT >= 30) v.directory else v.uuid?.let { File("/storage/$it") }
                    if (dir == null || !dir.isDirectory) continue
                    val name = try { v.getDescription(activity) } catch (e: Exception) { null } ?: if (v.isRemovable) "Memory card" else "Storage"
                    list.put(JSONObject().put("id", "volume:" + (v.uuid ?: dir.name)).put("path", dir.absolutePath).put("name", name))
                }
            } catch (e: Exception) { }
        }
        ret.put("folders", list)
        ret.put("allFiles", allFiles())
        invoke.resolve(ret)
    }

    // ------------------------------------------------------------ default apps

    /**
     * Which app opens files of a type now. Android lets each person choose ("Always" when it
     * asks); when another app is the default, its settings page is where that choice is undone.
     */
    @Command
    fun defaultApp(invoke: Invoke) {
        val args = invoke.getArgs()
        val mime = args.optString("mime", "image/jpeg")
        val ret = JSObject()
        try {
            val probe = Intent(Intent.ACTION_VIEW).setDataAndType(Uri.parse("content://com.gmwester.bloodflow.probe/file"), mime)
            val info = activity.packageManager.resolveActivity(probe, PackageManager.MATCH_DEFAULT_ONLY)
            val pkg = info?.activityInfo?.packageName ?: ""
            val chooser = pkg.isEmpty() || pkg == "android" || info?.activityInfo?.name?.contains("ResolverActivity") == true
            ret.put("state", if (chooser) "ask" else if (pkg == activity.packageName) "bloodflow" else "other")
            if (!chooser && pkg != activity.packageName) {
                ret.put("package", pkg)
                ret.put("app", info?.loadLabel(activity.packageManager)?.toString() ?: pkg)
            }
        } catch (e: Exception) {
            ret.put("state", "ask")
        }
        invoke.resolve(ret)
    }

    @Command
    fun openAppSettings(invoke: Invoke) {
        val pkg = invoke.getArgs().optString("package", activity.packageName).ifEmpty { activity.packageName }
        openAppDetails(invoke, pkg)
    }

    private fun sampled(path: String, size: Int): Bitmap? {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(path, bounds)
        var sample = 1
        while (bounds.outWidth / (sample * 2) >= size && bounds.outHeight / (sample * 2) >= size) sample *= 2
        return BitmapFactory.decodeFile(path, BitmapFactory.Options().apply { inSampleSize = sample })
    }

    @Command
    fun mediaThumbnail(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val size = args.optInt("size", 256)
            val uri = args.optString("uri", "")
            val path = args.optString("path", "")
            var bmp: Bitmap? = null
            if (Build.VERSION.SDK_INT >= 29 && uri.startsWith("content://")) {
                try { bmp = activity.contentResolver.loadThumbnail(Uri.parse(uri), Size(size, size), null) } catch (e: Exception) { }
            }
            if (bmp == null && path.isNotEmpty()) {
                val mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(path.substringAfterLast('.').lowercase()) ?: ""
                bmp = if (mime.startsWith("video/")) {
                    val r = MediaMetadataRetriever()
                    try { r.setDataSource(path); r.getFrameAtTime(1_000_000) } finally { r.release() }
                } else sampled(path, size)
            }
            val ret = JSObject()
            if (bmp != null) {
                val out = ByteArrayOutputStream()
                bmp.compress(Bitmap.CompressFormat.JPEG, 82, out)
                ret.put("jpeg", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP))
            }
            invoke.resolve(ret)
        } catch (e: Exception) {
            invoke.reject(e.message ?: "No preview")
        }
    }

    /** Decode a picture with Android's codecs (HEIC, AVIF, DNG ...) and save it as PNG. */
    @Command
    fun decodeImage(invoke: Invoke) {
        try {
            val args = invoke.getArgs()
            val src = File(args.getString("path"))
            val bmp: Bitmap = if (Build.VERSION.SDK_INT >= 28) {
                ImageDecoder.decodeBitmap(ImageDecoder.createSource(src)) { decoder, _, _ -> decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE }
            } else {
                BitmapFactory.decodeFile(src.absolutePath) ?: throw Exception("Android cannot read this picture")
            }
            FileOutputStream(File(args.getString("out"))).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "Android cannot read this picture")
        }
    }

    // ------------------------------------------------------------ screenshots and screen recording

    private var captureMode = ""
    private var capturePath = ""
    private var captureAudio = false
    private var captureDelay = 0L

    @Command
    fun screenshot(invoke: Invoke) {
        val args = invoke.getArgs()
        captureMode = "shot"
        capturePath = args.getString("path")
        captureDelay = args.optLong("delay", 600)
        requestProjection(invoke)
    }

    @Command
    fun recordStart(invoke: Invoke) {
        if (CaptureService.recording) {
            invoke.reject("Already recording")
            return
        }
        val args = invoke.getArgs()
        captureMode = "record"
        capturePath = args.getString("path")
        captureAudio = args.optBoolean("audio", false)
        if (captureAudio && !granted(Manifest.permission.RECORD_AUDIO)) {
            activity.runOnUiThread { requestPermissionForAlias("microphone", invoke, "micPermissionResult") }
            return
        }
        requestProjection(invoke)
    }

    @PermissionCallback
    fun micPermissionResult(invoke: Invoke) {
        captureAudio = granted(Manifest.permission.RECORD_AUDIO)
        requestProjection(invoke)
    }

    private fun requestProjection(invoke: Invoke) {
        val mpm = activity.getSystemService(MediaProjectionManager::class.java)
        if (mpm == null) {
            invoke.reject("Screen capture is not available on this device")
            return
        }
        activity.runOnUiThread { startActivityForResult(invoke, mpm.createScreenCaptureIntent(), "projectionResult") }
    }

    @ActivityCallback
    fun projectionResult(invoke: Invoke, result: ActivityResult) {
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            invoke.reject("Screen capture was not allowed")
            return
        }
        CaptureService.resultCode = result.resultCode
        CaptureService.resultData = data
        val done: (String?) -> Unit = { error -> if (error == null) invoke.resolve() else invoke.reject(error) }
        val intent = Intent(activity, CaptureService::class.java).putExtra("path", capturePath)
        if (captureMode == "shot") {
            CaptureService.onShot = done
            intent.action = CaptureService.ACTION_SHOT
            intent.putExtra("delay", captureDelay)
        } else {
            CaptureService.onStarted = done
            intent.action = CaptureService.ACTION_RECORD
            intent.putExtra("audio", captureAudio)
        }
        ContextCompat.startForegroundService(activity, intent)
    }

    @Command
    fun recordStop(invoke: Invoke) {
        if (!CaptureService.recording) {
            invoke.reject("Not recording")
            return
        }
        CaptureService.onStopped = { error -> if (error == null) invoke.resolve() else invoke.reject(error) }
        activity.startService(Intent(activity, CaptureService::class.java).setAction(CaptureService.ACTION_STOP))
    }

    // ------------------------------------------------------------ app updates

    private var pendingApk: String? = null

    /**
     * Install a downloaded update APK with Android's package installer. The first time,
     * Android asks to allow BloodFlow to install apps ("Install unknown apps").
     */
    @Command
    fun installApk(invoke: Invoke) {
        val path = invoke.getArgs().getString("path")
        pendingApk = path
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName))
            activity.runOnUiThread { startActivityForResult(invoke, intent, "installPermissionResult") }
            return
        }
        commitApk(invoke, path)
    }

    @ActivityCallback
    fun installPermissionResult(invoke: Invoke, result: ActivityResult) {
        val path = pendingApk
        if (path == null) {
            invoke.reject("The update file is missing")
            return
        }
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            invoke.reject("Allow BloodFlow to install apps to update it from inside the app")
            return
        }
        Thread { commitApk(invoke, path) }.start()
    }

    private fun commitApk(invoke: Invoke, path: String) {
        try {
            val file = File(path)
            val installer = activity.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(activity.packageName)
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            val sessionId = installer.createSession(params)
            installer.openSession(sessionId).use { session ->
                session.openWrite("bloodflow.apk", 0, file.length()).use { out ->
                    FileInputStream(file).use { it.copyTo(out, 1 shl 16) }
                    session.fsync(out)
                }
                val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
                val callback = PendingIntent.getBroadcast(
                    activity, sessionId,
                    Intent(activity, UpdateInstallReceiver::class.java),
                    PendingIntent.FLAG_UPDATE_CURRENT or mutable
                )
                session.commit(callback.intentSender)
            }
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject(e.message ?: "The update could not be installed")
        }
    }
}
