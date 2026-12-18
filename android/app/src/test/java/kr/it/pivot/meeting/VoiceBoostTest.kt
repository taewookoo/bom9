package kr.it.pivot.meeting

import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.random.Random

class VoiceBoostTest {
    private val rate = 16_000
    private val frame = 320

    private var inputRms = 0.0

    /**
     * Feeds [seconds] of speech-like sound (a 220 Hz tone on for 250 ms, off for 250 ms) at
     * [amplitude] over noise; returns the output RMS of the last second and sets [inputRms].
     */
    private fun run(boost: VoiceBoost, amplitude: Double, noise: Double, seconds: Int): Double {
        var inSum = 0.0
        val random = Random(7)
        var t = 0
        var sum = 0.0
        var n = 0
        val frames = seconds * rate / frame
        for (f in 0 until frames) {
            val buf = ShortArray(frame) {
                val on = ((t + it) / (rate / 4)) % 2 == 0
                val v = (if (on) amplitude * sin(2 * PI * 220 * (t + it) / rate) else 0.0) + noise * (random.nextDouble() * 2 - 1)
                v.toInt().coerceIn(-32768, 32767).toShort()
            }
            t += frame
            val last = f >= frames - rate / frame
            if (last) for (s in buf) inSum += s.toDouble() * s
            boost.process(buf, frame)
            if (last) for (s in buf) { sum += s.toDouble() * s; n++ }
        }
        inputRms = sqrt(inSum / n)
        return sqrt(sum / n)
    }

    @Test fun quietVoiceIsLifted() {
        val boost = VoiceBoost()
        val out = run(boost, amplitude = 400.0, noise = 40.0, seconds = 8)
        println("quiet: in=$inputRms out=$out gain=${boost.gain}")
        assertTrue("quiet speech should come out at least 4x louder", out > inputRms * 4)
    }

    @Test fun normalVoiceIsLeftAlone() {
        val boost = VoiceBoost()
        val out = run(boost, amplitude = 4_200.0, noise = 40.0, seconds = 8)
        println("normal: in=$inputRms out=$out gain=${boost.gain}")
        assertTrue(boost.gain < 1.3)
    }

    @Test fun loudVoiceNeverClips() {
        val boost = VoiceBoost()
        val random = Random(1)
        var peak = 0
        repeat(500) {
            val buf = ShortArray(frame) { (random.nextInt(-32000, 32000)).toShort() }
            boost.process(buf, frame)
            buf.forEach { peak = maxOf(peak, kotlin.math.abs(it.toInt())) }
        }
        assertTrue(peak <= 32767)
        assertTrue(boost.gain <= 1.01)
    }

    @Test fun silenceHissIsNotBlownUp() {
        val boost = VoiceBoost()
        val out = run(boost, amplitude = 0.0, noise = 120.0, seconds = 8)
        println("hiss: in=$inputRms out=$out gain=${boost.gain}")
        assertTrue("background should stay under ~600 RMS", out < 650)
    }

    @Test fun softAfterLoudRecovers() {
        val boost = VoiceBoost()
        run(boost, amplitude = 12_000.0, noise = 40.0, seconds = 3)
        val out = run(boost, amplitude = 400.0, noise = 40.0, seconds = 10)
        println("recover: in=$inputRms out=$out gain=${boost.gain}")
        assertTrue(out > inputRms * 3)
    }
}
