package kr.it.pivot.meeting

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaRecorder
import java.io.File
import java.nio.ByteOrder

const val SAMPLE_RATE = 16_000

/**
 * Encodes 16 kHz mono PCM to an AAC .m4a file (for the server, if ever needed) and keeps the raw
 * PCM beside it for the phone's own speech recognition.
 */
class ChunkWriter(file: File, pcmFile: File) {
    private val pcm = java.io.BufferedOutputStream(java.io.FileOutputStream(pcmFile), 64 * 1024)
    private val bytes = ByteArray(SAMPLE_RATE / 50 * 2)
    private val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
    private val muxer = MediaMuxer(file.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
    private val info = MediaCodec.BufferInfo()
    private var track = -1
    private var muxing = false
    private var written = 0L
    private var hasAudio = false

    init {
        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, 1).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, 32_000)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16_384)
        }
        codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start()
    }

    fun write(samples: ShortArray, count: Int) {
        val raw = if (count * 2 <= bytes.size) bytes else ByteArray(count * 2)
        for (i in 0 until count) {
            val v = samples[i].toInt()
            raw[i * 2] = (v and 0xff).toByte()
            raw[i * 2 + 1] = (v shr 8 and 0xff).toByte()
        }
        pcm.write(raw, 0, count * 2)
        var offset = 0
        while (offset < count) {
            val index = codec.dequeueInputBuffer(10_000)
            if (index < 0) {
                drain(false)
                continue
            }
            val buffer = codec.getInputBuffer(index) ?: continue
            buffer.clear()
            val n = minOf(count - offset, buffer.remaining() / 2)
            buffer.order(ByteOrder.LITTLE_ENDIAN).asShortBuffer().put(samples, offset, n)
            codec.queueInputBuffer(index, 0, n * 2, written * 1_000_000L / SAMPLE_RATE, 0)
            written += n
            offset += n
            drain(false)
        }
    }

    /** True when the file holds playable audio. */
    fun finish(): Boolean {
        try {
            pcm.close()
        } catch (_: Exception) {
        }
        try {
            val index = codec.dequeueInputBuffer(50_000)
            if (index >= 0) codec.queueInputBuffer(index, 0, 0, written * 1_000_000L / SAMPLE_RATE, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            drain(true)
        } catch (_: Exception) {
        }
        try {
            codec.stop()
        } catch (_: Exception) {
        }
        codec.release()
        try {
            if (muxing) muxer.stop()
        } catch (_: Exception) {
            hasAudio = false
        }
        muxer.release()
        return muxing && hasAudio
    }

    private fun drain(end: Boolean) {
        var idle = 0
        while (true) {
            val index = codec.dequeueOutputBuffer(info, if (end) 10_000 else 0)
            when {
                index == MediaCodec.INFO_TRY_AGAIN_LATER -> if (!end || ++idle > 50) return
                index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    track = muxer.addTrack(codec.outputFormat)
                    muxer.start()
                    muxing = true
                }
                index >= 0 -> {
                    val out = codec.getOutputBuffer(index)
                    if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) info.size = 0
                    if (out != null && info.size > 0 && muxing) {
                        out.position(info.offset)
                        out.limit(info.offset + info.size)
                        muxer.writeSampleData(track, out, info)
                        hasAudio = true
                    }
                    codec.releaseOutputBuffer(index, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return
                }
            }
        }
    }
}

/**
 * Reads the microphone on its own thread, lifts quiet speech with [VoiceBoost], and feeds the
 * current [ChunkWriter]. With no writer set (paused) the sound is read and dropped.
 */
class VoiceCapture {
    private val lock = Object()
    private var record: AudioRecord? = null
    private var thread: Thread? = null
    @Volatile private var running = false
    private var writer: ChunkWriter? = null

    @SuppressLint("MissingPermission")
    fun start(): Boolean {
        val minimum = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (minimum <= 0) return false
        // Tuned for speech and left unprocessed by most phones, so VoiceBoost sets the level.
        val mic = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minimum, SAMPLE_RATE))
        } catch (_: Exception) {
            return false
        }
        if (mic.state != AudioRecord.STATE_INITIALIZED) {
            mic.release()
            return false
        }
        try {
            mic.startRecording()
        } catch (_: Exception) {
            mic.release()
            return false
        }
        if (mic.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
            mic.release()
            return false
        }
        record = mic
        running = true
        val boost = VoiceBoost()
        thread = Thread {
            val frame = ShortArray(SAMPLE_RATE / 50)
            while (running) {
                val n = mic.read(frame, 0, frame.size)
                if (n <= 0) continue
                boost.process(frame, n)
                synchronized(lock) {
                    try {
                        writer?.write(frame, n)
                    } catch (_: Exception) {
                        // A broken encoder loses this piece only; the next piece gets a new one.
                    }
                }
            }
        }.apply {
            name = "pivot-capture"
            priority = Thread.MAX_PRIORITY
            start()
        }
        return true
    }

    /** Starts writing into [file]; false if the encoder could not be set up. */
    fun begin(file: File, pcm: File): Boolean {
        val next = try {
            ChunkWriter(file, pcm)
        } catch (_: Exception) {
            return false
        }
        synchronized(lock) { writer = next }
        return true
    }

    /** Closes the current piece; true when it holds audio. */
    fun end(): Boolean {
        val done = synchronized(lock) {
            val current = writer
            writer = null
            current
        } ?: return false
        return done.finish()
    }

    fun stop() {
        end()
        running = false
        thread?.join(1_000)
        thread = null
        record?.let {
            try {
                it.stop()
            } catch (_: Exception) {
            }
            it.release()
        }
        record = null
    }
}
