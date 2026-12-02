package expo.modules.openbeacontracking.drives

import android.content.Context
import android.util.Log
import expo.modules.openbeacontracking.crypto.FlightAlertType
import org.json.JSONArray
import org.json.JSONObject

class PrefsFlightAlertStore(
  private val context: Context,
) : FlightAlertStore {
  private fun prefs() = context.getSharedPreferences("openbeacon_flight_alerts", Context.MODE_PRIVATE)

  override fun load(): List<QueuedFlightAlert> {
    val saved = prefs().getString("outbox", null) ?: return emptyList()
    return try {
      val array = JSONArray(saved)
      (0 until array.length()).map { index ->
        val item = array.getJSONObject(index)
        QueuedFlightAlert(
          messageId = item.getString("messageId"),
          flightId = item.getString("flightId"),
          type = FlightAlertType.valueOf(item.getString("type")),
          groupId = item.getString("groupId"),
          epochId = item.getString("epochId"),
          senderDeviceId = item.getString("senderDeviceId"),
          nonce = item.getString("nonce"),
          ciphertext = item.getString("ciphertext"),
          eventTimeMillis = item.getLong("eventTimeMillis"),
        )
      }
    } catch (error: Exception) {
      Log.w("FlightAlerts", "Couldn't read queued Flight alerts.", error)
      emptyList()
    }
  }

  override fun save(alerts: List<QueuedFlightAlert>) {
    val array = JSONArray()
    for (alert in alerts) {
      array.put(
        JSONObject()
          .put("messageId", alert.messageId)
          .put("flightId", alert.flightId)
          .put("type", alert.type.name)
          .put("groupId", alert.groupId)
          .put("epochId", alert.epochId)
          .put("senderDeviceId", alert.senderDeviceId)
          .put("nonce", alert.nonce)
          .put("ciphertext", alert.ciphertext)
          .put("eventTimeMillis", alert.eventTimeMillis),
      )
    }
    check(prefs().edit().putString("outbox", array.toString()).commit())
  }
}
