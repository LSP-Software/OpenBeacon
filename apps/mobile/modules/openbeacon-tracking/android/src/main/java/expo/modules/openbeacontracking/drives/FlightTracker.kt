package expo.modules.openbeacontracking.drives

interface FlightLog {
  fun read(): FlightState?

  fun save(state: FlightState)

  fun clear()
}

class InMemoryFlightLog : FlightLog {
  var saved: FlightState? = null
    private set
  var saves = 0
    private set

  override fun read(): FlightState? = saved

  override fun save(state: FlightState) {
    saved = state
    saves += 1
  }

  override fun clear() {
    saved = null
  }
}

data class FlightUpdate(
  val flying: Boolean,
  val events: List<FlightEvent> = emptyList(),
)

class FlightTracker(
  private val log: FlightLog,
) {
  private var detector: FlightDetector? = null
  private var saved: FlightState? = null
  private var savedFlying = false

  @Synchronized
  fun onFixes(
    fixes: List<DriveFix>,
    nowMillis: Long,
  ): FlightUpdate {
    val current = restore()
    if (fixes.isEmpty()) return FlightUpdate(current.isFlying(nowMillis))
    val steps = fixes.map { current.onFix(it) }
    val flying = steps.last().flying
    val state = current.state
    val previous = saved
    val events = steps.mapNotNull { it.event }
    if (
      previous == null ||
      flying != savedFlying ||
      events.isNotEmpty() ||
      (state.last?.timeMillis ?: 0L) - (previous.last?.timeMillis ?: 0L) >= SAVE_EVERY_MILLIS
    ) {
      log.save(state)
      saved = state
      savedFlying = flying
    }
    return FlightUpdate(flying, events)
  }

  @Synchronized
  fun isFlying(nowMillis: Long): Boolean = restore().isFlying(nowMillis)

  @Synchronized
  fun clear() {
    detector = FlightDetector()
    saved = null
    savedFlying = false
    log.clear()
  }

  private fun restore(): FlightDetector =
    detector
      ?: FlightDetector(log.read() ?: FlightState()).also {
        detector = it
        saved = it.state.takeIf { state -> state.last != null }
        savedFlying = it.state.lastAirborneMillis != null
      }

  companion object {
    const val SAVE_EVERY_MILLIS = 300_000L
  }
}
