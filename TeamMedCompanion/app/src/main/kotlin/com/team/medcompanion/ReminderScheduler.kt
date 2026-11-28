package com.team.medcompanion

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.os.Build
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Schedules exact daily medication alarms, 10-minute snooze alarms,
 * 30-minute missed-dose WorkManager checks, and daily 9 AM refill reminders.
 */
object ReminderScheduler {

  const val CHANNEL_DOSES = "doses"
  const val CHANNEL_REFILLS = "refills"
  private const val REFILL_REQUEST_CODE = 900_001

  fun ensureChannels(context: Context) {
    val nm = context.getSystemService(NotificationManager::class.java)
    if (nm.getNotificationChannel(CHANNEL_DOSES) == null) {
      nm.createNotificationChannel(
        NotificationChannel(
          CHANNEL_DOSES,
          "Medication Doses",
          NotificationManager.IMPORTANCE_HIGH,
        ).apply {
          description = "Reminders for scheduled medication doses"
        },
      )
    }
    if (nm.getNotificationChannel(CHANNEL_REFILLS) == null) {
      nm.createNotificationChannel(
        NotificationChannel(
          CHANNEL_REFILLS,
          "Refill Alerts",
          NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
          description = "Daily alerts when medication stock is low"
        },
      )
    }
  }

  fun syncReminders(context: Context, jsonString: String) {
    ensureChannels(context)
    val previous = ReminderStore.getReminders(context)
    cancelAllDoseAlarms(context, previous)

    val updated = ReminderStore.saveReminders(context, jsonString)
    for (reminder in updated) {
      scheduleNextDoseAlarm(context, reminder, forceTomorrow = false)
    }
    scheduleDailyRefillAlarm(context, forceTomorrow = false)
  }

  fun rescheduleAll(context: Context) {
    ensureChannels(context)
    val reminders = ReminderStore.getReminders(context)
    for (reminder in reminders) {
      scheduleNextDoseAlarm(context, reminder, forceTomorrow = false)
    }
    scheduleDailyRefillAlarm(context, forceTomorrow = false)
  }

