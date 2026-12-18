package kr.it.pivot.meeting

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.KeyEvent

/**
 * Keeps recording alive with the screen off and listens for the volume-down key.
 *
 * Android hands volume keys pressed with the screen off only to whatever is playing media, so the
 * service plays near-silence while it runs. Each volume-down press shows up as a music-volume
 * drop, which is put straight back. Presses are counted until a short pause, then:
 * idle, 2 presses starts; recording, 1 press pauses or resumes and 3 presses stops.
 * A Bluetooth headset's play/pause button starts and stops through the media session.
 */
class RecordService : Service() {
    companion object {
        private const val CHANNEL = "recording"
        private const val NOTE_ID = 7
        private const val ACTION_TOGGLE = "kr.it.pivot.meeting.TOGGLE"
        private const val ACTION_STANDBY_OFF = "kr.it.pivot.meeting.STANDBY_OFF"
        // A run of presses ends when no press follows within this long.
        private const val PRESS_GAP_MS = 700L
        private const val POLL_MS = 150L

        private var instance: RecordService? = null

        private fun prefs(context: Context) = context.getSharedPreferences("pivot", Context.MODE_PRIVATE)
        fun standby(context: Context) = prefs(context).getBoolean("standby", true)
        fun setStandby(context: Context, on: Boolean) {
            prefs(context).edit().putBoolean("standby", on).apply()
            refresh(context)
        }
        /** Volume-down pressed while the app is on screen (the activity sees the key itself). */
        fun volumeDown(): Boolean {
            val service = instance ?: return false
            service.press("화면")
            return true
        }

        fun prompt(context: Context) = prefs(context).getString("prompt", "") ?: ""
        fun setPrompt(context: Context, value: String) = prefs(context).edit().putString("prompt", value.take(600)).apply()

        /** Starts, updates or stops the service to match what is going on. */
        fun refresh(context: Context) {
            val wanted = RecorderEngine.recording || standby(context) || RecorderEngine.busy()
            val running = instance
            if (wanted) {
                if (running != null) running.update()
                else try {
                    context.startForegroundService(Intent(context, RecordService::class.java))
                } catch (_: Exception) {
                    // Not allowed from the background; the next visit to the app starts it.
                }
            } else {
                running?.stopSelf()
            }
        }
    }

    private lateinit var audio: AudioManager
    private var silence: AudioTrack? = null
    private var silenceThread: Thread? = null
    @Volatile private var playing = false
    private var session: MediaSession? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var base = -1
    private var restoreTo = -1
    private var presses = 0
    private var lastSeen = "아직 없음"
    private val main = android.os.Handler(android.os.Looper.getMainLooper())
    private val settle = Runnable { act() }

