package com.team.medcompanion

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

/**
 * Handles scheduled daily dose alarms, snoozed dose alarms, and daily 9 AM refill alerts.
 */
class AlarmReceiver : BroadcastReceiver() {

  override fun onReceive(context: Context, intent: Intent) {
    ReminderScheduler.ensureChannels(context)
    when (intent.action) {
      ACTION_DOSE_ALARM -> handleDoseAlarm(context, intent)
      ACTION_REFILL_ALARM -> handleRefillAlarm(context, intent)
    }
  }

  private fun handleDoseAlarm(context: Context, intent: Intent) {
    val medicineId = intent.getStringExtra(ReminderScheduler.EXTRA_MEDICINE_ID) ?: return
    val name = intent.getStringExtra(ReminderScheduler.EXTRA_NAME) ?: "Medication"
    val dosage = intent.getStringExtra(ReminderScheduler.EXTRA_DOSAGE) ?: ""
    val time = intent.getStringExtra(ReminderScheduler.EXTRA_TIME) ?: "08:00"
    val isSnooze = intent.getBooleanExtra(ReminderScheduler.EXTRA_IS_SNOOZE, false)
    val scheduledAt =
      intent.getStringExtra(ReminderScheduler.EXTRA_SCHEDULED_AT)
        ?: ReminderScheduler.todayScheduledAt(time)

    val notifId = ("notif_${medicineId}_$scheduledAt").hashCode()

    val openIntent =
      PendingIntent.getActivity(
        context,
        notifId,
        Intent(context, MainActivity::class.java).apply {
          flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

    val takenPi = actionIntent(context, DoseActionReceiver.ACTION_TAKEN, medicineId, name, dosage, scheduledAt, notifId, 1)
    val snoozePi = actionIntent(context, DoseActionReceiver.ACTION_SNOOZE, medicineId, name, dosage, scheduledAt, notifId, 2)
    val skipPi = actionIntent(context, DoseActionReceiver.ACTION_SKIP, medicineId, name, dosage, scheduledAt, notifId, 3)

    val bodyText = if (dosage.isNotBlank()) "$dosage — Scheduled for $time" else "Scheduled for $time"
    val notification =
      NotificationCompat.Builder(context, ReminderScheduler.CHANNEL_DOSES)
        .setSmallIcon(R.mipmap.ic_launcher)
        .setContentTitle("Time for $name")
        .setContentText(bodyText)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setAutoCancel(true)
        .setContentIntent(openIntent)
        .addAction(0, "Taken", takenPi)
        .addAction(0, "Snooze 10 min", snoozePi)
        .addAction(0, "Skip", skipPi)
        .build()

    notifyIfPermitted(context, notifId, notification)

    // Schedule 30-minute missed-dose check
    ReminderScheduler.scheduleMissedDoseWork(context, medicineId, name, dosage, scheduledAt)

    // Reschedule tomorrow's repeating daily alarm if this wasn't a snooze re-fire
    if (!isSnooze) {
      val stored =
        ReminderStore.getReminders(context).firstOrNull {
          it.medicineId == medicineId && it.time == time
        } ?: StoredReminder(medicineId, name, dosage, time, 0, 0)
      ReminderScheduler.scheduleNextDoseAlarm(context, stored, forceTomorrow = true)
    }
  }

  private fun handleRefillAlarm(context: Context, intent: Intent) {
    val lowStock =
      ReminderStore.getReminders(context)
        .distinctBy { it.medicineId }
        .filter { it.stockCount <= it.refillThreshold }

    if (lowStock.isNotEmpty()) {
      val names = lowStock.joinToString(", ") { "${it.name}: ${it.stockCount} left" }
      val openIntent =
        PendingIntent.getActivity(
          context,
          REFILL_NOTIF_ID,
          Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(MainActivity.EXTRA_OPEN_ROUTE, "medicines?filter=low")
          },
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
      val notification =
        NotificationCompat.Builder(context, ReminderScheduler.CHANNEL_DOSES)
          .setSmallIcon(R.mipmap.ic_launcher)
          .setContentTitle("Refill needed")
          .setContentText(names)
          .setStyle(NotificationCompat.BigTextStyle().bigText(names))
          .setPriority(NotificationCompat.PRIORITY_HIGH)
          .setAutoCancel(true)
          .setContentIntent(openIntent)
          .build()
      notifyIfPermitted(context, REFILL_NOTIF_ID, notification)
    }

    if (!intent.getBooleanExtra(EXTRA_TEST_ONLY, false)) {
      ReminderScheduler.scheduleDailyRefillAlarm(context, forceTomorrow = true)
    }
  }

  private fun actionIntent(
    context: Context,
    action: String,
    medicineId: String,
    name: String,
    dosage: String,
    scheduledAt: String,
    notifId: Int,
    salt: Int,
  ): PendingIntent {
    val intent =
      Intent(context, DoseActionReceiver::class.java).apply {
        this.action = action
        putExtra(ReminderScheduler.EXTRA_MEDICINE_ID, medicineId)
        putExtra(ReminderScheduler.EXTRA_NAME, name)
        putExtra(ReminderScheduler.EXTRA_DOSAGE, dosage)
        putExtra(ReminderScheduler.EXTRA_SCHEDULED_AT, scheduledAt)
        putExtra(DoseActionReceiver.EXTRA_NOTIF_ID, notifId)
      }
    val reqCode = ("${action}_${medicineId}_${scheduledAt}_$salt").hashCode()
    return PendingIntent.getBroadcast(
      context,
      reqCode,
      intent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
  }

  private fun notifyIfPermitted(
    context: Context,
    notifId: Int,
    notification: android.app.Notification,
  ) {
    if (
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) !=
          PackageManager.PERMISSION_GRANTED
    ) {
      return
    }
    NotificationManagerCompat.from(context).notify(notifId, notification)
  }

  companion object {
    const val ACTION_DOSE_ALARM = "com.team.medcompanion.ACTION_DOSE_ALARM"
    const val ACTION_REFILL_ALARM = "com.team.medcompanion.ACTION_REFILL_ALARM"
    const val EXTRA_TEST_ONLY = "testOnly"
    private const val REFILL_NOTIF_ID = 900_002
  }
}
