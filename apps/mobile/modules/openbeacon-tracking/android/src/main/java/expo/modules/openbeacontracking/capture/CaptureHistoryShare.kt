package expo.modules.openbeacontracking.capture

data class CaptureHistoryShare(
  val account: String = MAXIMUM,
  val groups: Map<String, String> = emptyMap(),
) {
  fun isLiveOnly(groupId: String): Boolean = (groups[groupId] ?: account) == LAST_LOCATION

  fun windowHours(groupId: String): Long? =
    when (groups[groupId] ?: account) {
      LAST_LOCATION -> null
      "HOURS_6" -> 6
      "DAY_1" -> 24
      "WEEK_1" -> 7 * 24
      else -> 14 * 24
    }

  companion object {
    const val LAST_LOCATION = "LAST_LOCATION"
    const val MAXIMUM = "MAXIMUM"
  }
}
