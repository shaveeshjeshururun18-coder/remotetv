package com.example.lgtvremote

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.LayoutInflater
import android.view.View
import android.view.WindowInsetsController
import android.webkit.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback

class MainActivity : ComponentActivity() {

    private lateinit var webView: WebView
    private lateinit var tvClient: LGTVClient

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

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#08090d"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = true
                allowContentAccess = true
                allowFileAccessFromFileURLs = true
                allowUniversalAccessFromFileURLs = true
                useWideViewPort = true
                loadWithOverviewMode = true
                cacheMode = WebSettings.LOAD_DEFAULT
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                    mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                }
            }

            addJavascriptInterface(WebAppInterface(this@MainActivity, tvClient) {
                showSettingsDialog()
            }, "Android")

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    return false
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

        setContentView(webView)

        webView.loadUrl("file:///android_asset/remote.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                // When back is pressed in app, close modal or send BACK to TV
                webView.evaluateJavascript("if (typeof closeApps === 'function') closeApps();") { _ ->
                    tvClient.sendPointerKey("BACK")
                }
            }
        })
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

        AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("⚙ LG TV Remote Settings")
            .setView(layout)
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
            .show()
    }

    override fun onResume() {
        super.onResume()
        if (!tvClient.isConnected && tvClient.connMode == "direct") {
            tvClient.connect()
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        webView.destroy()
    }
}
