package kr.it.pivot.meeting

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * Lifts quiet speech toward a steady level before it is encoded, so a soft voice or someone far
 * from the phone still reaches the transcriber at a usable volume.
 *
 * It follows two levels per 20 ms frame: the background noise (falls quickly, rises slowly) and the
 * speech (frames clearly above the noise). Gain aims the speech at [target] but is capped so the
 * background is never pushed above [noiseCeiling]; it drops fast when sound gets louder and rises
 * slowly, so loud bursts do not pump. A soft limiter rounds off anything that would clip.
 * Pure Kotlin so it can be unit-tested on the JVM.
 */
class VoiceBoost(
    private val target: Double = 3_000.0,
    private val maxGain: Double = 10.0,
    private val noiseCeiling: Double = 600.0,
) {
    private var noise = 50.0
    private var speech = target
    var gain = 1.0
        private set

    fun process(samples: ShortArray, count: Int) {
        if (count <= 0) return
        var sum = 0.0
        for (i in 0 until count) {
            val value = samples[i].toDouble()
            sum += value * value
        }
        val rms = sqrt(sum / count)
        noise = (if (rms < noise) noise * 0.7 + rms * 0.3 else noise * 1.002).coerceIn(5.0, 4_000.0)
        if (rms > noise * 2.5 && rms > 40) speech = speech * 0.97 + rms * 0.03
        val wanted = min((target / speech).coerceIn(1.0, maxGain), max(1.0, noiseCeiling / noise))
        gain += (wanted - gain) * (if (wanted < gain) 0.3 else 0.02)
        for (i in 0 until count) samples[i] = limit(samples[i] * gain)
    }

    private fun limit(value: Double): Short {
        val size = abs(value)
        if (size <= KNEE) return value.toInt().toShort()
        val room = Short.MAX_VALUE - KNEE
        val shaped = KNEE + room * tanh((size - KNEE) / room)
        return (if (value < 0) -shaped else shaped).toInt().toShort()
    }

    private companion object {
        const val KNEE = 24_000.0
    }
}
