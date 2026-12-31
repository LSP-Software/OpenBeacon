package expo.modules.openbeacontracking.drives

import kotlin.math.abs

data class CrashSuspicion(
  val timeMillis: Long,
  val latitude: Double,
  val longitude: Double,
  val speedBefore: Double,
)

class CrashDetector(
  private val isAlertOpen: () -> Boolean = { false },
) {
  private data class SeenFix(
    val fix: DriveFix,
    val inDrive: Boolean,
    val accurate: Boolean,
  )

  private val fixes = ArrayDeque<SeenFix>()
  private val spikes = mutableListOf<Long>()
  private var quietUntilMillis = Long.MIN_VALUE

  @Synchronized
  fun onFix(
    fix: DriveFix,
    inDrive: Boolean,
  ): CrashSuspicion? {
    if (fix.speed == null) return null
    if (fixes.isNotEmpty() && fixes.last().fix.timeMillis - fix.timeMillis > DriveDetector.CLOCK_SET_BACK_MILLIS) reset()
    if (fixes.isNotEmpty() && fix.timeMillis <= fixes.last().fix.timeMillis) return null
    val accuracy = fix.accuracy
    fixes.addLast(SeenFix(fix, inDrive, accurate = accuracy != null && accuracy <= DriveDetector.MAX_ACCURACY_METERS))
    while (fix.timeMillis - fixes.first().fix.timeMillis > KEEP_FIXES_MILLIS) fixes.removeFirst()
    return evaluate(fix.timeMillis)
  }

  @Synchronized
  fun onMotion(
    timeMillis: Long,
    magnitude: Double,
  ): CrashSuspicion? {
    if (magnitude < SPIKE_MAGNITUDE || timeMillis < quietUntilMillis) return onTime(timeMillis)
    if (spikes.any { abs(it - timeMillis) <= SETTLE_MILLIS }) return null
    spikes += timeMillis
    spikes.sort()
    if (spikes.size > MAX_PENDING_SPIKES) spikes.removeAt(0)
    return evaluate(timeMillis)
  }

  @Synchronized
  fun onTime(nowMillis: Long): CrashSuspicion? {
    val first = spikes.firstOrNull() ?: return null
    return if (nowMillis >= first + GIVE_UP_MILLIS) evaluate(nowMillis) else null
  }

  @Synchronized
  fun reset() {
    fixes.clear()
    spikes.clear()
    quietUntilMillis = Long.MIN_VALUE
  }

  private fun evaluate(timeMillis: Long): CrashSuspicion? {
    val latest = fixes.lastOrNull()?.fix?.timeMillis ?: return null
    val now = maxOf(latest, timeMillis)
    for (spike in spikes.toList()) {
      if (latest < spike && now < spike + GIVE_UP_MILLIS) continue
      val outcome = judge(spike, now)
      if (outcome == Outcome.WAIT) continue
      spikes.remove(spike)
      if (outcome is Outcome.Crash && !isAlertOpen()) {
        spikes.clear()
        quietUntilMillis = spike + QUIET_AFTER_MILLIS
        return outcome.suspicion
      }
    }
    return null
  }

  private sealed interface Outcome {
    data object WAIT : Outcome

    data object DROP : Outcome

    data class Crash(
      val suspicion: CrashSuspicion,
    ) : Outcome
  }

  private fun judge(
    spike: Long,
    now: Long,
  ): Outcome {
    if (spike < quietUntilMillis) return Outcome.DROP
    val gate = fixes.lastOrNull { it.accurate && it.fix.timeMillis <= spike } ?: return Outcome.DROP
    val maxAge = if (gate.fix.batterySaver) BATTERY_SAVER_GATE_AGE_MILLIS else GATE_AGE_MILLIS
    if (!gate.inDrive || (gate.fix.speed ?: 0.0) < GATE_SPEED || spike - gate.fix.timeMillis > maxAge) return Outcome.DROP
    val after = fixes.filter { it.fix.timeMillis > spike + SETTLE_MILLIS && it.fix.timeMillis <= spike + GIVE_UP_MILLIS }
    if (after.any { (it.fix.speed ?: 0.0) >= STILL_SPEED }) return Outcome.DROP
    if (after.none { it.fix.timeMillis >= spike + STILL_MILLIS } && now < spike + GIVE_UP_MILLIS) return Outcome.WAIT
    val spot = after.firstOrNull { it.accurate }?.fix ?: gate.fix
    return Outcome.Crash(
      CrashSuspicion(timeMillis = spike, latitude = spot.latitude, longitude = spot.longitude, speedBefore = gate.fix.speed ?: 0.0),
    )
  }

  companion object {
    const val GATE_SPEED = 40 / 3.6
    const val SPIKE_MAGNITUDE = 4 * 9.80665
    const val GATE_AGE_MILLIS = 5_000L
    const val BATTERY_SAVER_GATE_AGE_MILLIS = 25_000L
    const val SETTLE_MILLIS = 3_000L
    const val STILL_SPEED = 2.0
    const val STILL_MILLIS = 15_000L
    const val GIVE_UP_MILLIS = 60_000L
    const val QUIET_AFTER_MILLIS = 300_000L
    private const val KEEP_FIXES_MILLIS = 120_000L
    private const val MAX_PENDING_SPIKES = 32
  }
}
