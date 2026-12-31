package expo.modules.openbeacontracking.capture

data class CaptureSamplingDecision(
  val shouldQueue: Boolean,
  val intervalMs: Long,
  val forceUpload: Boolean,
  val uploadIntervalMs: Long,
)

object CaptureSamplingPolicy {
  const val DEFAULT_INTERVAL_MS = 30_000L
  const val MOVING_INTERVAL_MS = 10_000L
  const val BATTERY_SAVER_DEFAULT_INTERVAL_MS = 60_000L
  const val BATTERY_SAVER_MOVING_INTERVAL_MS = 20_000L
  const val UPLOAD_INTERVAL_MS = 60_000L
  const val BATTERY_SAVER_UPLOAD_INTERVAL_MS = 120_000L
  const val FASTEST_UPLOAD_INTERVAL_MS = 10_000L
  const val MAX_DISTANCE_BETWEEN_UPLOADS_METERS = 100.0
  const val NEAREST_FIX_SLACK_MS = MOVING_INTERVAL_MS / 2
  const val MOVING_SPEED_MPS = 0.5
  const val MAX_SPEED_ACCURACY_METERS = 20.0
  const val STATIONARY_DISTANCE_METERS = 25.0
  const val MAX_STATIONARY_SKIP_MS = 300_000L
  const val LOW_BATTERY_LEVEL = 15
  const val DRIVE_INTERVAL_MS = 1_000L
  const val DRIVE_BATCH_MS = 10_000L
  const val FLIGHT_INTERVAL_MS = 60_000L

  fun evaluate(
    battery: BatterySnapshot,
    speedMetersPerSecond: Double?,
    accuracyMeters: Double?,
    distanceFromLastQueuedMeters: Double?,
    timeSinceLastQueuedMs: Long?,
    forcedRefresh: Boolean = false,
    lowPowerMode: Boolean = false,
    confirmingPlace: Boolean = false,
    crashSharing: Boolean = false,
    fastDriveFixes: Boolean = false,
    recordingDrive: Boolean = false,
    flying: Boolean = false,
  ): CaptureSamplingDecision {
    if (crashSharing) {
      return CaptureSamplingDecision(
        shouldQueue = true,
        intervalMs = if (fastDriveFixes) DRIVE_INTERVAL_MS else MOVING_INTERVAL_MS,
        forceUpload = forcedRefresh,
        uploadIntervalMs = FASTEST_UPLOAD_INTERVAL_MS - NEAREST_FIX_SLACK_MS,
      )
    }
    val batterySaver = isBatterySaver(battery)
    val trustedSpeed = if (accuracyMeters != null && accuracyMeters <= MAX_SPEED_ACCURACY_METERS) speedMetersPerSecond else null
    val coveredMeters = distanceFromLastQueuedMeters?.let { it - (accuracyMeters ?: 0.0) }
    val moving =
      if (trustedSpeed != null) {
        trustedSpeed >= MOVING_SPEED_MPS
      } else {
        coveredMeters != null &&
          timeSinceLastQueuedMs != null &&
          coveredMeters >= STATIONARY_DISTANCE_METERS &&
          coveredMeters >= MOVING_SPEED_MPS * timeSinceLastQueuedMs / 1_000
      }
    val intervalMs =
      when {
        fastDriveFixes -> DRIVE_INTERVAL_MS
        flying -> FLIGHT_INTERVAL_MS
        batterySaver && (moving || confirmingPlace || recordingDrive) -> BATTERY_SAVER_MOVING_INTERVAL_MS
        batterySaver -> BATTERY_SAVER_DEFAULT_INTERVAL_MS
        moving || confirmingPlace -> MOVING_INTERVAL_MS
        else -> DEFAULT_INTERVAL_MS
      }

    return CaptureSamplingDecision(
      shouldQueue =
        forcedRefresh || shouldQueue(
          moving = moving,
          distanceFromLastQueuedMeters = distanceFromLastQueuedMeters,
          timeSinceLastQueuedMs = timeSinceLastQueuedMs,
        ),
      intervalMs = intervalMs,
      forceUpload = forcedRefresh,
      uploadIntervalMs =
        when {
          batterySaver -> BATTERY_SAVER_UPLOAD_INTERVAL_MS
          !moving -> UPLOAD_INTERVAL_MS
          lowPowerMode || trustedSpeed == null -> UPLOAD_INTERVAL_MS - NEAREST_FIX_SLACK_MS
          else ->
            (MAX_DISTANCE_BETWEEN_UPLOADS_METERS / trustedSpeed * 1_000)
              .toLong()
              .coerceIn(FASTEST_UPLOAD_INTERVAL_MS, UPLOAD_INTERVAL_MS) - NEAREST_FIX_SLACK_MS
        },
    )
  }

  fun maxUpdateDelayMs(intervalMs: Long): Long = if (intervalMs == DRIVE_INTERVAL_MS) DRIVE_BATCH_MS else intervalMs

  fun isBatterySaver(battery: BatterySnapshot): Boolean =
    battery.powerSaveMode ||
      (battery.levelKnown && battery.level <= LOW_BATTERY_LEVEL && !battery.charging)

  private fun shouldQueue(
    moving: Boolean,
    distanceFromLastQueuedMeters: Double?,
    timeSinceLastQueuedMs: Long?,
  ): Boolean {
    if (distanceFromLastQueuedMeters == null || timeSinceLastQueuedMs == null) {
      return true
    }
    if (timeSinceLastQueuedMs < 0 || timeSinceLastQueuedMs >= MAX_STATIONARY_SKIP_MS) {
      return true
    }
    if (moving) {
      return true
    }
    return distanceFromLastQueuedMeters >= STATIONARY_DISTANCE_METERS
  }
}
