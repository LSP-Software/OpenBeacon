package expo.modules.openbeacontracking.drives

import expo.modules.openbeacontracking.capture.CaptureHistoryShare
import expo.modules.openbeacontracking.crypto.FlightAlertCodec
import expo.modules.openbeacontracking.crypto.FlightAlertMessage
import expo.modules.openbeacontracking.crypto.FlightAlertPoint
import expo.modules.openbeacontracking.crypto.FlightAlertType
import expo.modules.openbeacontracking.keys.ProvisionedEpochKey

data class QueuedFlightAlert(
  val messageId: String,
  val flightId: String,
  val type: FlightAlertType,
  val groupId: String,
  val epochId: String,
  val senderDeviceId: String,
  val nonce: String,
  val ciphertext: String,
  val eventTimeMillis: Long,
)

interface FlightAlertStore {
  fun load(): List<QueuedFlightAlert>

  fun save(alerts: List<QueuedFlightAlert>)
}

class InMemoryFlightAlertStore : FlightAlertStore {
  private var alerts = emptyList<QueuedFlightAlert>()

  override fun load() = alerts

  override fun save(alerts: List<QueuedFlightAlert>) {
    this.alerts = alerts
  }
}

class FlightAlertOutbox(
  private val store: FlightAlertStore,
) {
  @Synchronized
  fun queue(
    event: FlightEvent,
    keys: List<ProvisionedEpochKey>,
    senderDeviceId: String,
    historyShare: CaptureHistoryShare,
  ) {
    val departure = FlightAlertPoint(event.departure.timeMillis, event.departure.latitude, event.departure.longitude)
    val type = if (event.type == FlightEventType.TAKEOFF) FlightAlertType.TAKEOFF else FlightAlertType.LANDED
    val message =
      FlightAlertMessage(
        type = type,
        messageId = FlightAlertCodec.newId(),
        flightId = FlightAlertCodec.flightId(FlightAlertPoint(event.identity.timeMillis, event.identity.latitude, event.identity.longitude)),
        departure = departure,
        at = FlightAlertPoint(event.at.timeMillis, event.at.latitude, event.at.longitude),
      )
    val copies =
      keys
        .filter { it.senderDeviceId == senderDeviceId }
        .groupBy { it.groupId }
        .map { it.value.last() }
        .mapNotNull { key ->
          val hours = historyShare.windowHours(key.groupId)
          val visible = hours != null && departure.timeMillis.floorDiv(HOUR_MILLIS) >= message.at.timeMillis.floorDiv(HOUR_MILLIS) - hours + 1 + DELIVERY_HOURS
          val shared = if (visible) message else message.copy(departure = message.at)
          FlightAlertCodec.seal(shared, key.epochKey, key.groupId, key.epochId, key.senderDeviceId)?.let { sealed ->
            QueuedFlightAlert(
              messageId = message.messageId,
              flightId = message.flightId,
              type = type,
              groupId = key.groupId,
              epochId = key.epochId,
              senderDeviceId = key.senderDeviceId,
              nonce = sealed.nonce,
              ciphertext = sealed.ciphertext,
              eventTimeMillis = message.at.timeMillis,
            )
          }
        }
    val kept = if (type == FlightAlertType.LANDED) store.load().filterNot { it.flightId == message.flightId && it.type == FlightAlertType.TAKEOFF } else store.load()
    store.save(kept + copies)
  }

  @Synchronized
  fun waiting(nowMillis: Long): List<QueuedFlightAlert> {
    val alerts = store.load()
    val fresh = alerts.filter { nowMillis < it.eventTimeMillis + GIVE_UP_MILLIS }
    if (fresh.size != alerts.size) store.save(fresh)
    return fresh
  }

  @Synchronized
  fun remove(copies: List<Pair<String, String>>) {
    val done = copies.toSet()
    store.save(store.load().filterNot { (it.messageId to it.groupId) in done })
  }

  @Synchronized
  fun clear() {
    store.save(emptyList())
  }

  companion object {
    const val GIVE_UP_MILLIS = 3_600_000L
    private const val HOUR_MILLIS = 3_600_000L
    private const val DELIVERY_HOURS = 2
  }
}
