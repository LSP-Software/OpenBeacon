package expo.modules.openbeacontracking.crash

import android.content.SharedPreferences
import android.util.Log
import expo.modules.openbeacontracking.drives.CrashCountdown
import expo.modules.openbeacontracking.drives.CrashCountdownPhase
import expo.modules.openbeacontracking.keys.KeystoreSealer

sealed interface RestoredCrashCountdown {
  data object Nothing : RestoredCrashCountdown

  data class Readable(
    val countdown: CrashCountdown,
    val alertId: String?,
  ) : RestoredCrashCountdown

  data class Unreadable(
    val alertQueued: Boolean,
  ) : RestoredCrashCountdown
}

class SavedCrashCountdown(
  private val prefs: SharedPreferences,
  private val sealer: KeystoreSealer,
) {
  private var sealedState: String? = null

  fun restore(): RestoredCrashCountdown {
    val sealed = prefs.getString(COUNTDOWN_KEY, null) ?: return RestoredCrashCountdown.Nothing
    val alertId = prefs.getString(ALERT_KEY, null)
    val countdown =
      try {
        CrashCountdown.restore(sealer.open(sealed))
      } catch (error: Exception) {
        Log.w(TAG, "Couldn't read the saved crash countdown.", error)
        null
      }
    if (countdown == null) {
      clear()
      return RestoredCrashCountdown.Unreadable(alertQueued = alertId != null)
    }
    val restorable =
      !countdown.test &&
        (countdown.phase == CrashCountdownPhase.COUNTING || (countdown.phase == CrashCountdownPhase.SENT && alertId != null))
    if (!restorable) {
      clear()
      return RestoredCrashCountdown.Nothing
    }
    sealedState = countdown.save()
    return RestoredCrashCountdown.Readable(countdown, alertId)
  }

  fun save(countdown: CrashCountdown) {
    val state = countdown.save()
    if (state == sealedState) return
    try {
      check(prefs.edit().putString(COUNTDOWN_KEY, sealer.seal(state)).commit())
      sealedState = state
    } catch (error: Exception) {
      Log.w(TAG, "Couldn't save the crash countdown, so it won't survive the app being closed.", error)
      forgetCountdown()
    }
  }

  fun forgetCountdown() {
    sealedState = null
    prefs.edit().remove(COUNTDOWN_KEY).commit()
  }

  fun setAlertId(alertId: String?) {
    prefs.edit().apply { if (alertId == null) remove(ALERT_KEY) else putString(ALERT_KEY, alertId) }.commit()
  }

  fun clear() {
    sealedState = null
    prefs.edit().remove(COUNTDOWN_KEY).remove(ALERT_KEY).commit()
  }

  companion object {
    private const val TAG = "CrashCountdown"
    private const val COUNTDOWN_KEY = "countdown"
    private const val ALERT_KEY = "alertId"
  }
}
