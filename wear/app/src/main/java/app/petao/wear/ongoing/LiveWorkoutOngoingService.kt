package app.petao.wear.ongoing

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status
import app.petao.wear.MainActivity
import app.petao.wear.R
import app.petao.wear.data.LocalWorkoutStore
import app.petao.wear.model.WorkoutDomainLogic
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class LiveWorkoutOngoingService : Service() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var restTimerJob: Job? = null
    private var lastAlertedKey: String = ""
    private var restWakeLock: PowerManager.WakeLock? = null

    private fun releaseWakeLock() {
        try {
            if (restWakeLock?.isHeld == true) restWakeLock?.release()
        } catch (_: Exception) {
            // Ignorar
        } finally {
            restWakeLock = null
        }
    }

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                restTimerJob?.cancel()
                releaseWakeLock()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_UPDATE, null -> {
                var title = intent?.getStringExtra(EXTRA_TITLE) ?: getString(R.string.common_active_workout)
                var subtitle = intent?.getStringExtra(EXTRA_SUBTITLE) ?: getString(R.string.app_name)
                var anchorCompletedAt = intent?.getLongExtra(EXTRA_ANCHOR_SEC, 0L) ?: 0L
                var restAlertSec = intent?.getIntExtra(EXTRA_REST_ALERT_SEC, 120) ?: 120

                if (intent == null) {
                    val savedState = LocalWorkoutStore(applicationContext).load()
                    val savedDraft = savedState.localDraft
                    if (savedDraft == null) {
                        releaseWakeLock()
                        stopForeground(STOP_FOREGROUND_REMOVE)
                        stopSelf()
                        return START_NOT_STICKY
                    }
                    val workoutName = savedDraft.name.ifBlank {
                        if (savedDraft.sessionKind == "indoor_climbing") getString(R.string.common_climbing) else getString(R.string.common_workout)
                    }
                    val startedAtEpochSec = savedDraft.startedAt
                    val reconstructedSubtitle = if (savedDraft.sessionKind == "indoor_climbing") {
                        val done = savedDraft.climbingRoutes.count { it.isCompleted }
                        getString(R.string.common_routes_progress_fmt, done, savedDraft.climbingRoutes.size)
                    } else {
                        val done = savedDraft.blocks.sumOf { b -> b.sets.count { it.isCompleted } }
                        val total = savedDraft.blocks.sumOf { it.sets.size }
                        getString(R.string.common_sets_progress_fmt, done, total)
                    }
                    title = workoutName
                    subtitle = if (startedAtEpochSec > 0L) reconstructedSubtitle else getString(R.string.app_name)
                    restAlertSec = savedDraft.restAlertSec ?: savedState.restAlertSec
                    anchorCompletedAt = WorkoutDomainLogic.findAnchorCompletedAt(savedDraft) ?: 0L
                }

                val notification = buildOngoingNotification(title, subtitle)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }

                scheduleRestAlert(anchorCompletedAt, restAlertSec)
            }
        }
        return START_STICKY
    }

    private fun scheduleRestAlert(anchorCompletedAt: Long, restAlertSec: Int) {
        restTimerJob?.cancel()
        releaseWakeLock()
        if (anchorCompletedAt <= 0L || restAlertSec <= 0) return
        val alertKey = "$anchorCompletedAt:$restAlertSec"
        if (alertKey == lastAlertedKey) return

        val targetSec = anchorCompletedAt + restAlertSec
        val nowSec = System.currentTimeMillis() / 1000L
        val waitMs = (targetSec - nowSec) * 1000L
        if (waitMs <= 0L) return

        val boundedWakeMs = (waitMs + 2_000L).coerceAtMost(302_000L)
        runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            restWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "petao:rest_timer").apply {
                setReferenceCounted(false)
                acquire(boundedWakeMs)
            }
        }

        restTimerJob = scope.launch {
            try {
                delay(waitMs)
                lastAlertedKey = alertKey
                vibrateRestDone()
            } finally {
                releaseWakeLock()
            }
        }
    }

    private fun vibrateRestDone() {
        try {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager
                vm.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
            }
            vibrator.vibrate(
                VibrationEffect.createWaveform(longArrayOf(0, 140, 100, 180), -1)
            )
        } catch (_: Exception) {
            // Ignorar si el dispositivo no permite vibración en este estado
        }
    }

    private fun ensureChannel() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val existing = manager.getNotificationChannel(CHANNEL_ID)
        if (existing == null) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.ongoing_channel_name),
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = getString(R.string.ongoing_channel_desc)
                setShowBadge(false)
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun buildOngoingNotification(title: String, subtitle: String) = run {
        val launchIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(subtitle)
            .setSmallIcon(R.drawable.ic_petao_ongoing)
            .setCategory(NotificationCompat.CATEGORY_WORKOUT)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setSilent(true)

        val status = Status.Builder()
            .addTemplate("#title# · #sub#")
            .addPart("title", Status.TextPart(title.take(18)))
            .addPart("sub", Status.TextPart(subtitle.take(14)))
            .build()

        val ongoingActivity = OngoingActivity.Builder(applicationContext, NOTIFICATION_ID, builder)
            .setStaticIcon(R.drawable.ic_petao_ongoing)
            .setTouchIntent(pendingIntent)
            .setStatus(status)
            .build()

        ongoingActivity.apply(applicationContext)
        builder.build()
    }

    override fun onDestroy() {
        restTimerJob?.cancel()
        releaseWakeLock()
        scope.cancel()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL_ID = "petao_live_workout"
        private const val NOTIFICATION_ID = 4010
        private const val ACTION_UPDATE = "app.petao.wear.ACTION_UPDATE"
        private const val ACTION_STOP = "app.petao.wear.ACTION_STOP"
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_SUBTITLE = "subtitle"
        private const val EXTRA_ANCHOR_SEC = "anchor_sec"
        private const val EXTRA_REST_ALERT_SEC = "rest_alert_sec"

        fun startOrUpdate(
            context: Context,
            title: String,
            subtitle: String,
            anchorCompletedAt: Long?,
            restAlertSec: Int
        ) {
            try {
                val intent = Intent(context, LiveWorkoutOngoingService::class.java).apply {
                    action = ACTION_UPDATE
                    putExtra(EXTRA_TITLE, title)
                    putExtra(EXTRA_SUBTITLE, subtitle)
                    putExtra(EXTRA_ANCHOR_SEC, anchorCompletedAt ?: 0L)
                    putExtra(EXTRA_REST_ALERT_SEC, restAlertSec)
                }
                context.startForegroundService(intent)
            } catch (_: Exception) {
                // Evitar crashes si Android restringe arranque en segundo plano
            }
        }

        fun stop(context: Context) {
            try {
                context.stopService(Intent(context, LiveWorkoutOngoingService::class.java))
            } catch (_: Exception) {
                // Ignorar
            }
        }
    }
}
