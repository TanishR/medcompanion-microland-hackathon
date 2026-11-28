package com.team.medcompanion

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Build
import android.util.Log
import android.webkit.JavascriptInterface
import android.widget.Toast
import androidx.biometric.BiometricManager

/**
 * Bridge exposed to the WebView as `window.Native`.
 */
class NativeBridge(
  private val activity: MainActivity,
) {

  private val prefs = activity.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  @JavascriptInterface
  fun isNative(): Boolean = true

  @JavascriptInterface
  fun setTheme(mode: String) {
    val normalized = if (mode == "dark") "dark" else "light"
    prefs.edit().putString(KEY_THEME, normalized).apply()
    activity.runOnUiThread { activity.applySystemBarTheme(normalized) }
  }

  @JavascriptInterface
  fun getTheme(): String = prefs.getString(KEY_THEME, "light") ?: "light"

  @JavascriptInterface
  fun getLockEnabled(): Boolean = prefs.getBoolean(KEY_LOCK_ENABLED, true)

  @JavascriptInterface
  fun setLockEnabled(enabled: Boolean) {
    prefs.edit().putBoolean(KEY_LOCK_ENABLED, enabled).apply()
  }

  @JavascriptInterface
  fun syncReminders(jsonString: String) {
    ReminderScheduler.syncReminders(activity.applicationContext, jsonString)
  }

  @JavascriptInterface
  fun setRefillSettings(time: String, enabled: Boolean) {
    ReminderScheduler.setRefillSettings(activity.applicationContext, time, enabled)
  }

  @JavascriptInterface
  fun isDebugBuild(): Boolean =
    (activity.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0

  @JavascriptInterface
  fun testRefillNotification() {
    if (!isDebugBuild()) return
    val intent =
      Intent(activity.applicationContext, AlarmReceiver::class.java).apply {
        action = AlarmReceiver.ACTION_REFILL_ALARM
        putExtra(AlarmReceiver.EXTRA_TEST_ONLY, true)
      }
    activity.applicationContext.sendBroadcast(intent)
  }

  @JavascriptInterface
  fun getPendingLogs(): String =
    ReminderStore.getPendingLogsJson(activity.applicationContext)

  @JavascriptInterface
  fun ackNativeLogs() {
    ReminderStore.clearPendingLogs(activity.applicationContext)
  }

  @JavascriptInterface
  fun startVoice(fieldId: String) {
    activity.runOnUiThread { activity.startVoiceRecognition(fieldId) }
  }

  @JavascriptInterface
  fun getPlatformInfo(): String =
    "Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})"

  @JavascriptInterface
  fun isBiometricAvailable(): Boolean {
    val manager = BiometricManager.from(activity)
    val result =
      manager.canAuthenticate(
        BiometricManager.Authenticators.BIOMETRIC_STRONG or
          BiometricManager.Authenticators.DEVICE_CREDENTIAL,
      )
    return result == BiometricManager.BIOMETRIC_SUCCESS
  }

  @JavascriptInterface
  fun showToast(message: String) {
    activity.runOnUiThread {
      Toast.makeText(activity, message, Toast.LENGTH_SHORT).show()
    }
  }

  companion object {
    const val INTERFACE_NAME = "Native"
    const val PREFS_NAME = "medcompanion_prefs"
    const val KEY_THEME = "theme_mode"
    const val KEY_LOCK_ENABLED = "caregiver_lock_enabled"
    private const val TAG = "NativeBridge"
  }
}
