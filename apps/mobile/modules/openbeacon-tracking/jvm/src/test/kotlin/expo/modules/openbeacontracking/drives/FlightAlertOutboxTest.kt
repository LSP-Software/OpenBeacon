package expo.modules.openbeacontracking.drives

import expo.modules.openbeacontracking.crypto.FlightAlertCodec
import expo.modules.openbeacontracking.crypto.FlightAlertType
import expo.modules.openbeacontracking.crypto.SealedFlightAlert
import expo.modules.openbeacontracking.keys.ProvisionedEpochKey
import kotlin.test.Test
import kotlin.test.assertEquals

class FlightAlertOutboxTest {
  private val departure = FlightPosition(1_000_000L, 51.47, -0.45)
  private val takeoff = FlightEvent(FlightEventType.TAKEOFF, departure, FlightPosition(1_240_000L, 51.48, -0.56))
  private val landed = FlightEvent(FlightEventType.LANDED, departure, FlightPosition(5_000_000L, 55.95, -3.37))
  private val keys =
    listOf(
      ProvisionedEpochKey("family", "old", ByteArray(32) { 1 }, "phone", "trackingPoint"),
      ProvisionedEpochKey("family", "new", ByteArray(32) { 2 }, "phone", "trackingPoint"),
      ProvisionedEpochKey("work", "epoch", ByteArray(32) { 3 }, "phone", "trackingPoint"),
      ProvisionedEpochKey("work", "epoch", ByteArray(32) { 4 }, "tablet", "trackingPoint"),
    )

  @Test
  fun sealsOneCopyPerGroupUnderItsNewestEpochForThisDevice() {
    val outbox = FlightAlertOutbox(InMemoryFlightAlertStore())
    outbox.queue(takeoff, keys, "phone")
    val copies = outbox.waiting(1_300_000L)
    assertEquals(listOf("family" to "new", "work" to "epoch"), copies.map { it.groupId to it.epochId })
    val family = copies.first()
    val message = FlightAlertCodec.open(SealedFlightAlert(family.messageId, family.nonce, family.ciphertext), ByteArray(32) { 2 }, "family", "new", "phone")
    assertEquals(FlightAlertType.TAKEOFF, message.type)
    assertEquals(departure.timeMillis, message.departure.timeMillis)
    assertEquals(takeoff.at.timeMillis, message.at.timeMillis)
  }

  @Test
  fun aLandingReplacesATakeoffThatNeverWentAndSharesItsFlightId() {
    val outbox = FlightAlertOutbox(InMemoryFlightAlertStore())
    outbox.queue(takeoff, keys, "phone")
    val takeoffFlightId = outbox.waiting(1_300_000L).first().flightId
    outbox.queue(landed, keys, "phone")
    val waiting = outbox.waiting(5_000_000L)
    assertEquals(setOf(FlightAlertType.LANDED), waiting.map { it.type }.toSet())
    assertEquals(setOf(takeoffFlightId), waiting.map { it.flightId }.toSet())
  }

  @Test
  fun removesSentCopiesAndGivesUpAfterAnHour() {
    val outbox = FlightAlertOutbox(InMemoryFlightAlertStore())
    outbox.queue(landed, keys, "phone")
    val first = outbox.waiting(5_000_000L).first()
    outbox.remove(listOf(first.messageId to first.groupId))
    assertEquals(listOf("work"), outbox.waiting(5_000_000L).map { it.groupId })
    assertEquals(emptyList(), outbox.waiting(5_000_000L + FlightAlertOutbox.GIVE_UP_MILLIS))
  }
}
