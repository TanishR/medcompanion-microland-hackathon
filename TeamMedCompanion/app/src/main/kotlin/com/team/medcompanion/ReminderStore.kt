package com.team.medcompanion

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

data class StoredReminder(
  val medicineId: String,
  val name: String,
  val dosage: String,
  val time: String,
  val stockCount: Int,
  val refillThreshold: Int,
)

/**
 * Offline persistence for scheduled reminders and pending dose logs.
 */
object ReminderStore {

  private const val PREFS_NAME = "medcompanion_reminders"
  private const val KEY_REMINDERS = "reminders_json"
  private const val KEY_PENDING_LOGS = "pending_logs_json"
  private const val KEY_REFILL_TIME = "refill_time"
  private const val KEY_REFILL_ENABLED = "refill_enabled"

  @Synchronized
  fun saveRefillSettings(context: Context, time: String, enabled: Boolean) {
    val cleanTime = if (time.matches(Regex("^\\d{2}:\\d{2}$"))) time else "09:00"
    context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_REFILL_TIME, cleanTime)
      .putBoolean(KEY_REFILL_ENABLED, enabled)
      .apply()
  }

  @Synchronized
  fun getRefillSettings(context: Context): Pair<String, Boolean> {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val time = prefs.getString(KEY_REFILL_TIME, "09:00") ?: "09:00"
    val enabled = prefs.getBoolean(KEY_REFILL_ENABLED, true)
    return time to enabled
  }

  @Synchronized
  fun saveReminders(context: Context, jsonString: String): List<StoredReminder> {
    val parsed = parseReminders(jsonString)
    context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_REMINDERS, jsonString)
      .apply()
    return parsed
  }

  @Synchronized
  fun getReminders(context: Context): List<StoredReminder> {
    val raw =
      context
        .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        .getString(KEY_REMINDERS, "[]")
        ?: "[]"
    return parseReminders(raw)
  }

  @Synchronized
  fun enqueuePendingLog(
    context: Context,
    medicineId: String,
    scheduledAt: String,
    status: String,
    loggedAt: String,
  ) {
    val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    val raw = prefs.getString(KEY_PENDING_LOGS, "[]") ?: "[]"
    val array = runCatching { JSONArray(raw) }.getOrElse { JSONArray() }
    val item =
      JSONObject().apply {
        put("medicineId", medicineId)
        put("scheduledAt", scheduledAt)
        put("status", status)
        put("loggedAt", loggedAt)
      }
    array.put(item)
    prefs.edit().putString(KEY_PENDING_LOGS, array.toString()).apply()
  }

  @Synchronized
  fun getPendingLogsJson(context: Context): String {
    return context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .getString(KEY_PENDING_LOGS, "[]")
      ?: "[]"
  }

  @Synchronized
  fun hasPendingLogs(context: Context): Boolean {
    val raw = getPendingLogsJson(context)
    return runCatching { JSONArray(raw).length() > 0 }.getOrDefault(false)
  }

  @Synchronized
  fun clearPendingLogs(context: Context) {
    context
      .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(KEY_PENDING_LOGS, "[]")
      .apply()
  }

  private fun parseReminders(jsonString: String): List<StoredReminder> {
    val list = mutableListOf<StoredReminder>()
    val array = runCatching { JSONArray(jsonString) }.getOrElse { return emptyList() }
    for (i in 0 until array.length()) {
      val obj = array.optJSONObject(i) ?: continue
      val medicineId = obj.optString("medicineId")
      val name = obj.optString("name")
      val dosage = obj.optString("dosage")
      val time = obj.optString("time")
      if (medicineId.isBlank() || name.isBlank() || time.isBlank()) continue
      list.add(
        StoredReminder(
          medicineId = medicineId,
          name = name,
          dosage = dosage,
          time = time,
          stockCount = obj.optInt("stockCount", 0),
          refillThreshold = obj.optInt("refillThreshold", 0),
        ),
      )
    }
    return list
  }
}
