package expo.modules.openbeacontracking.capture

data class CaptureHistoryShare(
  val account: String = MAXIMUM,
  val groups: Map<String, String> = emptyMap(),
) {
  fun isLiveOnly(groupId: String): Boolean = (groups[groupId] ?: account) == LAST_LOCATION

  fun windowMillis(groupId: String): Long? =
    when (groups[groupId] ?: account) {
      LAST_LOCATION -> null
      "HOURS_6" -> 6 * HOUR_MILLIS
      "DAY_1" -> 24 * HOUR_MILLIS
      "WEEK_1" -> 7 * 24 * HOUR_MILLIS
      else -> 14 * 24 * HOUR_MILLIS
    }

  companion object {
    const val LAST_LOCATION = "LAST_LOCATION"
    const val MAXIMUM = "MAXIMUM"
    private const val HOUR_MILLIS = 3_600_000L
  }
}
