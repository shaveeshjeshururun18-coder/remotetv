package com.example.lgtvremote

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.graphics.Color
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.Surface
import android.view.View
import android.view.WindowInsetsController
import android.view.inputmethod.InputMethodManager
import android.webkit.*
import android.widget.*
import android.app.Activity
import android.content.Intent
import android.media.projection.MediaProjectionManager
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.ViewCompositionStrategy
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.webkit.WebViewAssetLoader
import com.example.lgtvremote.discovery.AndroidLgWebOsDiscoveryEngine
import com.example.lgtvremote.discovery.DiscoveredLgTv
import com.example.lgtvremote.discovery.TvDiscoveryRoute
import com.example.lgtvremote.discovery.TvDiscoveryViewModel
import com.example.lgtvremote.ir.IrBlasterController
import com.example.lgtvremote.mirror.ScreenMirrorService
import com.example.lgtvremote.security.LocalTvTlsHelper
import com.example.lgtvremote.theme.LGTVRemoteTheme
import com.example.lgtvremote.widget.TvWidgetDispatcher
import org.json.JSONObject
import java.util.Locale
import kotlin.math.atan2
import kotlin.math.hypot

class MainActivity : ComponentActivity(), SensorEventListener {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private var discoveryComposeView: ComposeView? = null
    private lateinit var tvClient: LGTVClient
    private var sensorManager: SensorManager? = null
    private var orientationSensor: Sensor? = null
    private var usingRotationVector = false
    private val rotationMatrix = FloatArray(9)
    private val orientationAngles = FloatArray(3)
    private var lastOrientationDispatchMs = 0L

    private var pendingMirrorQuality: String = "720p"
    private var pendingMirrorFps: Int = 15
    private var pendingMirrorTvIp: String = ""
    private var pendingMirrorTvBrand: String = "lg"
    private lateinit var irBlaster: IrBlasterController
    @Volatile private var currentWebViewUrl: String = LocalTvTlsHelper.WEBVIEW_ENTRY_URL

    private fun isTrustedWebViewOriginActive(): Boolean {
        val uri = try {
            android.net.Uri.parse(currentWebViewUrl)
        } catch (_: Exception) {
            return false
        }
        return LocalTvTlsHelper.isAllowedWebViewUrl(uri.scheme, uri.host)
    }

    fun isHardwareVolumeEnabled(): Boolean {
        return getSharedPreferences("lgtv_prefs", Context.MODE_PRIVATE)
            .getBoolean("hw_volume_keys_enabled", true)
    }

    fun setHardwareVolumeEnabled(enabled: Boolean) {
        getSharedPreferences("lgtv_prefs", Context.MODE_PRIVATE)
            .edit()
            .putBoolean("hw_volume_keys_enabled", enabled)
            .apply()
    }

    private val screenMirrorStatusListener: (JSONObject) -> Unit = { statusJson ->
        if (::webView.isInitialized) {
            val payload = statusJson.toString()
            webView.post {
                try {
                    webView.evaluateJavascript(
                        "if (typeof window.onNativeScreenMirrorStatus === 'function') window.onNativeScreenMirrorStatus($payload);",
                        null
                    )
                } catch (_: Exception) {}
            }
        }
    }

