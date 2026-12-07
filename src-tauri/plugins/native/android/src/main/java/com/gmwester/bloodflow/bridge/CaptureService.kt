// The BloodFlow Program — screenshots and screen recording on Android (MediaProjection).
// Android requires screen capture to run inside a foreground service of type
// "mediaProjection", started right after the user agreed in the system dialog.
package com.gmwester.bloodflow.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.MediaRecorder
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.view.WindowManager
import java.io.File
import java.io.FileOutputStream

class CaptureService : Service() {

    companion object {
        const val ACTION_SHOT = "com.gmwester.bloodflow.capture.SHOT"
        const val ACTION_RECORD = "com.gmwester.bloodflow.capture.RECORD"
        const val ACTION_STOP = "com.gmwester.bloodflow.capture.STOP"
        private const val CHANNEL = "bloodflow-capture"
        private const val NOTIFICATION_ID = 4242

        @Volatile var resultCode = 0
        @Volatile var resultData: Intent? = null
        @Volatile var recording = false
        var onShot: ((String?) -> Unit)? = null
        var onStarted: ((String?) -> Unit)? = null
        var onStopped: ((String?) -> Unit)? = null
    }

    private val handler = Handler(Looper.getMainLooper())
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var recorder: MediaRecorder? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_SHOT -> {
                goForeground(false)
                shot(intent.getStringExtra("path") ?: "", intent.getLongExtra("delay", 600))
            }
            ACTION_RECORD -> {
                val audio = intent.getBooleanExtra("audio", false)
                goForeground(audio)
                record(intent.getStringExtra("path") ?: "", audio)
            }
            ACTION_STOP -> stopRecording(null)
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun goForeground(audio: Boolean) {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26) {
            nm?.createNotificationChannel(NotificationChannel(CHANNEL, "Screen capture", NotificationManager.IMPORTANCE_LOW))
        }
        @Suppress("DEPRECATION")
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        val notification = builder
            .setContentTitle("BloodFlow")
            .setContentText("Capturing the screen")
            .setSmallIcon(android.R.drawable.presence_video_online)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) {
            var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
            if (audio && Build.VERSION.SDK_INT >= 30) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            startForeground(NOTIFICATION_ID, notification, type)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun startProjection(): MediaProjection {
        val mpm = getSystemService(MediaProjectionManager::class.java) ?: throw Exception("Screen capture is not available")
        val data = resultData ?: throw Exception("Screen capture was not allowed")
        val p = mpm.getMediaProjection(resultCode, data) ?: throw Exception("Screen capture was not allowed")
        // The permission is used once; ask again next time (required since Android 14).
        resultData = null
        p.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() {
                if (recording) stopRecording(null) else cleanup()
            }
        }, handler)
        projection = p
        return p
    }

    private fun screenSize(): Triple<Int, Int, Int> {
        val wm = getSystemService(WindowManager::class.java)
        val dpi = resources.displayMetrics.densityDpi
        return if (Build.VERSION.SDK_INT >= 30 && wm != null) {
            val b = wm.maximumWindowMetrics.bounds
            Triple(b.width(), b.height(), dpi)
        } else {
            val m = resources.displayMetrics
            Triple(m.widthPixels, m.heightPixels, dpi)
        }
    }

    private fun shot(path: String, delay: Long) {
        val done = onShot
        onShot = null
        try {
            val p = startProjection()
            val (w, h, dpi) = screenSize()
            val r = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
            reader = r
            display = p.createVirtualDisplay("BloodFlowScreenshot", w, h, dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, handler)
            // The first frames can be empty; take the latest one after a short wait.
            handler.postDelayed({
                var error: String? = null
                try {
                    val image = r.acquireLatestImage() ?: throw Exception("No picture was captured")
                    try {
                        val plane = image.planes[0]
                        val pixelStride = plane.pixelStride
                        val rowPadding = plane.rowStride - pixelStride * w
                        val full = Bitmap.createBitmap(w + rowPadding / pixelStride, h, Bitmap.Config.ARGB_8888)
                        full.copyPixelsFromBuffer(plane.buffer)
                        val bmp = if (rowPadding == 0) full else Bitmap.createBitmap(full, 0, 0, w, h)
                        File(path).parentFile?.mkdirs()
                        FileOutputStream(path).use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) }
                    } finally {
                        image.close()
                    }
                } catch (e: Exception) {
                    error = e.message ?: "The screenshot failed"
                }
                cleanup()
                done?.invoke(error)
            }, delay.coerceIn(300, 10_000))
        } catch (e: Exception) {
            cleanup()
            done?.invoke(e.message ?: "The screenshot failed")
        }
    }

    private fun record(path: String, audio: Boolean) {
        val done = onStarted
        onStarted = null
        try {
            val p = startProjection()
            var (w, h, dpi) = screenSize()
            // Keep within what phone video encoders accept (long side <= 1920, even sizes).
            val scale = minOf(1.0, 1920.0 / maxOf(w, h))
            w = ((w * scale).toInt() / 2) * 2
            h = ((h * scale).toInt() / 2) * 2
            File(path).parentFile?.mkdirs()
            @Suppress("DEPRECATION")
            val rec = if (Build.VERSION.SDK_INT >= 31) MediaRecorder(this) else MediaRecorder()
            if (audio) rec.setAudioSource(MediaRecorder.AudioSource.MIC)
            rec.setVideoSource(MediaRecorder.VideoSource.SURFACE)
            rec.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            rec.setOutputFile(path)
            rec.setVideoEncoder(MediaRecorder.VideoEncoder.H264)
            if (audio) {
                rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                rec.setAudioEncodingBitRate(128_000)
                rec.setAudioSamplingRate(44_100)
            }
            rec.setVideoSize(w, h)
            rec.setVideoFrameRate(30)
            rec.setVideoEncodingBitRate(8_000_000)
            rec.prepare()
            display = p.createVirtualDisplay("BloodFlowRecording", w, h, dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, rec.surface, null, handler)
            rec.start()
            recorder = rec
            recording = true
            done?.invoke(null)
        } catch (e: Exception) {
            cleanup()
            done?.invoke(e.message ?: "Recording could not start")
        }
    }

    private fun stopRecording(error: String?) {
        val done = onStopped
        onStopped = null
        var err = error
        try {
            recorder?.stop()
        } catch (e: Exception) {
            err = err ?: "The recording was too short"
        }
        cleanup()
        done?.invoke(err)
    }

    private fun cleanup() {
        recording = false
        try { recorder?.release() } catch (e: Exception) { }
        recorder = null
        try { display?.release() } catch (e: Exception) { }
        display = null
        try { reader?.close() } catch (e: Exception) { }
        reader = null
        val p = projection
        projection = null
        try { p?.stop() } catch (e: Exception) { }
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
    }

    override fun onDestroy() {
        if (recording) stopRecording("The recording was interrupted")
        super.onDestroy()
    }
}