    // The broadcast and a short poll both look at the music volume; whichever sees a change first
    // puts it back, so the other finds nothing and a press is never counted twice.
    private val volumeReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.getIntExtra("android.media.EXTRA_VOLUME_STREAM_TYPE", -1) == AudioManager.STREAM_MUSIC) checkVolume("알림")
        }
    }
    private val poll = object : Runnable {
        override fun run() {
            checkVolume("확인")
            main.postDelayed(this, POLL_MS)
        }
    }

    private fun checkVolume(source: String) {
        val value = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
        if (value == base) return
        // Someone else is playing music, or the volume went up: the keys are the user's to change it.
        if (value > base || othersPlaying()) {
            base = value.coerceAtLeast(1)
            if (value != base) audio.setStreamVolume(AudioManager.STREAM_MUSIC, base, 0)
            return
        }
        audio.setStreamVolume(AudioManager.STREAM_MUSIC, base, 0)
        press(source)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        RecorderEngine.init(this)
        audio = getSystemService(AudioManager::class.java)
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "녹음", NotificationManager.IMPORTANCE_LOW).apply {
            description = "녹음 중이거나 볼륨키를 기다리는 동안 보여요."
            setShowBadge(false)
        })
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTE_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE or ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(NOTE_ID, notification())
            }
        } catch (_: Exception) {
            stopSelf()
            return
        }
        instance = this
        startKeys()
        update()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_TOGGLE -> toggle()
            ACTION_STANDBY_OFF -> setStandby(this, false)
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        stopKeys()
        wakeLock?.takeIf { it.isHeld }?.release()
        super.onDestroy()
    }

    fun update() {
        // The CPU must not sleep between pieces while recording.
        if (RecorderEngine.recording) {
            if (wakeLock?.isHeld != true) {
                wakeLock = getSystemService(PowerManager::class.java)
                    .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pivot:recording")
                    .apply { acquire(6 * 60 * 60 * 1000L) }
            }
        } else {
            wakeLock?.takeIf { it.isHeld }?.release()
            wakeLock = null
        }
        getSystemService(NotificationManager::class.java).notify(NOTE_ID, notification())
    }

    private fun toggle() {
        val started = RecorderEngine.toggle(prompt(this))
        vibrate(if (started) longArrayOf(0, 400) else longArrayOf(0, 80, 100, 80, 100, 80))
    }

    fun press(source: String) {
        presses += 1
        lastSeen = "${java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.KOREA).format(java.util.Date())} · $source · ${presses}번"
        main.removeCallbacks(settle)
        main.postDelayed(settle, PRESS_GAP_MS)
        update()
    }

    private fun act() {
        val count = presses
        presses = 0
        if (!RecorderEngine.recording) {
            if (count >= 2) {
                if (RecorderEngine.start(prompt(this)) == "ok") vibrate(longArrayOf(0, 400))
                else vibrate(longArrayOf(0, 60, 80, 60, 80, 60, 80, 60))
            }
        } else if (count >= 3) {
            RecorderEngine.stop()
            vibrate(longArrayOf(0, 80, 100, 80, 100, 80))
        } else if (count == 1) {
            if (RecorderEngine.isPaused) {
                RecorderEngine.resume()
                vibrate(longArrayOf(0, 80, 100, 80))
            } else {
                RecorderEngine.pause()
                vibrate(longArrayOf(0, 120))
            }
        }
        update()
    }

    private fun othersPlaying() = audio.activePlaybackConfigurations.size > 1

    private fun startKeys() {
        val max = audio.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
        val current = audio.getStreamVolume(AudioManager.STREAM_MUSIC)
        // At either end a press changes nothing and would go unseen, so the volume moves one step in.
        base = current.coerceIn(1, (max - 1).coerceAtLeast(1))
        if (base != current) {
            restoreTo = current
            audio.setStreamVolume(AudioManager.STREAM_MUSIC, base, 0)
        }
        val filter = IntentFilter("android.media.VOLUME_CHANGED_ACTION")
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(volumeReceiver, filter, RECEIVER_EXPORTED)
        else registerReceiver(volumeReceiver, filter)
        startSilence()
        main.postDelayed(poll, POLL_MS)
        session = MediaSession(this, "Pivot").apply {
            setCallback(object : MediaSession.Callback() {
                override fun onMediaButtonEvent(mediaButtonIntent: Intent): Boolean {
                    val event = if (Build.VERSION.SDK_INT >= 33) {
                        mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
                    } else {
                        @Suppress("DEPRECATION") mediaButtonIntent.getParcelableExtra(Intent.EXTRA_KEY_EVENT)
                    }
                    val buttons = setOf(KeyEvent.KEYCODE_HEADSETHOOK, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PAUSE)
                    if (event != null && event.keyCode in buttons) {
                        if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) toggle()
                        return true
                    }
                    return super.onMediaButtonEvent(mediaButtonIntent)
                }
            })
            setPlaybackState(PlaybackState.Builder()
                .setActions(PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE)
                .setState(PlaybackState.STATE_PLAYING, 0, 1f)
                .build())
            isActive = true
        }
    }

    private fun stopKeys() {
        main.removeCallbacks(poll)
        main.removeCallbacks(settle)
        try {
            unregisterReceiver(volumeReceiver)
        } catch (_: Exception) {
        }
        session?.release()
        session = null
        playing = false
        silenceThread?.join(500)
        silenceThread = null
        silence?.release()
        silence = null
        if (restoreTo >= 0) audio.setStreamVolume(AudioManager.STREAM_MUSIC, restoreTo, 0)
        restoreTo = -1
    }

    private fun startSilence() {
        val rate = 8_000
        val size = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val track = AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                .build())
            .setAudioFormat(AudioFormat.Builder()
                .setSampleRate(rate)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                .build())
            .setBufferSizeInBytes(size * 2)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        silence = track
        playing = true
        track.play()
        silenceThread = Thread {
            // One step of noise, far below hearing: some phones treat pure zeros as nothing playing.
            val hush = ShortArray(size / 2) { if (it % 2 == 0) 1 else -1 }
            while (playing) {
                if (track.write(hush, 0, hush.size) < 0) break
            }
            try {
                track.stop()
            } catch (_: Exception) {
            }
        }.apply {
            name = "pivot-silence"
            start()
        }
    }

    private fun vibrate(pattern: LongArray) {
        val vibrator = if (Build.VERSION.SDK_INT >= 31) getSystemService(VibratorManager::class.java).defaultVibrator
        else @Suppress("DEPRECATION") getSystemService(Vibrator::class.java)
        vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1))
    }

    private fun action(action: String, code: Int) = PendingIntent.getService(
        this, code, Intent(this, RecordService::class.java).setAction(action),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val builder = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_pivot)
            .setContentIntent(open)
            .setOngoing(true)
            .setCategory(Notification.CATEGORY_SERVICE)
        if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        when {
            RecorderEngine.recording -> {
                builder.setContentTitle(if (RecorderEngine.isPaused) "녹음 일시정지" else "녹음 중")
                    .setContentText("볼륨 ↓ 1번 일시정지·재개, 3번 종료")
                    .setStyle(Notification.BigTextStyle().bigText("볼륨 ↓ 1번 일시정지·재개, 3번 종료\n마지막 버튼 감지: $lastSeen"))
                    .addAction(Notification.Action.Builder(null, "녹음 종료", action(ACTION_TOGGLE, 1)).build())
                if (!RecorderEngine.isPaused) {
                    builder.setUsesChronometer(true).setShowWhen(true)
                        .setWhen(System.currentTimeMillis() - RecorderEngine.elapsedSeconds() * 1000L)
                }
            }
            RecorderEngine.busy() && !standby(this) -> builder.setContentTitle("녹음을 글자로 바꾸는 중")
                .setContentText("끝나면 앱에서 회의록을 정리해요.")
            else -> builder.setContentTitle("볼륨키 녹음 대기 중")
                .setContentText("볼륨 ↓ 2번 누르면 녹음을 시작해요.")
                .setStyle(Notification.BigTextStyle().bigText("볼륨 ↓ 2번 누르면 녹음을 시작해요.\n마지막 버튼 감지: $lastSeen\n소리 재생 상태: ${if (audio.isMusicActive) "켜짐" else "꺼짐"}"))
                .addAction(Notification.Action.Builder(null, "녹음 시작", action(ACTION_TOGGLE, 1)).build())
                .addAction(Notification.Action.Builder(null, "대기 끄기", action(ACTION_STANDBY_OFF, 2)).build())
        }
        return builder.build()
    }
}