    private val screenCaptureLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val data = result.data
            if (result.resultCode == Activity.RESULT_OK && data != null) {
                val svcIntent = Intent(this, ScreenMirrorService::class.java).apply {
                    action = ScreenMirrorService.ACTION_START
                    putExtra(ScreenMirrorService.EXTRA_RESULT_CODE, result.resultCode)
                    putExtra(ScreenMirrorService.EXTRA_RESULT_DATA, data)
                    putExtra(ScreenMirrorService.EXTRA_TV_IP, pendingMirrorTvIp.ifBlank { tvClient.host })
                    putExtra(ScreenMirrorService.EXTRA_TV_BRAND, pendingMirrorTvBrand.ifBlank { "lg" })
                    putExtra(ScreenMirrorService.EXTRA_QUALITY, pendingMirrorQuality)
                    putExtra(ScreenMirrorService.EXTRA_FPS, pendingMirrorFps)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svcIntent)
                } else {
                    startService(svcIntent)
                }
            } else {
                val denied = JSONObject()
                    .put("active", false)
                    .put("error", "Screen capture permission denied by user.")
                    .put("transport", "android_mediaprojection_mjpeg")
                screenMirrorStatusListener(denied)
            }
        }

    fun requestNativeScreenMirror(quality: String, fps: Int, tvIp: String, tvBrand: String) {
        pendingMirrorQuality = quality.trim().lowercase().ifBlank { "720p" }
        pendingMirrorFps = fps.coerceIn(5, 30)
        pendingMirrorTvIp = tvIp.trim().ifBlank { tvClient.host }
        pendingMirrorTvBrand = tvBrand.trim().lowercase().ifBlank { "lg" }
        val mpm = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
        screenCaptureLauncher.launch(mpm.createScreenCaptureIntent())
    }

    fun stopNativeScreenMirror() {
        val stopIntent = Intent(this, ScreenMirrorService::class.java).apply {
            action = ScreenMirrorService.ACTION_STOP
        }
        startService(stopIntent)
    }

    private fun showSoftKeyboard() {
        if (!::webView.isInitialized) return
        webView.post {
            try {
                webView.isFocusable = true
                webView.isFocusableInTouchMode = true
                webView.requestFocus()
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT)
            } catch (_: Exception) {}
        }
    }

    private fun hideSoftKeyboard() {
        if (!::webView.isInitialized) return
        webView.post {
            try {
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
                imm?.hideSoftInputFromWindow(webView.windowToken, 0)
            } catch (_: Exception) {}
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Set status bar & navigation bar to dark color matching the remote theme
        try {
            window.statusBarColor = Color.parseColor("#08090d")
            window.navigationBarColor = Color.parseColor("#08090d")
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                window.insetsController?.setSystemBarsAppearance(
                    0,
                    WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                )
            }
        } catch (_: Exception) {}

        try {
            tvClient = LGTVClient(applicationContext)
        } catch (e: Exception) {
            tvClient = LGTVClient(applicationContext)
        }
        irBlaster = IrBlasterController(applicationContext)

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain(LocalTvTlsHelper.WEBVIEW_APP_HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#08090d"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = false
                allowFileAccess = false
                allowContentAccess = false
                @Suppress("DEPRECATION")
                allowFileAccessFromFileURLs = false
                @Suppress("DEPRECATION")
                allowUniversalAccessFromFileURLs = false
                javaScriptCanOpenWindowsAutomatically = false
                useWideViewPort = true
                loadWithOverviewMode = true
                cacheMode = WebSettings.LOAD_DEFAULT
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                }
            }

            addJavascriptInterface(
                WebAppInterface(
                    this@MainActivity,
                    tvClient,
                    isTrustedOrigin = { isTrustedWebViewOriginActive() },
                    onOpenSettings = { showSettingsDialog() },
                    onStartScreenMirror = { quality, fps, tvIp, tvBrand ->
                        requestNativeScreenMirror(quality, fps, tvIp, tvBrand)
                    },
                    onStopScreenMirror = { stopNativeScreenMirror() },
                    onSetHardwareVolumeEnabled = { enabled -> setHardwareVolumeEnabled(enabled) },
                    onIsHardwareVolumeEnabled = { isHardwareVolumeEnabled() },
                    onShowSoftKeyboard = { showSoftKeyboard() },
                    onHideSoftKeyboard = { hideSoftKeyboard() },
                    onOpenDiscovery = { showNativeTvDiscovery() }
                ),
                "Android"
            )

            webViewClient = object : WebViewClient() {
                override fun onPageStarted(view: WebView?, url: String?, favicon: android.graphics.Bitmap?) {
                    currentWebViewUrl = url ?: ""
                    super.onPageStarted(view, url, favicon)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    currentWebViewUrl = url ?: ""
                    super.onPageFinished(view, url)
                }

                override fun shouldInterceptRequest(
                    view: WebView?,
                    request: WebResourceRequest?
                ): WebResourceResponse? {
                    val uri = request?.url ?: return null
                    if (LocalTvTlsHelper.isAllowedWebViewUrl(uri.scheme, uri.host)) {
                        return assetLoader.shouldInterceptRequest(uri)
                    }
                    // Allow ONLY non-executable font stylesheets/fonts from Google Fonts;
                    // block all third-party executable scripts (e.g. CDN JS) inside the privileged WebView.
                    val host = uri.host?.lowercase(Locale.US) ?: ""
                    val scheme = uri.scheme?.lowercase(Locale.US) ?: ""
                    val isAllowedFontAsset = scheme == "https" &&
                        (host == "fonts.googleapis.com" || host == "fonts.gstatic.com")
                    if (isAllowedFontAsset) {
                        return super.shouldInterceptRequest(view, request)
                    }
                    return WebResourceResponse(
                        "text/plain",
                        "utf-8",
                        403,
                        "Blocked Third-Party Resource",
                        mapOf("X-Content-Type-Options" to "nosniff"),
                        java.io.ByteArrayInputStream("Blocked by RemoteTV WebView policy".toByteArray(Charsets.UTF_8))
                    )
                }

                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return true
                    // Only allow navigation within the fixed local WebViewAssetLoader origin
                    if (LocalTvTlsHelper.isAllowedWebViewUrl(uri.scheme, uri.host)) {
                        return false
                    }
                    // Open external http/https links safely in the system browser so third-party pages
                    // can never load inside this WebView or access the native Android JavaScript bridge.
                    val scheme = uri.scheme?.lowercase(Locale.US)
                    if (scheme == "https" || scheme == "http") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (_: Exception) {}
                    }
                    return true
                }

                override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                    super.onReceivedError(view, request, error)
                }
            }

            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    return super.onConsoleMessage(consoleMessage)
                }
            }
        }

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#08090d"))
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }
        setContentView(rootContainer)

        webView.loadUrl(LocalTvTlsHelper.WEBVIEW_ENTRY_URL)
        ScreenMirrorService.addStateListener(screenMirrorStatusListener)
        tvClient.onTlsCertificateApprovalRequired = { tvIp, fingerprint ->
            showTlsCertificateApprovalDialog(tvIp, fingerprint)
        }
        tvClient.onImeStateChanged = { imeJson ->
            if (::webView.isInitialized) {
                val payload = imeJson.toString()
                webView.post {
                    try {
                        webView.evaluateJavascript(
                            "if (typeof window.handleTvImeAutoEvent === 'function') window.handleTvImeAutoEvent($payload);",
                            null
                        )
                    } catch (_: Exception) {}
                }
            }
        }

        try {
            sensorManager = getSystemService(Context.SENSOR_SERVICE) as? SensorManager
            val rotSensor = sensorManager?.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
            if (rotSensor != null) {
                orientationSensor = rotSensor
                usingRotationVector = true
            } else {
                orientationSensor = sensorManager?.getDefaultSensor(Sensor.TYPE_GRAVITY)
                    ?: sensorManager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
                usingRotationVector = false
            }
        } catch (_: Exception) {}

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (discoveryComposeView != null) {
                    dismissNativeTvDiscovery()
                    return
                }
                // Close TV keyboard dock first if visible, otherwise dismiss modals or send BACK to TV
                webView.evaluateJavascript(
                    "(function(){var b=document.getElementById('tvImeAutoBar');if(b&&!b.classList.contains('hidden')){if(typeof window.closeTvImeBar==='function')window.closeTvImeBar({userDismissed:true});return 'ime_closed';}if(typeof closeApps==='function')closeApps();return 'send_back';})()"
                ) { result ->
                    if (result == null || !result.contains("ime_closed")) {
                        tvClient.sendPointerKey("BACK")
                    }
                }
            }
        })
    }

    fun showNativeTvDiscovery() {
        if (!::rootContainer.isInitialized) return
        if (discoveryComposeView != null) return

        val composeOverlay = ComposeView(this).apply {
            setViewCompositionStrategy(ViewCompositionStrategy.DisposeOnDetachedFromWindow)
            setContent {
                LGTVRemoteTheme(dynamicColor = false) {
                    val scanner = remember(tvClient) {
                        AndroidLgWebOsDiscoveryEngine(
                            context = applicationContext,
                            activeHostProvider = { tvClient.host },
                            activeModelProvider = { tvClient.tvModel },
                            isPairedProvider = { ip -> tvClient.isHostPaired(ip) },
                        )
                    }
                    val discoveryViewModel: TvDiscoveryViewModel = viewModel(
                        key = "native_lg_tv_discovery",
                        factory = TvDiscoveryViewModel.factory(
                            scanner = scanner,
                            initialConnectedIp = tvClient.host.takeIf { tvClient.isConnected },
                            autoScanOnStart = false,
                        ),
                    )
                    LaunchedEffect(discoveryViewModel) {
                        discoveryViewModel.startScan(clearExisting = false)
                    }
                    DisposableEffect(discoveryViewModel) {
                        onDispose { discoveryViewModel.stopScan() }
                    }
                    TvDiscoveryRoute(
                        viewModel = discoveryViewModel,
                        onTvSelected = { selectedTv ->
                            connectDiscoveredTv(selectedTv)
                            discoveryViewModel.markConnected(selectedTv.ip)
                            dismissNativeTvDiscovery()
                        },
                        onClose = { dismissNativeTvDiscovery() },
                    )
                }
            }
        }

        discoveryComposeView = composeOverlay
        rootContainer.addView(
            composeOverlay,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT,
            ),
        )
    }

    fun dismissNativeTvDiscovery() {
        val overlay = discoveryComposeView ?: return
        discoveryComposeView = null
        if (::rootContainer.isInitialized) {
            rootContainer.removeView(overlay)
        }
    }

    private fun connectDiscoveredTv(tv: DiscoveredLgTv) {
        tvClient.updateSettings(
            newHost = tv.ip,
            newMac = tv.macAddress ?: tvClient.mac,
            newPcUrl = tvClient.pcServerUrl,
            newMode = "direct",
        )
        Toast.makeText(this, "Connecting to ${tv.name} (${tv.ip})…", Toast.LENGTH_SHORT).show()
        if (::webView.isInitialized) {
            webView.post {
                try {
                    webView.evaluateJavascript("if (typeof poll === 'function') poll();", null)
                } catch (_: Exception) {}
            }
        }
    }

    private var activeTlsDialog: AlertDialog? = null

    private fun showTlsCertificateApprovalDialog(tvIp: String, fingerprint: String) {
        if (isFinishing || isDestroyed) return
        if (activeTlsDialog?.isShowing == true) return
        activeTlsDialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Verify Local TV Certificate")
            .setMessage(
                "LG TV at $tvIp presented a self-signed TLS certificate on port 3001.\n\n" +
                    "SHA-256 fingerprint:\n$fingerprint\n\n" +
                    "Trust and pin this certificate for $tvIp?"
            )
            .setPositiveButton("Trust & Pin TV") { _, _ ->
                tvClient.approveTvCertificatePin(tvIp, fingerprint)
                Toast.makeText(this, "Pinned certificate for $tvIp", Toast.LENGTH_SHORT).show()
            }
            .setNegativeButton("Cancel", null)
            .setOnDismissListener { activeTlsDialog = null }
            .create()
        activeTlsDialog?.show()
    }

    private fun showSettingsDialog() {
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(50, 40, 50, 20)
            setBackgroundColor(Color.parseColor("#14161d"))
        }

        val tvStatus = TextView(this).apply {
            text = "Status: ${tvClient.connectionStatusText}"
            setTextColor(if (tvClient.isConnected && tvClient.isRegistered) Color.parseColor("#34d17a") else Color.parseColor("#ff5a5f"))
            textSize = 14f
            setPadding(0, 0, 0, 24)
        }
        layout.addView(tvStatus)

        val lblHost = TextView(this).apply {
            text = "LG TV IP Address:"
            setTextColor(Color.parseColor("#8b90a0"))
            textSize = 12f
        }
        layout.addView(lblHost)

        val inputHost = EditText(this).apply {
            setText(tvClient.host)
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#1b1e27"))
            setPadding(24, 20, 24, 20)
        }
        layout.addView(inputHost)

        val lblMac = TextView(this).apply {
            text = "TV MAC Address (for Wake-on-LAN):"
            setTextColor(Color.parseColor("#8b90a0"))
            textSize = 12f
            setPadding(0, 20, 0, 0)
        }
        layout.addView(lblMac)

        val inputMac = EditText(this).apply {
            setText(tvClient.mac)
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#1b1e27"))
            setPadding(24, 20, 24, 20)
        }
        layout.addView(inputMac)

        val lblPc = TextView(this).apply {
            text = "PC Server URL (Optional):"
            setTextColor(Color.parseColor("#8b90a0"))
            textSize = 12f
            setPadding(0, 20, 0, 0)
        }
        layout.addView(lblPc)

        val inputPc = EditText(this).apply {
            setText(tvClient.pcServerUrl)
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#1b1e27"))
            setPadding(24, 20, 24, 20)
        }
        layout.addView(inputPc)

        val radioGroup = RadioGroup(this).apply {
            orientation = RadioGroup.VERTICAL
            setPadding(0, 20, 0, 10)
        }

        val rbDirect = RadioButton(this).apply {
            text = "Direct TV Mode (Control TV directly over Wi-Fi)"
            setTextColor(Color.WHITE)
            isChecked = tvClient.connMode != "pc"
        }
        radioGroup.addView(rbDirect)

        val rbPc = RadioButton(this).apply {
            text = "PC Server Mode (Route via PC:8088)"
            setTextColor(Color.WHITE)
            isChecked = tvClient.connMode == "pc"
        }
        radioGroup.addView(rbPc)
        layout.addView(radioGroup)

        val btnWol = Button(this).apply {
            text = "⚡ Wake TV (Wake-on-LAN)"
            setBackgroundColor(Color.parseColor("#242833"))
            setTextColor(Color.WHITE)
            setOnClickListener {
                tvClient.wakeOnLan()
                Toast.makeText(this@MainActivity, "Wake-on-LAN packet sent to ${inputMac.text}", Toast.LENGTH_SHORT).show()
            }
        }
        layout.addView(btnWol)

        val dialog = AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("⚙ LG TV Remote Settings")
            .setView(layout)
            .setNeutralButton("Scan Nearby TVs") { _, _ ->
                showNativeTvDiscovery()
            }
            .setPositiveButton("Save & Connect") { _, _ ->
                val newHost = inputHost.text.toString().trim()
                val newMac = inputMac.text.toString().trim()
                val newPc = inputPc.text.toString().trim()
                val newMode = if (rbPc.isChecked) "pc" else "direct"
                tvClient.updateSettings(newHost, newMac, newPc, newMode)
                Toast.makeText(this@MainActivity, "Connecting to $newHost...", Toast.LENGTH_SHORT).show()
                webView.evaluateJavascript("if (typeof poll === 'function') poll();", null)
            }
            .setNegativeButton("Close", null)
            .create()
        dialog.show()
    }

    private fun getDisplayRotationDegrees(): Int {
        val rot = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                display?.rotation ?: Surface.ROTATION_0
            } else {
                @Suppress("DEPRECATION")
                windowManager.defaultDisplay.rotation
            }
        } catch (_: Exception) {
            Surface.ROTATION_0
        }
        return when (rot) {
            Surface.ROTATION_90 -> 90
            Surface.ROTATION_180 -> 180
            Surface.ROTATION_270 -> 270
            else -> 0
        }
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event == null || !::webView.isInitialized) return
        val now = SystemClock.elapsedRealtime()
        if (now - lastOrientationDispatchMs < 33L) return
        lastOrientationDispatchMs = now

        val alpha: Double
        val beta: Double
        val gamma: Double

        if (usingRotationVector && event.sensor.type == Sensor.TYPE_ROTATION_VECTOR) {
            SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values)
            SensorManager.getOrientation(rotationMatrix, orientationAngles)
            val azDeg = Math.toDegrees(orientationAngles[0].toDouble())
            alpha = ((360.0 - azDeg) % 360.0 + 360.0) % 360.0
            beta = -Math.toDegrees(orientationAngles[1].toDouble())
            gamma = Math.toDegrees(orientationAngles[2].toDouble())
        } else if (event.values.size >= 3) {
            val gx = event.values[0].toDouble()
            val gy = event.values[1].toDouble()
            val gz = event.values[2].toDouble()
            alpha = 0.0
            beta = Math.toDegrees(atan2(gy, gz))
            gamma = Math.toDegrees(atan2(-gx, hypot(gy, gz)))
        } else {
            return
        }

        val screenAngle = getDisplayRotationDegrees()
        val js = String.format(
            Locale.US,
            "if (typeof window.onNativeOrientation === 'function') window.onNativeOrientation(%.2f, %.2f, %.2f, %d);",
            alpha, beta, gamma, screenAngle
        )
        webView.post {
            try {
                webView.evaluateJavascript(js, null)
            } catch (_: Exception) {}
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // No-op
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        if (!isHardwareVolumeEnabled()) {
            return super.onKeyDown(keyCode, event)
        }
        when (keyCode) {
            KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN -> {
                val isUp = keyCode == KeyEvent.KEYCODE_VOLUME_UP
                val actionKey = if (isUp) TvWidgetDispatcher.ACTION_VOL_UP else TvWidgetDispatcher.ACTION_VOL_DOWN
                val irCmd = if (isUp) "vol_up" else "vol_down"
                val jsDir = if (isUp) "up" else "down"

                Thread {
                    val dispatcher = TvWidgetDispatcher(applicationContext)
                    val snap = dispatcher.readSnapshot()
                    if (tvClient.connMode == "direct" && snap.brand == "lg" && tvClient.isConnected && tvClient.isRegistered) {
                        if (isUp) tvClient.volumeUp() else tvClient.volumeDown()
                    } else {
                        val updated = dispatcher.executeWidgetAction(actionKey)
                        if (updated.statusText == "TV Offline" && ::irBlaster.isInitialized && irBlaster.hasIrEmitter()) {
                            irBlaster.transmit(updated.brand, irCmd)
                        }
                    }
                }.start()

                if (::webView.isInitialized) {
                    webView.post {
                        try {
                            webView.evaluateJavascript(
                                "if (typeof window.playTactileClick === 'function') window.playTactileClick('tap'); if (typeof window.onNativeHardwareVolume === 'function') window.onNativeHardwareVolume('$jsDir');",
                                null
                            )
                        } catch (_: Exception) {}
                    }
                }
                return true
            }
        }
        return super.onKeyDown(keyCode, event)
    }

    override fun onResume() {
        super.onResume()
        if (!tvClient.isConnected && tvClient.connMode == "direct") {
            tvClient.connect()
        }
        if (::webView.isInitialized) {
            webView.post {
                try {
                    webView.evaluateJavascript(
                        "if (typeof window.onNativeAppResume === 'function') window.onNativeAppResume();",
                        null
                    )
                } catch (_: Exception) {}
            }
        }
        try {
            orientationSensor?.let { sensor ->
                sensorManager?.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI)
            }
        } catch (_: Exception) {}
    }

    override fun onPause() {
        super.onPause()
        try {
            sensorManager?.unregisterListener(this)
        } catch (_: Exception) {}
    }

    override fun onDestroy() {
        super.onDestroy()
        ScreenMirrorService.removeStateListener(screenMirrorStatusListener)
        try {
            sensorManager?.unregisterListener(this)
        } catch (_: Exception) {}
        webView.destroy()
    }
}
