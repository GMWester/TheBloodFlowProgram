// The BloodFlow Program — native bridge. Picker shown when a widget is placed.
package com.gmwester.bloodflow.bridge

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class WidgetConfigActivity : Activity() {
    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        appWidgetId = intent?.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
            ?: AppWidgetManager.INVALID_APPWIDGET_ID
        // Cancelling keeps the launcher from adding an empty widget.
        setResult(RESULT_CANCELED, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId))
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }
        // Placed from inside BloodFlow: the module widget is already chosen.
        WidgetStore.takePendingPin(this)?.let { choose(it); return }

        val dp = { v: Int -> TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt() }
        val list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(12), dp(20), dp(16))
        }
        val catalog = WidgetStore.catalog(this)
        if (catalog.length() == 0) {
            list.addView(TextView(this).apply {
                text = getString(R.string.bloodflow_widget_empty)
                setPadding(0, dp(8), 0, dp(16))
            })
            list.addView(Button(this).apply {
                text = getString(R.string.bloodflow_widget_open_app)
                setOnClickListener {
                    packageManager.getLaunchIntentForPackage(packageName)?.let { startActivity(it) }
                    finish()
                }
            })
        }
        for (i in 0 until catalog.length()) {
            val e = catalog.optJSONObject(i) ?: continue
            val key = WidgetStore.key(e.optString("module"), e.optString("widget"))
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(10), 0, dp(10))
                isClickable = true
                isFocusable = true
                setBackgroundResource(android.R.drawable.list_selector_background)
                setOnClickListener { choose(key) }
            }
            row.addView(ImageView(this).apply {
                e.optString("iconPath", "").takeIf { it.isNotEmpty() }?.let { p -> BitmapFactory.decodeFile(p)?.let { setImageBitmap(it) } }
                layoutParams = LinearLayout.LayoutParams(dp(36), dp(36))
            })
            row.addView(TextView(this).apply {
                text = "${e.optString("moduleName")}: ${e.optString("name")}\n${e.optString("description")}".trim()
                setPadding(dp(14), 0, 0, 0)
                textSize = 15f
            })
            list.addView(row)
        }
        setContentView(ScrollView(this).apply { addView(list) })
    }

    private fun choose(key: String) {
        WidgetStore.assign(this, appWidgetId, key)
        BloodFlowWidgetProvider.render(this, AppWidgetManager.getInstance(this), appWidgetId)
        setResult(RESULT_OK, Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId))
        finish()
    }
}
