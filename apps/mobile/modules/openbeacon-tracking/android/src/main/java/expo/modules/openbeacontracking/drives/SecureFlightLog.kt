package expo.modules.openbeacontracking.drives

import android.content.Context
import android.util.Log
import expo.modules.openbeacontracking.keys.KeystoreSealer
import java.io.File
import org.json.JSONObject

class SecureFlightLog(
  context: Context,
) : FlightLog {
  private val file = File(context.applicationContext.noBackupFilesDir, FILE_NAME)
  private val sealer = KeystoreSealer(KEY_ALIAS)

  @Synchronized
  override fun read(): FlightState? {
    if (!file.exists()) return null
    return try {
      val json = JSONObject(sealer.open(file.readText().trim()))
      val departure = position(json.optJSONObject("departure"))
      FlightState(
        last = position(json.optJSONObject("last")),
        ground = position(json.optJSONObject("ground")),
        airborneRun = json.getInt("airborneRun"),
        lastAirborneMillis = if (json.isNull("lastAirborne")) null else json.getLong("lastAirborne"),
        departure = departure,
        identity = position(json.optJSONObject("identity")) ?: departure,
        landedMillis = if (!json.has("landedAt") || json.isNull("landedAt")) null else json.getLong("landedAt"),
        slowFixes = json.optInt("slowFixes"),
        walkingSince = if (json.isNull("walkingSince")) null else json.getLong("walkingSince"),
      )
    } catch (error: Exception) {
      Log.e(TAG, "Failed to read the flight state.", error)
      clear()
      null
    }
  }

  @Synchronized
  override fun save(state: FlightState) {
    val json =
      JSONObject()
        .put("last", positionJson(state.last))
        .put("ground", positionJson(state.ground))
        .put("airborneRun", state.airborneRun)
        .put("lastAirborne", state.lastAirborneMillis ?: JSONObject.NULL)
        .put("departure", positionJson(state.departure))
        .put("identity", positionJson(state.identity))
        .put("landedAt", state.landedMillis ?: JSONObject.NULL)
        .put("slowFixes", state.slowFixes)
        .put("walkingSince", state.walkingSince ?: JSONObject.NULL)
    val temporary = File(file.parentFile, "$FILE_NAME.tmp")
    temporary.writeText(sealer.seal(json.toString()))
    check(temporary.renameTo(file))
  }

  @Synchronized
  override fun clear() {
    if (file.exists()) file.delete()
  }

  private fun positionJson(position: FlightPosition?): Any =
    position?.let { JSONObject().put("time", it.timeMillis).put("latitude", it.latitude).put("longitude", it.longitude) } ?: JSONObject.NULL

  private fun position(json: JSONObject?) = json?.let { FlightPosition(it.getLong("time"), it.getDouble("latitude"), it.getDouble("longitude")) }

  companion object {
    private const val TAG = "SecureFlightLog"
    private const val KEY_ALIAS = "openbeacon_tracking_flight_log_v1"
    private const val FILE_NAME = "openbeacon_flight_log_v1"
  }
}
