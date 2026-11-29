package com.team.medcompanion

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.Typeface
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.fragment.app.FragmentActivity
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject
import java.util.Locale

/**
 * Single-activity host for MedCompanion's full-screen WebView.
 */
class MainActivity : FragmentActivity() {

  private lateinit var rootContainer: FrameLayout
  private lateinit var contentColumn: LinearLayout
  private lateinit var offlineBanner: TextView
  private lateinit var webView: WebView
  private lateinit var splashOverlay: LinearLayout
  private lateinit var lockOverlay: LinearLayout
  private lateinit var lockStatusText: TextView
  private lateinit var permissionOverlay: LinearLayout
  private lateinit var voiceOverlay: LinearLayout
  private lateinit var voicePartialText: TextView
  private lateinit var nativeBridge: NativeBridge
  private lateinit var connectivityManager: ConnectivityManager

  private var speechRecognizer: SpeechRecognizer? = null
  private var isVoiceListening = false
  private var pendingVoiceFieldId: String? = null
  private var pendingOpenRoute: String? = null
  private var isUnlocked = false
  private var isPageLoaded = false
  private var permissionPromptDismissed = false
  private var lastBackgroundedAt = 0L

  private val notificationPermissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestPermission()) {
      checkAndRequestExactAlarmIfNeeded()
      updateContentVisibility()
    }

  private val audioPermissionLauncher =
    registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      val fieldId = pendingVoiceFieldId
      pendingVoiceFieldId = null
      if (fieldId != null) {
        if (granted) {
          beginSpeechRecognizer(fieldId)
        } else {
          deliverVoiceError(fieldId, "Microphone permission is needed. Enable it in Settings.")
        }
      }
    }

  private val networkCallback =
    object : ConnectivityManager.NetworkCallback() {
      override fun onAvailable(network: Network) {
        runOnUiThread {
          updateOfflineBanner(isOnline = true)
          flushPendingLogsToWeb()
        }
      }

      override fun onLost(network: Network) {
        runOnUiThread { updateOfflineBanner(isOnline = hasActiveInternet()) }
      }

      override fun onCapabilitiesChanged(
        network: Network,
        networkCapabilities: NetworkCapabilities,
      ) {
        val online =
          networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
            networkCapabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        runOnUiThread {
          updateOfflineBanner(isOnline = online)
          if (online) flushPendingLogsToWeb()
        }
      }
    }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()

    if ((applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
      WebView.setWebContentsDebuggingEnabled(true)
    }

    ReminderScheduler.ensureChannels(this)
    nativeBridge = NativeBridge(this)
    connectivityManager = getSystemService(ConnectivityManager::class.java)

    buildUi()
    setContentView(rootContainer)
    applySystemBarTheme(nativeBridge.getTheme())

    ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      insets
    }

    onBackPressedDispatcher.addCallback(
      this,
      object : OnBackPressedCallback(true) {
        override fun handleOnBackPressed() {
          if (isUnlocked && webView.canGoBack()) {
            webView.goBack()
          } else {
            isEnabled = false
            onBackPressedDispatcher.onBackPressed()
          }
        }
      },
    )

    pendingOpenRoute = intent?.getStringExtra(EXTRA_OPEN_ROUTE)
    if (savedInstanceState != null) {
      webView.restoreState(savedInstanceState)
      isPageLoaded = true
    } else {
      webView.loadUrl(ENTRY_URL)
    }

    if (nativeBridge.getLockEnabled()) {
      lockApp(promptImmediately = true)
    } else {
      unlockApp()
    }
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    val route = intent.getStringExtra(EXTRA_OPEN_ROUTE)
    if (!route.isNullOrBlank()) {
      pendingOpenRoute = route
      if (isPageLoaded) {
        val quoted = JSONObject.quote("#/$route")
        webView.evaluateJavascript("window.location.hash = $quoted", null)
        pendingOpenRoute = null
      }
    }
  }

  override fun onStart() {
    super.onStart()
    updateOfflineBanner(isOnline = hasActiveInternet())
    connectivityManager.registerDefaultNetworkCallback(networkCallback)

    if (
      nativeBridge.getLockEnabled() &&
        lastBackgroundedAt > 0L &&
        SystemClock.elapsedRealtime() - lastBackgroundedAt >= LOCK_TIMEOUT_MS
    ) {
      lockApp(promptImmediately = true)
    }
  }

  override fun onResume() {
    super.onResume()
    updateContentVisibility()
    if (isUnlocked && isPageLoaded) {
      flushPendingLogsToWeb()
    }
  }

  override fun onStop() {
    lastBackgroundedAt = SystemClock.elapsedRealtime()
    runCatching { connectivityManager.unregisterNetworkCallback(networkCallback) }
    super.onStop()
  }

  override fun onSaveInstanceState(outState: Bundle) {
    super.onSaveInstanceState(outState)
    webView.saveState(outState)
  }

  override fun onDestroy() {
    releaseSpeechRecognizer()
    webView.removeJavascriptInterface(NativeBridge.INTERFACE_NAME)
    webView.destroy()
    super.onDestroy()
  }

  fun applySystemBarTheme(mode: String) {
    val isDark = mode == "dark"
    val bgColor = if (isDark) Color.parseColor("#0F1419") else Color.parseColor("#F6F8FA")
    val fgColor = if (isDark) Color.parseColor("#EEF2F6") else Color.parseColor("#111827")

    rootContainer.setBackgroundColor(bgColor)
    lockOverlay.setBackgroundColor(bgColor)
    splashOverlay.setBackgroundColor(bgColor)
    permissionOverlay.setBackgroundColor(bgColor)
    voiceOverlay.setBackgroundColor(bgColor)

    for (overlay in listOf(lockOverlay, splashOverlay, permissionOverlay, voiceOverlay)) {
      for (i in 0 until overlay.childCount) {
        val child = overlay.getChildAt(i)
        if (child is TextView && child !is Button) {
          child.setTextColor(fgColor)
        }
      }
    }

    @Suppress("DEPRECATION")
    window.statusBarColor = bgColor
    @Suppress("DEPRECATION")
    window.navigationBarColor = bgColor

    val controller = WindowCompat.getInsetsController(window, window.decorView)
    controller.isAppearanceLightStatusBars = !isDark
    controller.isAppearanceLightNavigationBars = !isDark
  }

  private fun buildUi() {
    val dp = { value: Int ->
      TypedValue.applyDimension(
          TypedValue.COMPLEX_UNIT_DIP,
          value.toFloat(),
          resources.displayMetrics,
        )
        .toInt()
    }

    rootContainer =
      FrameLayout(this).apply {
        layoutParams =
          ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
          )
      }

    contentColumn =
      LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        layoutParams =
          FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
          )
      }

    offlineBanner =
      TextView(this).apply {
        text = "You are offline — changes are saved locally"
        textSize = 18f
        setTypeface(null, Typeface.BOLD)
        setTextColor(Color.parseColor("#111827"))
        setBackgroundColor(Color.parseColor("#FEF3C7"))
        gravity = Gravity.CENTER
        val pad = dp(12)
        setPadding(pad, pad, pad, pad)
        visibility = View.GONE
      }

    webView = createConfiguredWebView().apply {
      layoutParams =
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.MATCH_PARENT,
          0,
          1f,
        )
      visibility = View.INVISIBLE
    }

    contentColumn.addView(offlineBanner)
    contentColumn.addView(webView)
    rootContainer.addView(contentColumn)

    // Native splash overlay
    splashOverlay =
      LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(24), dp(24), dp(24), dp(24))
        layoutParams =
          FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
          )
        addView(
          ImageView(this@MainActivity).apply {
            setImageResource(R.mipmap.ic_launcher_round)
            val size = dp(88)
            layoutParams = LinearLayout.LayoutParams(size, size).apply {
              bottomMargin = dp(16)
            }
          },
        )
        addView(
          TextView(this@MainActivity).apply {
            text = "MedCompanion"
            textSize = 28f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
          },
        )
        addView(
          TextView(this@MainActivity).apply {
            text = "Your Offline Medicine Companion"
            textSize = 18f
            gravity = Gravity.CENTER
            setPadding(0, dp(8), 0, dp(8))
          },
        )
        addView(ProgressBar(this@MainActivity).apply { setPadding(0, dp(16), 0, 0) })
      }
    rootContainer.addView(splashOverlay)

    // Native permission explanation overlay
    permissionOverlay =
      LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(28), dp(28), dp(28), dp(28))
        layoutParams =
          FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
          )
        visibility = View.GONE

        addView(
          TextView(this@MainActivity).apply {
            text = "Enable Medication Reminders"
            textSize = 26f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
          },
        )
        addView(
          TextView(this@MainActivity).apply {
            text =
              "MedCompanion needs notification and exact alarm permissions so your medicine reminders ring on time, even offline."
            textSize = 18f
            gravity = Gravity.CENTER
            setPadding(0, dp(16), 0, dp(24))
          },
        )
        addView(
          Button(this@MainActivity).apply {
            text = "Allow Reminders"
            textSize = 18f
            setTypeface(null, Typeface.BOLD)
            minHeight = dp(56)
            setPadding(dp(28), dp(14), dp(28), dp(14))
            setOnClickListener { requestReminderPermissions() }
          },
        )
        addView(
          Button(this@MainActivity).apply {
            text = "Not Now"
            textSize = 18f
            minHeight = dp(56)
            setPadding(dp(28), dp(14), dp(28), dp(14))
            setOnClickListener {
              permissionPromptDismissed = true
              updateContentVisibility()
            }
          },
        )
      }
    rootContainer.addView(permissionOverlay)

    // Native biometric lock overlay
    lockOverlay =
      LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(28), dp(28), dp(28), dp(28))
        layoutParams =
          FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
          )
        visibility = View.GONE

        addView(
          ImageView(this@MainActivity).apply {
            setImageResource(R.mipmap.ic_launcher_round)
            val size = dp(80)
            layoutParams = LinearLayout.LayoutParams(size, size).apply {
              bottomMargin = dp(20)
            }
          },
        )

        addView(
          TextView(this@MainActivity).apply {
            text = "MedCompanion Locked"
            textSize = 28f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
          },
        )

        lockStatusText =
          TextView(this@MainActivity).apply {
            text = "Verify your identity to view your medicines."
            textSize = 18f
            gravity = Gravity.CENTER
            setPadding(0, dp(12), 0, dp(28))
          }
        addView(lockStatusText)

        addView(
          Button(this@MainActivity).apply {
            text = "Unlock"
            textSize = 18f
            setTypeface(null, Typeface.BOLD)
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.parseColor("#0F766E"))
            minHeight = dp(56)
            minWidth = dp(200)
            setPadding(dp(32), dp(14), dp(32), dp(14))
            setOnClickListener { handleUnlockButtonClick() }
          },
        )
      }
    rootContainer.addView(lockOverlay)

    // Native voice listening overlay
    voiceOverlay =
      LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(28), dp(28), dp(28), dp(28))
        layoutParams =
          FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT,
          )
        visibility = View.GONE

        addView(
          TextView(this@MainActivity).apply {
            text = "Listening…"
            textSize = 26f
            setTypeface(null, Typeface.BOLD)
            gravity = Gravity.CENTER
          },
        )

        voicePartialText =
          TextView(this@MainActivity).apply {
            text = "Speak clearly now"
            textSize = 18f
            gravity = Gravity.CENTER
            setPadding(0, dp(16), 0, dp(24))
          }
        addView(voicePartialText)

        addView(
          Button(this@MainActivity).apply {
            text = "Cancel"
            textSize = 18f
            minHeight = dp(56)
            setPadding(dp(28), dp(14), dp(28), dp(14))
            setOnClickListener {
              val fieldId = pendingVoiceFieldId ?: ""
              pendingVoiceFieldId = null
              releaseSpeechRecognizer()
              voiceOverlay.visibility = View.GONE
              if (fieldId.isNotEmpty()) {
                deliverVoiceError(fieldId, "Voice input cancelled.")
              }
            }
          },
        )
      }
    rootContainer.addView(voiceOverlay)
  }

  private fun needsReminderPermissions(): Boolean {
    val missingNotif =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
          PackageManager.PERMISSION_GRANTED
    val am = getSystemService(AlarmManager::class.java)
    val missingExact =
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()
    return missingNotif || missingExact
  }

  private fun requestReminderPermissions() {
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) !=
          PackageManager.PERMISSION_GRANTED
    ) {
      notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
      return
    }
    checkAndRequestExactAlarmIfNeeded()
    permissionPromptDismissed = true
    updateContentVisibility()
  }

  private fun checkAndRequestExactAlarmIfNeeded() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val am = getSystemService(AlarmManager::class.java)
      if (!am.canScheduleExactAlarms()) {
        val intent =
          Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
            data = Uri.parse("package:$packageName")
          }
        runCatching { startActivity(intent) }
      }
    }
  }

  private fun lockApp(promptImmediately: Boolean) {
    isUnlocked = false
    webView.visibility = View.INVISIBLE
    permissionOverlay.visibility = View.GONE
    lockOverlay.visibility = View.VISIBLE
    lockStatusText.text = "Verify your identity to view your medicines."
    if (promptImmediately) {
      promptBiometricUnlock()
    }
  }

  private fun unlockApp() {
    isUnlocked = true
    lockOverlay.visibility = View.GONE
    updateContentVisibility()
    if (isPageLoaded) {
      flushPendingLogsToWeb()
    }
  }

  private fun updateContentVisibility() {
    if (!isUnlocked) {
      webView.visibility = View.INVISIBLE
      permissionOverlay.visibility = View.GONE
      return
    }

    if (!permissionPromptDismissed && needsReminderPermissions()) {
      splashOverlay.visibility = View.GONE
      webView.visibility = View.INVISIBLE
      permissionOverlay.visibility = View.VISIBLE
      return
    }

    permissionOverlay.visibility = View.GONE
    if (isPageLoaded) {
      splashOverlay.visibility = View.GONE
      webView.visibility = View.VISIBLE
    } else {
      splashOverlay.visibility = View.VISIBLE
      webView.visibility = View.INVISIBLE
    }
  }

  private fun handleUnlockButtonClick() {
    val canAuth = BiometricManager.from(this).canAuthenticate(BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
    if (canAuth == BiometricManager.BIOMETRIC_SUCCESS) {
      promptBiometricUnlock()
    } else {
      unlockApp()
    }
  }

  private fun promptBiometricUnlock() {
    val canAuth = BiometricManager.from(this).canAuthenticate(BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
    if (canAuth != BiometricManager.BIOMETRIC_SUCCESS) {
      lockStatusText.text = "No screen lock enrolled on this device. Tap Unlock to continue."
      return
    }

    val executor = ContextCompat.getMainExecutor(this)
    val prompt =
      BiometricPrompt(
        this,
        executor,
        object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
            super.onAuthenticationSucceeded(result)
            unlockApp()
          }

          override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
            super.onAuthenticationError(errorCode, errString)
            lockStatusText.text = "Locked: $errString. Tap Unlock to try again."
          }
        },
      )

    val promptInfo =
      BiometricPrompt.PromptInfo.Builder()
        .setTitle("Unlock MedCompanion")
        .setSubtitle("Confirm your identity to access your medications")
        .setAllowedAuthenticators(BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
        .build()

    prompt.authenticate(promptInfo)
  }

  fun startVoiceRecognition(fieldId: String) {
    runOnUiThread {
      if (isVoiceListening) {
        return@runOnUiThread
      }
      if (!SpeechRecognizer.isRecognitionAvailable(this)) {
        deliverVoiceError(fieldId, "Voice recognition is not available on this device")
        return@runOnUiThread
      }
      if (
        ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) !=
          PackageManager.PERMISSION_GRANTED
      ) {
        pendingVoiceFieldId = fieldId
        audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        return@runOnUiThread
      }
      beginSpeechRecognizer(fieldId)
    }
  }

  private fun beginSpeechRecognizer(fieldId: String) {
    releaseSpeechRecognizer()
    isVoiceListening = true
    pendingVoiceFieldId = fieldId
    voicePartialText.text = "Speak clearly now"
    voiceOverlay.visibility = View.VISIBLE

    val recognizer = SpeechRecognizer.createSpeechRecognizer(this)
    speechRecognizer = recognizer

    recognizer.setRecognitionListener(
      object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}

        override fun onPartialResults(partialResults: Bundle?) {
          val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
          val partial = matches?.firstOrNull()
          if (!partial.isNullOrBlank()) {
            voicePartialText.text = partial
          }
        }

        override fun onResults(results: Bundle?) {
          val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
          val text = matches?.firstOrNull().orEmpty()
          pendingVoiceFieldId = null
          voiceOverlay.visibility = View.GONE
          releaseSpeechRecognizer()
          if (text.isNotBlank()) {
            deliverVoiceResult(fieldId, text)
          } else {
            deliverVoiceError(fieldId, "Didn't catch that, please try again")
          }
        }

        override fun onError(error: Int) {
          Log.d("Voice", "SpeechRecognizer.onError code=$error")
          pendingVoiceFieldId = null
          voiceOverlay.visibility = View.GONE
          releaseSpeechRecognizer()
          val msg =
            when (error) {
              SpeechRecognizer.ERROR_NETWORK,
              SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> "No internet for voice recognition"
              SpeechRecognizer.ERROR_NO_MATCH,
              SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "Didn't catch that, please try again"
              SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission needed"
              SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> "Voice is busy, try again"
              SpeechRecognizer.ERROR_CLIENT,
              SpeechRecognizer.ERROR_SERVER,
              SpeechRecognizer.ERROR_AUDIO -> "Voice service error (code $error)"
              else -> "Voice service error (code $error)"
            }
          deliverVoiceError(fieldId, msg)
        }

        override fun onEvent(eventType: Int, params: Bundle?) {}
      },
    )

    val intent =
      Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
        putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
      }
    recognizer.startListening(intent)
  }

  private fun releaseSpeechRecognizer() {
    isVoiceListening = false
    runCatching { speechRecognizer?.destroy() }
    speechRecognizer = null
  }

  private fun deliverVoiceResult(fieldId: String, text: String) {
    val qField = JSONObject.quote(fieldId)
    val qText = JSONObject.quote(text)
    webView.evaluateJavascript("window.onVoiceResult && window.onVoiceResult($qField, $qText)", null)
  }

  private fun deliverVoiceError(fieldId: String, message: String) {
    val qField = JSONObject.quote(fieldId)
    val qMsg = JSONObject.quote(message)
    webView.evaluateJavascript("window.onVoiceError && window.onVoiceError($qField, $qMsg)", null)
  }

  private fun flushPendingLogsToWeb() {
    if (!isPageLoaded) return
    if (!ReminderStore.hasPendingLogs(this)) return
    val logsJson = ReminderStore.getPendingLogsJson(this)
    webView.evaluateJavascript("window.onNativeLogs && window.onNativeLogs($logsJson)", null)
  }

  private fun hasActiveInternet(): Boolean {
    val network = connectivityManager.activeNetwork ?: return false
    val caps = connectivityManager.getNetworkCapabilities(network) ?: return false
    return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
  }

  private fun updateOfflineBanner(isOnline: Boolean) {
    offlineBanner.visibility = if (isOnline) View.GONE else View.VISIBLE
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun createConfiguredWebView(): WebView {
    val assetLoader =
      WebViewAssetLoader.Builder()
        .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
        .build()

    return WebView(this).apply {
      settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        @Suppress("DEPRECATION")
        databaseEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        mediaPlaybackRequiresUserGesture = false
        textZoom = 100
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
      }

      webViewClient =
        object : WebViewClient() {
          override fun shouldInterceptRequest(
            view: WebView,
            request: WebResourceRequest,
          ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

          override fun shouldOverrideUrlLoading(
            view: WebView,
            request: WebResourceRequest,
          ): Boolean = request.url.host != ASSET_HOST

          override fun onPageFinished(view: WebView, url: String) {
            super.onPageFinished(view, url)
            isPageLoaded = true
            updateContentVisibility()
            flushPendingLogsToWeb()
            val route = pendingOpenRoute
            if (!route.isNullOrBlank()) {
              pendingOpenRoute = null
              val quoted = JSONObject.quote("#/$route")
              view.evaluateJavascript("window.location.hash = $quoted", null)
            }
          }
        }

      addJavascriptInterface(nativeBridge, NativeBridge.INTERFACE_NAME)
    }
  }

  companion object {
    const val EXTRA_OPEN_ROUTE = "openRoute"
    private const val ASSET_HOST = "appassets.androidplatform.net"
    private const val ENTRY_URL = "https://$ASSET_HOST/assets/web/index.html"
    private const val LOCK_TIMEOUT_MS = 60_000L
  }
}
