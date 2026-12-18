package kr.it.pivot.meeting

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.webkit.CookieManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.DataOutputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors

/**
 * Records a meeting in two-minute pieces and sends each finished piece to the server to be turned
 * into text, the same way the mobile web page does. Each recording lives in its own folder with a
 * meta.json, so a result survives the app being closed and is handed to the page when it next runs.
 * Every method runs on the main thread.
 */
object RecorderEngine {
    const val BASE = "https://meeting.pivot.it.kr"
    private const val CHUNK_MS = 120_000L
    private val NO_RETRY = setOf(400, 401, 402, 403, 413, 429)

    private val main = Handler(Looper.getMainLooper())
    private val uploads = Executors.newSingleThreadExecutor()
    private lateinit var app: Context

    private var capture: VoiceCapture? = null
    private var sessionId: String? = null
    private var startedAt = 0L
    private var paused = false
    private var elapsedBefore = 0L
    private var runningSince = 0L
    private var chunkIndex = 0
    private var chunkStartMs = 0L

    /** Called whenever recording state or a result changes. */
    var listener: (() -> Unit)? = null

    fun init(context: Context) {
        if (::app.isInitialized) return
        app = context.applicationContext
        // Recordings cut short by the app being killed are closed and their remaining pieces sent.
        sessions().forEach { dir ->
            val meta = readMeta(dir) ?: return@forEach
            if (!meta.optBoolean("stopped")) {
                meta.put("stopped", true)
                meta.put("duration", meta.optJSONArray("chunks")?.let { lastEnd(it) } ?: 0)
                writeMeta(dir, meta)
            }
            if (!meta.optBoolean("done")) resumeUploads(dir)
        }
    }

    val recording get() = sessionId != null
    val isPaused get() = paused

    private fun elapsedMs() = elapsedBefore + if (recording && !paused) SystemClock.elapsedRealtime() - runningSince else 0

    fun elapsedSeconds() = (elapsedMs() / 1000).toInt()

    fun stateJson(): String = JSONObject()
        .put("id", sessionId ?: "")
        .put("recording", recording)
        .put("paused", paused)
        .put("elapsed", elapsedSeconds())
        .put("startedAt", startedAt)
        .toString()

    private fun root() = File(app.filesDir, "recordings").apply { mkdirs() }
    private fun sessions() = root().listFiles()?.filter { it.isDirectory }?.sortedBy { it.name } ?: emptyList()

    fun start(prompt: String): String {
        if (recording) return "ok"
        val id = "${System.currentTimeMillis()}-${UUID.randomUUID().toString().take(8)}"
        val dir = File(root(), id).apply { mkdirs() }
        startedAt = System.currentTimeMillis()
        writeMeta(dir, JSONObject()
            .put("id", id)
            .put("startedAt", startedAt)
            .put("prompt", prompt)
            .put("stopped", false)
            .put("done", false)
            .put("duration", 0)
            .put("chunks", JSONArray()))
        sessionId = id
        paused = false
        elapsedBefore = 0
        runningSince = SystemClock.elapsedRealtime()
        chunkIndex = 0
        val mic = VoiceCapture()
        if (!mic.start()) {
            sessionId = null
            dir.deleteRecursively()
            return "마이크를 열지 못했어요. 다른 앱이 마이크를 쓰고 있지 않은지, 마이크 권한을 확인해 주세요."
        }
        capture = mic
        if (!beginChunk()) {
            mic.stop()
            capture = null
            sessionId = null
            dir.deleteRecursively()
            return "녹음을 시작하지 못했어요. 다시 눌러 주세요."
        }
        changed()
        return "ok"
    }

    fun pause() {
        if (!recording || paused) return
        endChunk()
        elapsedBefore = elapsedMs()
        paused = true
        changed()
    }

    fun resume() {
        if (!recording || !paused) return
        paused = false
        runningSince = SystemClock.elapsedRealtime()
        beginChunk()
        changed()
    }

    fun stop() {
        val id = sessionId ?: return
        if (!paused) endChunk()
        capture?.stop()
        capture = null
        elapsedBefore = elapsedMs()
        val dir = File(root(), id)
        readMeta(dir)?.let {
            it.put("stopped", true)
            it.put("duration", (elapsedBefore / 1000).toInt())
            writeMeta(dir, it)
        }
        sessionId = null
        paused = false
        elapsedBefore = 0
        finishIfDone(dir)
        changed()
    }