  fun scheduleNextDoseAlarm(
    context: Context,
    reminder: StoredReminder,
    forceTomorrow: Boolean,
  ) {
    val parts = reminder.time.split(":")
    if (parts.size != 2) return
    val hour = parts[0].toIntOrNull() ?: return
    val minute = parts[1].toIntOrNull() ?: return

    val now = Calendar.getInstance()
    val target =
      Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, hour)
        set(Calendar.MINUTE, minute)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
        if (forceTomorrow || !after(now)) {
          add(Calendar.DAY_OF_YEAR, 1)
        }
      }

    val intent =
      Intent(context, AlarmReceiver::class.java).apply {
        action = AlarmReceiver.ACTION_DOSE_ALARM
        putExtra(EXTRA_MEDICINE_ID, reminder.medicineId)
        putExtra(EXTRA_NAME, reminder.name)
        putExtra(EXTRA_DOSAGE, reminder.dosage)
        putExtra(EXTRA_TIME, reminder.time)
        putExtra(EXTRA_IS_SNOOZE, false)
      }

    val requestCode = doseRequestCode(reminder.medicineId, reminder.time)
    val pi =
      PendingIntent.getBroadcast(
        context,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    setExactAlarm(context, target.timeInMillis, pi)
  }

  fun scheduleSnoozeAlarm(
    context: Context,
    medicineId: String,
    name: String,
    dosage: String,
    scheduledAt: String,
  ) {
    val triggerAt = System.currentTimeMillis() + 10 * 60_000L
    val timePart = scheduledAt.substringAfter("T", "08:00")
    val intent =
      Intent(context, AlarmReceiver::class.java).apply {
        action = AlarmReceiver.ACTION_DOSE_ALARM
        putExtra(EXTRA_MEDICINE_ID, medicineId)
        putExtra(EXTRA_NAME, name)
        putExtra(EXTRA_DOSAGE, dosage)
        putExtra(EXTRA_TIME, timePart)
        putExtra(EXTRA_SCHEDULED_AT, scheduledAt)
        putExtra(EXTRA_IS_SNOOZE, true)
      }

    val requestCode = ("snooze_${medicineId}_$scheduledAt").hashCode()
    val pi =
      PendingIntent.getBroadcast(
        context,
        requestCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    setExactAlarm(context, triggerAt, pi)
  }

  fun scheduleMissedDoseWork(
    context: Context,
    medicineId: String,
    name: String,
    dosage: String,
    scheduledAt: String,
  ) {
    val input =
      Data.Builder()
        .putString(EXTRA_MEDICINE_ID, medicineId)
        .putString(EXTRA_NAME, name)
        .putString(EXTRA_DOSAGE, dosage)
        .putString(EXTRA_SCHEDULED_AT, scheduledAt)
        .build()

    val isDebug = (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0
    val delayMinutes = if (isDebug) 7L else 30L

    val request =
      OneTimeWorkRequestBuilder<MissedDoseWorker>()
        .setInitialDelay(delayMinutes, TimeUnit.MINUTES)
        .setInputData(input)
        .build()

    WorkManager.getInstance(context)
      .enqueueUniqueWork(missedWorkName(medicineId, scheduledAt), ExistingWorkPolicy.REPLACE, request)
  }

  fun cancelMissedDoseWork(context: Context, medicineId: String, scheduledAt: String) {
    WorkManager.getInstance(context).cancelUniqueWork(missedWorkName(medicineId, scheduledAt))
  }

  fun setRefillSettings(context: Context, time: String, enabled: Boolean) {
    ensureChannels(context)
    ReminderStore.saveRefillSettings(context, time, enabled)
    scheduleDailyRefillAlarm(context, forceTomorrow = false)
  }

  fun scheduleDailyRefillAlarm(context: Context, forceTomorrow: Boolean) {
    val am = context.getSystemService(AlarmManager::class.java)
    val cancelIntent =
      Intent(context, AlarmReceiver::class.java).apply {
        action = AlarmReceiver.ACTION_REFILL_ALARM
      }
    val existingPi =
      PendingIntent.getBroadcast(
        context,
        REFILL_REQUEST_CODE,
        cancelIntent,
        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
      )
    if (existingPi != null) {
      am.cancel(existingPi)
      existingPi.cancel()
    }

    val (savedTime, enabled) = ReminderStore.getRefillSettings(context)
    if (!enabled) return

    val parts = savedTime.split(":")
    val hour = parts.getOrNull(0)?.toIntOrNull() ?: 9
    val minute = parts.getOrNull(1)?.toIntOrNull() ?: 0

    val now = Calendar.getInstance()
    val target =
      Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, hour)
        set(Calendar.MINUTE, minute)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
        if (forceTomorrow || !after(now)) {
          add(Calendar.DAY_OF_YEAR, 1)
        }
      }

    val intent =
      Intent(context, AlarmReceiver::class.java).apply {
        action = AlarmReceiver.ACTION_REFILL_ALARM
      }
    val pi =
      PendingIntent.getBroadcast(
        context,
        REFILL_REQUEST_CODE,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    setExactAlarm(context, target.timeInMillis, pi)
  }

  fun todayScheduledAt(timeHHmm: String): String {
    val dateStr = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
    return "${dateStr}T$timeHHmm"
  }

  fun nowIso(): String =
    SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).format(Date())

  private fun cancelAllDoseAlarms(context: Context, reminders: List<StoredReminder>) {
    val am = context.getSystemService(AlarmManager::class.java)
    for (reminder in reminders) {
      val intent =
        Intent(context, AlarmReceiver::class.java).apply {
          action = AlarmReceiver.ACTION_DOSE_ALARM
        }
      val pi =
        PendingIntent.getBroadcast(
          context,
          doseRequestCode(reminder.medicineId, reminder.time),
          intent,
          PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
        )
      if (pi != null) {
        am.cancel(pi)
        pi.cancel()
      }
    }
  }

  private fun setExactAlarm(context: Context, triggerAtMillis: Long, pendingIntent: PendingIntent) {
    val am = context.getSystemService(AlarmManager::class.java)
    val canExact =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) am.canScheduleExactAlarms() else true
    if (canExact) {
      am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pendingIntent)
    } else {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMillis, pendingIntent)
    }
  }

  private fun doseRequestCode(medicineId: String, time: String): Int =
    ("dose_${medicineId}_$time").hashCode()

  private fun missedWorkName(medicineId: String, scheduledAt: String): String =
    "missed_${medicineId}_$scheduledAt"

  const val EXTRA_MEDICINE_ID = "medicineId"
  const val EXTRA_NAME = "name"
  const val EXTRA_DOSAGE = "dosage"
  const val EXTRA_TIME = "time"
  const val EXTRA_SCHEDULED_AT = "scheduledAt"
  const val EXTRA_IS_SNOOZE = "isSnooze"
}
