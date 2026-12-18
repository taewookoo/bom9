package kr.it.pivot.meeting

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.KeyEvent
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.window.OnBackInvokedDispatcher
import androidx.browser.customtabs.CustomTabsIntent
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class MainActivity : Activity() {
    private lateinit var web: WebView
    private val main = Handler(Looper.getMainLooper())
    private val host = Uri.parse(RecorderEngine.BASE).host

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        RecorderEngine.init(this)

        val frame = FrameLayout(this)
        frame.setBackgroundColor(getColor(R.color.pivot_bg))
        web = WebView(this)
        frame.addView(web, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
        setContentView(frame)
        // Android 15 draws apps under the status and navigation bars; keep the page clear of them.
        if (Build.VERSION.SDK_INT >= 30) {
            frame.setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime())
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                WindowInsets.CONSUMED
            }
        }

        CookieManager.getInstance().setAcceptCookie(true)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            userAgentString = "$userAgentString PivotAndroid/1"
        }
        web.addJavascriptInterface(Bridge(), "PivotNative")
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = route(request.url)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) {
                val ours = request.origin.host == host
                val mic = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
                if (ours && mic && request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else {
                    request.deny()
                }
            }
        }
        RecorderEngine.listener = { main.post { notifyPage() } }

        if (Build.VERSION.SDK_INT >= 33) {
            onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT) { back() }
        }

        askPermissions()
        LocalTranscriber.prepare(this)
        if (!handleLink(intent)) web.loadUrl(RecorderEngine.BASE)
        RecordService.refresh(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleLink(intent)
    }

    override fun onResume() {
        super.onResume()
        notifyPage()
        RecordService.refresh(this)
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        super.onPause()
    }

    override fun onDestroy() {
        RecorderEngine.listener = null
        web.destroy()
        super.onDestroy()
    }

    // On screen the activity gets the key before the volume changes; it counts the same way.
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        val listening = RecorderEngine.recording || RecordService.standby(this)
        if (event.keyCode == KeyEvent.KEYCODE_VOLUME_DOWN && listening) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                if (!RecordService.volumeDown()) return super.dispatchKeyEvent(event)
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    @Deprecated("Back on Android 12 and older")
    @Suppress("DEPRECATION")
    override fun onBackPressed() = back()

    private fun back() {
        if (web.canGoBack()) web.goBack() else moveTaskToBack(true)
    }

    private fun notifyPage() {
        if (::web.isInitialized) web.evaluateJavascript("window.dispatchEvent(new Event('pivot-native'))", null)
    }

    private fun askPermissions() {
        val wanted = buildList {
            add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= 33) add(Manifest.permission.POST_NOTIFICATIONS)
        }.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isNotEmpty()) requestPermissions(wanted.toTypedArray(), 1)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        RecordService.refresh(this)
        LocalTranscriber.prepare(this)
        notifyPage()
    }

    private fun micAllowed() = checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED

    /** Our pages stay in the app; Google sign-in and every other site open in the browser. */
    private fun route(url: Uri): Boolean {
        if (url.host == host) {
            if (url.path == "/api/auth/google") {
                startLogin()
                return true
            }
            return false
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url))
        } catch (_: ActivityNotFoundException) {
        }
        return true
    }

    // Google refuses sign-in inside a WebView, so it happens in a browser tab, which sends the
    // result back as pivot://auth. Only this app holds the verifier that makes that token usable.
    private fun startLogin() {
        val bytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
        val verifier = Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
        val challenge = Base64.encodeToString(
            MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()),
            Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP,
        )
        getSharedPreferences("pivot", MODE_PRIVATE).edit().putString("verifier", verifier).apply()
        val choose = CookieManager.getInstance().getCookie(RecorderEngine.BASE)?.contains("pivot_choose=1") == true
        val url = Uri.parse("${RecorderEngine.BASE}/api/auth/google?app=$challenge${if (choose) "&choose=1" else ""}")
        try {
            CustomTabsIntent.Builder().build().launchUrl(this, url)
        } catch (_: ActivityNotFoundException) {
            startActivity(Intent(Intent.ACTION_VIEW, url))
        }
    }

    private fun handleLink(intent: Intent?): Boolean {
        val data = intent?.data ?: return false
        if (data.scheme != "pivot" || data.host != "auth") return false
        val token = data.getQueryParameter("token")
        val verifier = getSharedPreferences("pivot", MODE_PRIVATE).getString("verifier", null)
        val target = if (token != null && verifier != null) {
            "${RecorderEngine.BASE}/api/auth/app?token=${Uri.encode(token)}&verifier=${Uri.encode(verifier)}"
        } else {
            "${RecorderEngine.BASE}/?login_error=${Uri.encode(data.getQueryParameter("error") ?: "로그인에 실패했어요.")}"
        }
        getSharedPreferences("pivot", MODE_PRIVATE).edit().remove("verifier").apply()
        web.loadUrl(target)
        return true
    }

    /** Runs on the main thread and waits for the answer; the page calls in from a background thread. */
    private fun <T> onMain(block: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) return block()
        var result: Result<T>? = null
        val latch = CountDownLatch(1)
        main.post {
            result = runCatching(block)
            latch.countDown()
        }
        latch.await(5, TimeUnit.SECONDS)
        return result?.getOrThrow() ?: throw IllegalStateException("timeout")
    }

    /** window.PivotNative, used by lib/native-recorder.ts. */
    inner class Bridge {
        @JavascriptInterface
        fun start(prompt: String): String = onMain {
            if (!micAllowed()) {
                askPermissions()
                "마이크 권한을 허용한 뒤 다시 눌러 주세요."
            } else {
                if (prompt.isNotBlank()) RecordService.setPrompt(this@MainActivity, prompt)
                RecorderEngine.start(prompt)
            }
        }

        @JavascriptInterface
        fun stop() = onMain { RecorderEngine.stop() }

        @JavascriptInterface
        fun pause() = onMain { RecorderEngine.pause() }

        @JavascriptInterface
        fun resume() = onMain { RecorderEngine.resume() }

        @JavascriptInterface
        fun state(): String = onMain { RecorderEngine.stateJson() }

        @JavascriptInterface
        fun results(): String = onMain { RecorderEngine.resultsJson() }

        @JavascriptInterface
        fun ack(id: String) = onMain { RecorderEngine.ack(id) }

        @JavascriptInterface
        fun setPrompt(prompt: String) = onMain { RecordService.setPrompt(this@MainActivity, prompt) }

        @JavascriptInterface
        fun standby(): Boolean = onMain { RecordService.standby(this@MainActivity) }

        @JavascriptInterface
        fun setStandby(on: Boolean): Boolean = onMain {
            if (on && !micAllowed()) {
                askPermissions()
                false
            } else {
                RecordService.setStandby(this@MainActivity, on)
                on
            }
        }
    }
}
