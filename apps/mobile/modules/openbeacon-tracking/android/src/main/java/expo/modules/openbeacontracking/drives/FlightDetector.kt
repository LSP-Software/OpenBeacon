package expo.modules.openbeacontracking.drives

import kotlin.math.asin
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin
import kotlin.math.sqrt

data class FlightPosition(
  val timeMillis: Long,
  val latitude: Double,
  val longitude: Double,
)

data class FlightState(
  val last: FlightPosition? = null,
  val ground: FlightPosition? = null,
  val airborneRun: Int = 0,
  val lastAirborneMillis: Long? = null,
  val departure: FlightPosition? = null,
  val identity: FlightPosition? = departure,
  val landedMillis: Long? = null,
  val slowFixes: Int = 0,
  val walkingSince: Long? = null,
)

enum class FlightEventType { TAKEOFF, LANDED }

data class FlightEvent(
  val type: FlightEventType,
  val departure: FlightPosition,
  val at: FlightPosition,
  val identity: FlightPosition = departure,
)

data class FlightStep(
  val flying: Boolean,
  val event: FlightEvent? = null,
)

class FlightDetector(
  state: FlightState = FlightState(),
) {
  var state = state
    private set

  fun isFlying(nowMillis: Long): Boolean {
    val lastAirborne = state.lastAirborneMillis ?: return false
    val landed = state.landedMillis
    return nowMillis - lastAirborne < LANDED_FOR_MILLIS && (landed == null || nowMillis - landed < LANDED_HOLD_MILLIS)
  }

  fun onFix(fix: DriveFix): FlightStep {
    val accuracy = fix.accuracy
    if (accuracy == null || accuracy > MAX_ACCURACY_METERS || !fix.latitude.isFinite() || !fix.longitude.isFinite()) {
      return FlightStep(isFlying(fix.timeMillis))
    }
    val setBackMillis = state.last?.let { it.timeMillis - fix.timeMillis }?.takeIf { it > DriveDetector.CLOCK_SET_BACK_MILLIS }
    if (setBackMillis != null) state = state.movedBack(setBackMillis + 1_000L)
    val last = state.last
    if (last != null && fix.timeMillis <= last.timeMillis) return FlightStep(isFlying(fix.timeMillis))
    val seconds = last?.takeIf { setBackMillis == null }?.let { (fix.timeMillis - it.timeMillis) / 1_000.0 }
    val meters = last?.let { distanceMeters(it, fix) }
    val speed =
      fix.speed?.takeIf { it.isFinite() && it >= 0.0 }
        ?: if (seconds != null && meters != null && seconds <= MAX_DERIVED_SPEED_GAP_SECONDS) meters / seconds else null
    val travelled =
      if (seconds != null && meters != null && seconds >= MIN_TRAVELLED_SECONDS && seconds <= MAX_DERIVED_SPEED_GAP_SECONDS && (fix.speed == null || (speed ?: 0.0) >= LANDED_SPEED)) {
        meters / seconds
      } else {
        null
      }
    val airborne = maxOf(speed ?: 0.0, travelled ?: 0.0) >= AIRBORNE_SPEED
    val airborneRun = if (airborne) state.airborneRun + 1 else 0
    val wasFlying = isFlying(fix.timeMillis)
    val lastAirborne = state.lastAirborneMillis
    val unlanded = lastAirborne != null && state.landedMillis == null && fix.timeMillis - lastAirborne < MAX_SILENT_FLIGHT_MILLIS
    val position = FlightPosition(fix.timeMillis, fix.latitude, fix.longitude)
    val ground = if (airborne) state.ground else position

    if (airborne && unlanded) {
      state = state.copy(last = position, airborneRun = airborneRun, lastAirborneMillis = fix.timeMillis, slowFixes = 0, walkingSince = null)
      return FlightStep(true)
    }
    if (airborne && airborneRun >= CONFIRM_FIXES) {
      val departure = state.ground ?: position
      state = FlightState(last = position, ground = state.ground, airborneRun = airborneRun, lastAirborneMillis = fix.timeMillis, departure = departure)
      return FlightStep(true, FlightEvent(FlightEventType.TAKEOFF, departure, position))
    }
    val jumped = !airborne && !unlanded && seconds != null && meters != null && meters >= MIN_JUMP_METERS && meters / seconds >= MIN_JUMP_SPEED
    if (jumped && last != null) {
      state = FlightState(last = position, ground = position, lastAirborneMillis = fix.timeMillis, departure = last, landedMillis = fix.timeMillis)
      return FlightStep(true, FlightEvent(FlightEventType.LANDED, last, position))
    }
    if (!wasFlying) {
      val landedEvent = if (unlanded) landedAt(position) else null
      state = FlightState(last = position, ground = ground, airborneRun = airborneRun)
      return FlightStep(false, landedEvent)
    }
    val walking = speed != null && speed >= MOVING_SPEED && speed <= WALKING_SPEED
    val walkingSince = if (walking) state.walkingSince ?: fix.timeMillis else null
    val slowFixes = if (speed != null && speed < LANDED_SPEED) state.slowFixes + 1 else 0
    val landing = state.landedMillis == null && slowFixes >= CONFIRM_LANDING_FIXES
    val landedEvent = if (landing) landedAt(position) else null
    if (walkingSince != null && fix.timeMillis - walkingSince >= WALK_AWAY_MILLIS) {
      state = FlightState(last = position, ground = position)
      return FlightStep(false, landedEvent)
    }
    state =
      state.copy(
        last = position,
        ground = ground,
        airborneRun = airborneRun,
        landedMillis = state.landedMillis ?: fix.timeMillis.takeIf { landing },
        slowFixes = slowFixes,
        walkingSince = walkingSince,
      )
    return FlightStep(true, landedEvent)
  }

  private fun landedAt(position: FlightPosition) =
    state.departure?.let { FlightEvent(FlightEventType.LANDED, it, position, state.identity ?: it) }

  private fun FlightState.movedBack(millis: Long): FlightState {
    val move = { position: FlightPosition -> position.copy(timeMillis = position.timeMillis - millis) }
    return copy(
      last = last?.let(move),
      ground = ground?.let(move),
      lastAirborneMillis = lastAirborneMillis?.minus(millis),
      departure = departure?.let(move),
      landedMillis = landedMillis?.minus(millis),
      walkingSince = walkingSince?.minus(millis),
    )
  }

  private fun distanceMeters(
    from: FlightPosition,
    to: DriveFix,
  ): Double {
    val fromLatitude = Math.toRadians(from.latitude)
    val toLatitude = Math.toRadians(to.latitude)
    val a =
      sin((toLatitude - fromLatitude) / 2).pow(2) +
        cos(fromLatitude) * cos(toLatitude) * sin(Math.toRadians(to.longitude - from.longitude) / 2).pow(2)
    return 2 * EARTH_RADIUS_METERS * asin(sqrt(a.coerceIn(0.0, 1.0)))
  }

  companion object {
    const val AIRBORNE_SPEED = 100.0
    const val LANDED_SPEED = 40.0
    const val CONFIRM_FIXES = 3
    const val CONFIRM_LANDING_FIXES = 2
    const val LANDED_HOLD_MILLIS = 600_000L
    const val MIN_JUMP_METERS = 100_000.0
    const val MIN_JUMP_SPEED = 300 / 3.6
    const val LANDED_FOR_MILLIS = 1_800_000L
    const val WALK_AWAY_MILLIS = 180_000L
    const val MOVING_SPEED = 0.5
    const val WALKING_SPEED = 2.2
    const val MAX_ACCURACY_METERS = 100.0
    const val MAX_SILENT_FLIGHT_MILLIS = 6 * 3_600_000L
    private const val MIN_TRAVELLED_SECONDS = 5.0
    private const val MAX_DERIVED_SPEED_GAP_SECONDS = 120.0
    private const val EARTH_RADIUS_METERS = 6_371_008.8
  }
}