    fun toggle(prompt: String): Boolean {
        if (recording) {
            stop()
            return false
        }
        return start(prompt) == "ok"
    }

    /** True while a stopped recording still has pieces being turned into text. */
    fun busy(): Boolean = sessions().any { dir ->
        val meta = readMeta(dir)
        meta != null && meta.optBoolean("stopped") && !meta.optBoolean("done")
    }

    /** Finished recordings the page has not taken yet. */
    fun resultsJson(): String {
        val list = JSONArray()
        sessions().forEach { dir ->
            val meta = readMeta(dir) ?: return@forEach
            if (!meta.optBoolean("stopped")) return@forEach
            list.put(JSONObject()
                .put("id", meta.optString("id"))
                .put("startedAt", meta.optLong("startedAt"))
                .put("duration", meta.optInt("duration"))
                .put("done", meta.optBoolean("done"))
                .put("chunks", meta.optJSONArray("chunks") ?: JSONArray()))
        }
        return list.toString()
    }

    fun ack(id: String) {
        if (id.isBlank() || id.contains('/') || id == sessionId) return
        File(root(), id).takeIf { it.isDirectory }?.deleteRecursively()
    }

    private fun beginChunk(): Boolean {
        val id = sessionId ?: return false
        val dir = File(root(), id)
        if (capture?.begin(File(dir, "part-${chunkIndex + 1}.m4a"), File(dir, "part-${chunkIndex + 1}.pcm")) != true) return false
        chunkStartMs = elapsedMs()
        main.postDelayed(rotate, CHUNK_MS)
        return true
    }

    private val rotate = Runnable {
        if (recording && !paused) {
            endChunk()
            beginChunk()
        }
    }

    private fun endChunk() {
        main.removeCallbacks(rotate)
        val ok = capture?.end() ?: return
        val id = sessionId ?: return
        val dir = File(root(), id)
        val index = chunkIndex
        chunkIndex += 1
        val file = File(dir, "part-${index + 1}.m4a")
        val start = (chunkStartMs / 1000).toInt()
        val end = (elapsedMs() / 1000).toInt()
        val pcm = File(dir, "part-${index + 1}.pcm")
        if (!ok || !file.exists() || file.length() == 0L) {
            file.delete()
            pcm.delete()
            return
        }
        val meta = readMeta(dir) ?: return
        val chunks = meta.optJSONArray("chunks") ?: JSONArray()
        chunks.put(JSONObject().put("index", index).put("start", start).put("end", end).put("text", "").put("pending", true))
        meta.put("chunks", chunks)
        writeMeta(dir, meta)
        transcribeChunk(dir, index, meta.optString("prompt"))
    }

    // The phone's own recognition first: it costs nothing. The server is only asked when the phone
    // cannot do it, and with no OpenAI credit that call just fails with a clear reason.
    private fun transcribeChunk(dir: File, index: Int, prompt: String) {
        val m4a = File(dir, "part-${index + 1}.m4a")
        val pcm = File(dir, "part-${index + 1}.pcm")
        if (pcm.exists() && LocalTranscriber.available(app)) {
            LocalTranscriber.enqueue(app, pcm) { text, error ->
                pcm.delete()
                if (text != null) {
                    record(dir, index, text, "")
                    m4a.delete()
                } else if (m4a.exists()) {
                    queueUpload(dir, index, m4a, prompt, error)
                } else {
                    record(dir, index, null, error)
                }
            }
        } else if (m4a.exists()) {
            pcm.delete()
            queueUpload(dir, index, m4a, prompt, "")
        } else {
            record(dir, index, null, "녹음 조각을 찾지 못했어요.")
        }
    }

    private fun record(dir: File, index: Int, text: String?, error: String) {
        val meta = readMeta(dir) ?: return
        val chunks = meta.optJSONArray("chunks") ?: return
        for (i in 0 until chunks.length()) {
            val chunk = chunks.getJSONObject(i)
            if (chunk.optInt("index") != index) continue
            chunk.put("pending", false)
            if (text == null) chunk.put("failed", true).put("error", error) else chunk.put("text", text)
        }
        writeMeta(dir, meta)
        finishIfDone(dir)
    }

