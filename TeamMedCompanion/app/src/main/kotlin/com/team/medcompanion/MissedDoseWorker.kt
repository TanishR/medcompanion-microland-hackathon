package com.team.medcompanion

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.Worker
import androidx.work.WorkerParameters

/**
 * Fires 30 minutes after a dose notification if no action was taken.
 */
class MissedDoseWorker(
  context: Context,
  params: WorkerParameters,
) : Worker(context, params) {

  override fun doWork(): Result {
    val medicineId = inputData.getString(ReminderScheduler.EXTRA_MEDICINE_ID) ?: return Result.failure()
    val name = inputData.getString(ReminderScheduler.EXTRA_NAME) ?: "Medication"
    val dosage = inputData.getString(ReminderScheduler.EXTRA_DOSAGE) ?: ""
    val scheduledAt = inputData.getString(ReminderScheduler.EXTRA_SCHEDULED_AT) ?: return Result.failure()

    ReminderScheduler.ensureChannels(applicationContext)

    ReminderStore.enqueuePendingLog(
      context = applicationContext,
      medicineId = medicineId,
      scheduledAt = scheduledAt,
      status = "missed",
      loggedAt = ReminderScheduler.nowIso(),
    )

    val canNotify =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        ContextCompat.checkSelfPermission(
          applicationContext,
          Manifest.permission.POST_NOTIFICATIONS,
        ) == PackageManager.PERMISSION_GRANTED

    if (canNotify) {
      val notifId = ("missed_${medicineId}_$scheduledAt").hashCode()
      val openIntent =
        PendingIntent.getActivity(
          applicationContext,
          notifId,
          Intent(applicationContext, MainActivity::class.java),
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

      val text =
        if (dosage.isNotBlank()) "Missed dose: $name ($dosage)" else "Missed dose: $name"
      val notification =
        NotificationCompat.Builder(applicationContext, ReminderScheduler.CHANNEL_DOSES)
          .setSmallIcon(R.mipmap.ic_launcher)
          .setContentTitle("Missed Dose")
          .setContentText(text)
          .setPriority(NotificationCompat.PRIORITY_HIGH)
          .setAutoCancel(true)
          .setContentIntent(openIntent)
          .build()

      NotificationManagerCompat.from(applicationContext).notify(notifId, notification)
    }

    return Result.success()
  }
}
