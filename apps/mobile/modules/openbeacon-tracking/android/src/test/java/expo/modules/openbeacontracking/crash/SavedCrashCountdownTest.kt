package expo.modules.openbeacontracking.crash

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import expo.modules.openbeacontracking.drives.CrashCountdown
import expo.modules.openbeacontracking.drives.CrashSuspicion
import expo.modules.openbeacontracking.keys.KeystoreSealer
import javax.crypto.KeyGenerator
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SavedCrashCountdownTest {
  private val prefs =
    ApplicationProvider.getApplicationContext<Context>().getSharedPreferences("crash-countdown-test", Context.MODE_PRIVATE).also {
      it.edit().clear().commit()
    }
  private val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
  private var keystoreFailing = false
  private val counting = CrashCountdown.start(CrashSuspicion(1_795_594_440_000L, 51.5, -0.1, 20.0), test = false, nowMillis = 1_795_594_441_000L)

  private fun saved() =
    SavedCrashCountdown(
      prefs,
      KeystoreSealer(
        "alias",
        findKey = { if (keystoreFailing) throw IllegalStateException("Keystore is busy.") else key },
        generateKey = { key },
      ),
    )

  @Test
  fun aCountdownComesBackAfterTheAppIsClosed() {
    saved().save(counting)

    assertEquals(RestoredCrashCountdown.Readable(counting, alertId = null), saved().restore())
  }

  @Test
  fun aCountdownThatCantBeReadIsForgottenSoItCanNeverSendLater() {
    saved().save(counting)
    keystoreFailing = true

    assertEquals(RestoredCrashCountdown.Unreadable(alertQueued = false), saved().restore())

    keystoreFailing = false
    assertEquals(RestoredCrashCountdown.Nothing, saved().restore())
  }

  @Test
  fun aSentAlertThatCantBeReadSaysTheAlertWasAlreadyQueued() {
    val sent = counting.sendNow()
    saved().apply {
      setAlertId("alert-1")
      save(sent)
    }
    keystoreFailing = true

    assertEquals(RestoredCrashCountdown.Unreadable(alertQueued = true), saved().restore())

    keystoreFailing = false
    assertEquals(RestoredCrashCountdown.Nothing, saved().restore())
  }

  @Test
  fun clearingForgetsACountdownThatWasNeverRestored() {
    saved().save(counting)

    saved().clear()

    assertEquals(RestoredCrashCountdown.Nothing, saved().restore())
  }

  @Test
  fun aCountdownThatFailedToSaveIsSavedOnTheNextTick() {
    val countdown = saved()
    keystoreFailing = true
    countdown.save(counting)
    keystoreFailing = false
    assertEquals(RestoredCrashCountdown.Nothing, saved().restore())

    countdown.save(counting)

    assertEquals(RestoredCrashCountdown.Readable(counting, alertId = null), saved().restore())
  }

  @Test
  fun testCountdownsAreNotBroughtBack() {
    saved().save(CrashCountdown.start(counting.suspicion, test = true, nowMillis = counting.startedMillis))

    assertEquals(RestoredCrashCountdown.Nothing, saved().restore())
  }
}
