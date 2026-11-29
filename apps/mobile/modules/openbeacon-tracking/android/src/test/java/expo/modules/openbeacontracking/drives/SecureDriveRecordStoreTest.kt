package expo.modules.openbeacontracking.drives

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import expo.modules.openbeacontracking.crypto.DrivePosition
import expo.modules.openbeacontracking.crypto.DriveRecord
import expo.modules.openbeacontracking.crypto.DrivingEventType
import expo.modules.openbeacontracking.keys.KeystoreSealer
import java.io.File
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class SecureDriveRecordStoreTest {
  private val directory = ApplicationProvider.getApplicationContext<Context>().noBackupFilesDir
  private val file = File(directory, "drive-records-test").also { it.delete() }
  private val key = newKey()
  private val endTime = 1_795_594_440_000L
  private var keystoreFailing = false

  init {
    setAside().forEach { it.delete() }
  }

  private fun newKey() = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

  private fun setAside() = directory.listFiles { it.name.startsWith("drive-records-test.unreadable") }.orEmpty().sortedBy { it.name }

  private fun store(sealedWith: SecretKey = key) =
    SecureDriveRecordStore(
      file,
      KeystoreSealer(
        "alias",
        findKey = { if (keystoreFailing) throw IllegalStateException("Keystore is busy.") else sealedWith },
        generateKey = { sealedWith },
      ),
      nowMillis = { endTime + 60_000 },
    )

  private fun record(id: Char) =
    DriveRecord(
      driveId = id.toString().repeat(32),
      start = DrivePosition(endTime - 600_000, 51.5, -0.1),
      end = DrivePosition(endTime, 51.51, -0.12),
      distanceMeters = 5_000.0,
      checkedDistanceMeters = 5_000.0,
      durationSeconds = 600.0,
      topSpeed = 20.0,
      averageSpeed = 8.0,
      utcOffsetMinutes = 0,
      counts = DrivingEventType.entries.associateWith { 0 },
      passenger = false,
      speedLimitsChecked = false,
      tellGroup = true,
      events = emptyList(),
    )

  @Test
  fun recordsThatCanNoLongerBeOpenedAreSetAsideInsteadOfOverwritten() {
    store().save("owner", record('a'))
    store().save("owner", record('b'))
    val saved = file.readBytes()
    val replacedKey = store(newKey())

    assertEquals(emptyList<DriveRecord>(), replacedKey.list("owner"))
    assertThrows(Exception::class.java) { replacedKey.delete("owner", setOf("a".repeat(32))) }
    assertThrows(Exception::class.java) { replacedKey.clear("owner") }
    assertArrayEquals(saved, file.readBytes())

    replacedKey.save("owner", record('c'))

    assertArrayEquals(saved, setAside().single().readBytes())
    assertEquals(listOf(record('c')), replacedKey.list("owner"))
  }

  @Test
  fun aSecondSetAsideKeepsTheFirstAndBothComeBackWithTheirKeys() {
    val firstKey = newKey()
    val secondKey = newKey()
    store(firstKey).save("owner", record('a'))
    store(secondKey).save("owner", record('b'))
    store().save("owner", record('c'))

    assertEquals(2, setAside().size)
    assertEquals(listOf(record('c')), store().list("owner"))

    file.delete()
    store(firstKey).save("owner", record('d'))
    assertEquals(listOf(record('a'), record('d')), store(firstKey).list("owner"))
    assertEquals(1, setAside().size)

    file.delete()
    store(secondKey).save("owner", record('e'))
    assertEquals(listOf(record('b'), record('e')), store(secondKey).list("owner"))
    assertEquals(emptyList<File>(), setAside())
  }

  @Test
  fun setAsideRecordsOlderThanTheKeepWindowAreDeleted() {
    store(newKey()).save("owner", record('a'))
    store().save("owner", record('b'))
    setAside().single().setLastModified(endTime + 60_000 - DriveRecordLimits.KEEP_MILLIS)

    assertEquals(listOf(record('b')), store().list("owner"))
    assertEquals(emptyList<File>(), setAside())
  }

  @Test
  fun recordsSetAsideDuringAKeystoreFailureComeBackWhenItRecovers() {
    store().save("owner", record('a'))
    keystoreFailing = true

    assertEquals(emptyList<DriveRecord>(), store().list("owner"))
    assertThrows(Exception::class.java) { store().save("owner", record('b')) }

    keystoreFailing = false
    assertEquals(listOf(record('a')), store().list("owner"))
    store().save("owner", record('c'))

    assertEquals(emptyList<File>(), setAside())
    assertEquals(listOf(record('a'), record('c')), store().list("owner"))
  }

  @Test
  fun clearingEveryAccountDeletesRecordsThatCannotBeRead() {
    store(newKey()).save("owner", record('a'))
    store(newKey()).save("owner", record('b'))
    store().save("owner", record('c'))
    assertEquals(2, setAside().size)

    store().clear(null)

    assertFalse(file.exists())
    assertEquals(emptyList<File>(), setAside())
  }
}
