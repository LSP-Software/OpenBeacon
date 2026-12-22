package expo.modules.openbeacontracking.capture

import kotlin.math.abs

data class SharingCaptureState(
  val revisionPrefix: String = "",
  val paused: Boolean = false,
  val pausedUntil: Long? = null,
  val resumeAfter: Long = 0L,
) {
  fun isPaused(now: Long): Boolean = paused && (pausedUntil == null || pausedUntil > now)

  fun isConfirmedIndefinitePause(): Boolean = paused && pausedUntil == null && revisionPrefix.isNotEmpty()

  fun canCapture(timestamp: Long, now: Long): Boolean = !isPaused(now) && timestamp > resumeAfter

  fun isAtLeastAsRecentAs(current: SharingCaptureState): Boolean {
    val revision = revisionPrefix.removePrefix("s").removeSuffix(":").split(".").map { it.toLongOrNull() ?: 0L }
    val previous = current.revisionPrefix.removePrefix("s").removeSuffix(":").split(".").map { it.toLongOrNull() ?: 0L }
    return (0..1).all { revision.getOrElse(it) { 0L } >= previous.getOrElse(it) { 0L } }
  }

  fun isSameAs(other: SharingCaptureState): Boolean =
    revisionPrefix == other.revisionPrefix &&
      paused == other.paused &&
      isSameTime(pausedUntil, other.pausedUntil) &&
      isSameTime(resumeAfter.takeIf { it > 0L }, other.resumeAfter.takeIf { it > 0L })

  fun confirmedRevision(replacing: String): String = revisionPrefix.ifEmpty { replacing }

  fun canReplace(
    current: SharingCaptureState,
    confirmedRevision: String,
  ): Boolean =
    (revisionPrefix.isEmpty() && paused) ||
      (isAtLeastAsRecentAs(current) && isAtLeastAsRecentAs(SharingCaptureState(revisionPrefix = confirmedRevision)))

  companion object {
    const val CLOCK_TOLERANCE_MS = 5_000L

    private fun isSameTime(
      first: Long?,
      second: Long?,
    ): Boolean = if (first == null || second == null) first == second else abs(first - second) < CLOCK_TOLERANCE_MS

    fun confirmedRevision(
      stored: String?,
      current: SharingCaptureState,
    ): String = stored ?: current.revisionPrefix
  }
}
