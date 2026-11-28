package com.team.medcompanion

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Reschedules all saved medication alarms and daily refill alerts after device reboot.
 */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
      ReminderScheduler.rescheduleAll(context)
    }
  }
}