    private fun resumeUploads(dir: File) {
        val meta = readMeta(dir) ?: return
        val chunks = meta.optJSONArray("chunks") ?: JSONArray()
        var waiting = false
        for (i in 0 until chunks.length()) {
            val chunk = chunks.getJSONObject(i)
            if (!chunk.optBoolean("pending")) continue
            val index = chunk.optInt("index")
            if (File(dir, "part-${index + 1}.m4a").exists() || File(dir, "part-${index + 1}.pcm").exists()) {
                waiting = true
                main.post { transcribeChunk(dir, index, meta.optString("prompt")) }
            } else {
                chunk.put("pending", false).put("failed", true)
            }
        }
        writeMeta(dir, meta)
        if (!waiting) finishIfDone(dir)
    }

    /** [localError] is why the phone could not do it, shown if the server cannot either. */
    private fun queueUpload(dir: File, index: Int, file: File, prompt: String, localError: String) {
        uploads.execute {
            val (text, error) = transcribe(file, index, prompt)
            main.post {
                if (text != null) file.delete()
                record(dir, index, text, if (localError.isNotBlank()) "$localError ($error)" else error)
            }
        }
    }

    private fun finishIfDone(dir: File) {
        val meta = readMeta(dir) ?: return
        if (!meta.optBoolean("stopped") || meta.optBoolean("done")) return
        val chunks = meta.optJSONArray("chunks") ?: JSONArray()
        for (i in 0 until chunks.length()) if (chunks.getJSONObject(i).optBoolean("pending")) return
        meta.put("done", true)
        writeMeta(dir, meta)
        changed()
    }

    /** The piece's text, or null and the reason. Runs on the upload thread. */
    private fun transcribe(file: File, index: Int, prompt: String): Pair<String?, String> {
        // A busy server or a dropped connection is retried for about three minutes.
        val delays = longArrayOf(0, 3_000, 10_000, 30_000, 60_000, 90_000)
        var reason = "인터넷에 연결하지 못했어요."
        for (delay in delays) {
            if (delay > 0) Thread.sleep(delay)
            try {
                val boundary = "pivot${UUID.randomUUID()}"
                val connection = (URL("$BASE/api/transcribe").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 20_000
                    readTimeout = 90_000
                    setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
                    CookieManager.getInstance().getCookie(BASE)?.let { setRequestProperty("Cookie", it) }
                }
                DataOutputStream(connection.outputStream).use { out ->
                    out.writeBytes("--$boundary\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"part-${index + 1}.m4a\"\r\nContent-Type: audio/mp4\r\n\r\n")
                    file.inputStream().use { it.copyTo(out) }
                    out.writeBytes("\r\n")
                    if (prompt.isNotBlank()) {
                        out.writeBytes("--$boundary\r\nContent-Disposition: form-data; name=\"prompt\"\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n")
                        out.write(prompt.toByteArray(Charsets.UTF_8))
                        out.writeBytes("\r\n")
                    }
                    out.writeBytes("--$boundary--\r\n")
                }
                val status = connection.responseCode
                val body = (if (status in 200..299) connection.inputStream else connection.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
                connection.disconnect()
                if (status in 200..299) return JSONObject(body).optString("text", "").trim() to ""
                reason = try {
                    JSONObject(body).optString("error").ifBlank { "서버 오류 ($status)" }
                } catch (_: Exception) {
                    "서버 오류 ($status)"
                }
                if (status == 401) reason = "로그인이 풀렸어요. 앱에서 다시 로그인해 주세요."
                if (status in NO_RETRY) return null to reason
            } catch (_: Exception) {
                // Network trouble: try again after the next delay.
            }
        }
        return null to reason
    }

    private fun lastEnd(chunks: JSONArray): Int =
        if (chunks.length() == 0) 0 else chunks.getJSONObject(chunks.length() - 1).optInt("end")

    private fun readMeta(dir: File): JSONObject? = try {
        JSONObject(File(dir, "meta.json").readText())
    } catch (_: Exception) {
        null
    }

    private fun writeMeta(dir: File, meta: JSONObject) {
        val temp = File(dir, "meta.json.tmp")
        temp.writeText(meta.toString())
        temp.renameTo(File(dir, "meta.json"))
    }

    private fun changed() {
        listener?.invoke()
        RecordService.refresh(app)
    }
}
