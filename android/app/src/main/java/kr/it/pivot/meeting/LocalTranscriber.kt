package kr.it.pivot.meeting

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.speech.RecognitionListener
import android.speech.RecognitionSupport
import android.speech.RecognitionSupportCallback
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.io.File

/**
 * Turns a recorded piece (raw 16 kHz mono PCM) into text with the phone's own on-device speech
 * recognition, so nothing is paid for. It needs Android 13 (feeding a recording instead of the
 * microphone) and the phone's Korean offline speech pack. Pieces are done one at a time, on the
 * main thread as SpeechRecognizer requires.
 */
object LocalTranscriber {
    private const val LANGUAGE = "ko-KR"
    private val main = Handler(Looper.getMainLooper())
    private val queue = ArrayDeque<Job>()
    private var busy = false
    private var downloadAsked = false

    private class Job(val pcm: File, val done: (text: String?, error: String) -> Unit)

    fun available(context: Context): Boolean =
        Build.VERSION.SDK_INT >= 33 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    fun enqueue(context: Context, pcm: File, done: (text: String?, error: String) -> Unit) {
        queue.addLast(Job(pcm, done))
        if (!busy) next(context.applicationContext)
    }

    private fun intent(source: ParcelFileDescriptor?) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, LANGUAGE)
        putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        if (source != null && Build.VERSION.SDK_INT >= 33) {
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, source)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
            putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, SAMPLE_RATE)
            // One session for the whole piece, reporting each stretch of speech as it is recognised.
            putExtra(RecognizerIntent.EXTRA_SEGMENTED_SESSION, RecognizerIntent.EXTRA_AUDIO_SOURCE)
        }
    }

    /** Asks the phone to fetch its Korean offline speech pack if it is missing. */
    fun prepare(context: Context) {
        if (!available(context) || downloadAsked || Build.VERSION.SDK_INT < 33) return
        downloadAsked = true
        val app = context.applicationContext
        main.post {
            val recognizer = try {
                SpeechRecognizer.createOnDeviceSpeechRecognizer(app)
            } catch (_: Exception) {
                return@post
            }
            recognizer.checkRecognitionSupport(intent(null), app.mainExecutor, object : RecognitionSupportCallback {
                override fun onSupportResult(support: RecognitionSupport) {
                    val installed = support.installedOnDeviceLanguages.any { it.startsWith("ko") }
                    val offered = (support.supportedOnDeviceLanguages + support.pendingOnDeviceLanguages).any { it.startsWith("ko") }
                    if (!installed && offered) {
                        try {
                            recognizer.triggerModelDownload(intent(null))
                        } catch (_: Exception) {
                        }
                    }
                    recognizer.destroy()
                }

                override fun onError(error: Int) {
                    recognizer.destroy()
                }
            })
        }
    }

    private fun next(context: Context) {
        val job = queue.removeFirstOrNull()
        if (job == null) {
            busy = false
            return
        }
        busy = true
        run(context, job)
    }

    private fun run(context: Context, job: Job) {
        val source = try {
            ParcelFileDescriptor.open(job.pcm, ParcelFileDescriptor.MODE_READ_ONLY)
        } catch (_: Exception) {
            job.done(null, "녹음 조각을 읽지 못했어요.")
            next(context)
            return
        }
        val recognizer = try {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } catch (_: Exception) {
            source.close()
            job.done(null, "이 휴대폰은 기기 내 음성 인식을 쓸 수 없어요.")
            next(context)
            return
        }
        val parts = mutableListOf<String>()
        var finished = false
        lateinit var timeout: Runnable

        fun finish(text: String?, error: String) {
            if (finished) return
            finished = true
            main.removeCallbacks(timeout)
            try {
                recognizer.destroy()
            } catch (_: Exception) {
            }
            try {
                source.close()
            } catch (_: Exception) {
            }
            job.done(text, error)
            next(context)
        }

        fun take(results: Bundle?) {
            results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }?.let { parts.add(it) }
        }

        // Recognition runs at about the speed of speech; a piece that takes far longer is stuck.
        val seconds = job.pcm.length() / (SAMPLE_RATE * 2)
        timeout = Runnable { finish(if (parts.isEmpty()) null else parts.joinToString(" "), "기기 음성 인식이 끝나지 않았어요.") }
        main.postDelayed(timeout, (seconds * 3 + 60) * 1000)

        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onSegmentResults(segmentResults: Bundle) = take(segmentResults)
            override fun onEndOfSegmentedSession() = finish(parts.joinToString(" "), "")
            override fun onResults(results: Bundle?) {
                take(results)
                finish(parts.joinToString(" "), "")
            }

            override fun onError(error: Int) {
                when {
                    // Silence or nothing recognisable is an empty piece, not a failure.
                    error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> finish(parts.joinToString(" "), "")
                    parts.isNotEmpty() -> finish(parts.joinToString(" "), "")
                    else -> {
                        if (error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE || error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED) {
                            downloadAsked = false
                            prepare(context)
                        }
                        finish(null, describe(error))
                    }
                }
            }

            override fun onReadyForSpeech(params: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onPartialResults(partialResults: Bundle?) {}
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        try {
            recognizer.startListening(intent(source))
        } catch (_: Exception) {
            finish(null, "기기 음성 인식을 시작하지 못했어요.")
        }
    }

    private fun describe(error: Int) = when (error) {
        SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE, SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ->
            "휴대폰에 한국어 오프라인 음성 인식 팩이 없어요. 설정에서 내려받은 뒤 다시 녹음해 주세요."
        SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "마이크 권한이 없어 음성 인식을 하지 못했어요."
        SpeechRecognizer.ERROR_RECOGNIZER_BUSY, SpeechRecognizer.ERROR_TOO_MANY_REQUESTS -> "기기 음성 인식이 다른 작업 중이었어요."
        else -> "기기 음성 인식 오류 ($error)"
    }
}
