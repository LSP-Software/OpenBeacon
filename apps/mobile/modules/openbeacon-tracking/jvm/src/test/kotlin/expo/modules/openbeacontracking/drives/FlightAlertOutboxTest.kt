package expo.modules.openbeacontracking.drives

import expo.modules.openbeacontracking.capture.CaptureHistoryShare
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
    outbox.queue(takeoff, keys, "phone", CaptureHistoryShare())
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
    outbox.queue(takeoff, keys, "phone", CaptureHistoryShare())
    val takeoffFlightId = outbox.waiting(1_300_000L).first().flightId
    outbox.queue(landed, keys, "phone", CaptureHistoryShare())
    val waiting = outbox.waiting(5_000_000L)
    assertEquals(setOf(FlightAlertType.LANDED), waiting.map { it.type }.toSet())
    assertEquals(setOf(takeoffFlightId), waiting.map { it.flightId }.toSet())
  }

  @Test
  fun aLandingAfterTheClockWasSetBackSharesItsTakeoffsFlightId() {
    val outbox = FlightAlertOutbox(InMemoryFlightAlertStore())
    outbox.queue(takeoff, keys, "phone", CaptureHistoryShare())
    val takeoffFlightId = outbox.waiting(1_300_000L).first().flightId
    outbox.queue(landed.copy(departure = departure.copy(timeMillis = 400_000L), identity = departure), keys, "phone", CaptureHistoryShare())
    assertEquals(setOf(FlightAlertType.LANDED to takeoffFlightId), outbox.waiting(5_000_000L).map { it.type to it.flightId }.toSet())
  }

  @Test
  fun aGroupOnlyLearnsWhereTheFlightLeftFromInsideItsHistoryWindow() {
    val outbox = FlightAlertOutbox(InMemoryFlightAlertStore())
    val at = FlightPosition(1_795_980_000_000L, 55.95, -3.37)
    val longAgo = FlightEvent(FlightEventType.LANDED, FlightPosition(at.timeMillis - 7 * 3_600_000L, 51.47, -0.45), at)
    val recent = FlightEvent(FlightEventType.LANDED, FlightPosition(at.timeMillis - 3_600_000L, 51.47, -0.44), at)
    outbox.queue(longAgo, keys, "phone", CaptureHistoryShare(account = "DAY_1", groups = mapOf("work" to "HOURS_6")))
    outbox.queue(recent, keys, "phone", CaptureHistoryShare(groups = mapOf("work" to CaptureHistoryShare.LAST_LOCATION)))
    val opened =
      outbox.waiting(at.timeMillis).map { copy ->
        val key = if (copy.groupId == "family") ByteArray(32) { 2 } else ByteArray(32) { 3 }
        copy.groupId to FlightAlertCodec.open(SealedFlightAlert(copy.messageId, copy.nonce, copy.ciphertext), key, copy.groupId, copy.epochId, "phone")
      }
    val departures = opened.map { (groupId, message) -> groupId to (message.departure.timeMillis == message.at.timeMillis) }
    assertEquals(listOf("family" to false, "work" to true, "family" to false, "work" to true), departures)
  }

  @Test
  fun aDepartureInAnHourTheGroupCanNoLongerSeeIsLeftOut() {
    val outbox = FlightAlertOutbox(InMemoryFlightAlertStore())
    val at = FlightPosition(1_795_980_000_000L, 55.95, -3.37)
    val departure = FlightPosition(at.timeMillis - 5 * 3_600_000L, 51.47, -0.45)
    outbox.queue(FlightEvent(FlightEventType.LANDED, departure, at), keys, "phone", CaptureHistoryShare(account = "HOURS_6", groups = mapOf("work" to "DAY_1")))
    val shown =
      outbox.waiting(at.timeMillis).associate { copy ->
        val key = if (copy.groupId == "family") ByteArray(32) { 2 } else ByteArray(32) { 3 }
        copy.groupId to FlightAlertCodec.open(SealedFlightAlert(copy.messageId, copy.nonce, copy.ciphertext), key, copy.groupId, copy.epochId, "phone").departure.timeMillis
      }
    assertEquals(mapOf("family" to at.timeMillis, "work" to departure.timeMillis), shown)
  }

  @Test
  fun removesSentCopiesAndGivesUpAfterAnHour() {
    val outbox = FlightAlertOutbox(InMemoryFlightAlertStore())
    outbox.queue(landed, keys, "phone", CaptureHistoryShare())
    val first = outbox.waiting(5_000_000L).first()
    outbox.remove(listOf(first.messageId to first.groupId))
    assertEquals(listOf("work"), outbox.waiting(5_000_000L).map { it.groupId })
    assertEquals(emptyList(), outbox.waiting(5_000_000L + FlightAlertOutbox.GIVE_UP_MILLIS))
  }
}
