package com.team.medcompanion

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat

/**
 * Handles Taken / Snooze 10 min / Skip notification action buttons offline.
 */
class DoseActionReceiver : BroadcastReceiver() {

  override fun onReceive(context: Context, intent: Intent) {
    val medicineId = intent.getStringExtra(ReminderScheduler.EXTRA_MEDICINE_ID) ?: return
    val name = intent.getStringExtra(ReminderScheduler.EXTRA_NAME) ?: "Medication"
    val dosage = intent.getStringExtra(ReminderScheduler.EXTRA_DOSAGE) ?: ""
    val scheduledAt = intent.getStringExtra(ReminderScheduler.EXTRA_SCHEDULED_AT) ?: return
    val notifId = intent.getIntExtra(EXTRA_NOTIF_ID, 0)

    if (notifId != 0) {
      NotificationManagerCompat.from(context).cancel(notifId)
    }

    ReminderScheduler.cancelMissedDoseWork(context, medicineId, scheduledAt)

    val status =
      when (intent.action) {
        ACTION_TAKEN -> "taken"
        ACTION_SNOOZE -> "snoozed"
        ACTION_SKIP -> "skipped"
        else -> return
      }

    ReminderStore.enqueuePendingLog(
      context = context,
      medicineId = medicineId,
      scheduledAt = scheduledAt,
      status = status,
      loggedAt = ReminderScheduler.nowIso(),
    )

    if (intent.action == ACTION_SNOOZE) {
      ReminderScheduler.scheduleSnoozeAlarm(context, medicineId, name, dosage, scheduledAt)
    }
  }

  companion object {
    const val ACTION_TAKEN = "com.team.medcompanion.ACTION_TAKEN"
    const val ACTION_SNOOZE = "com.team.medcompanion.ACTION_SNOOZE"
    const val ACTION_SKIP = "com.team.medcompanion.ACTION_SKIP"
    const val EXTRA_NOTIF_ID = "notifId"
  }
}
