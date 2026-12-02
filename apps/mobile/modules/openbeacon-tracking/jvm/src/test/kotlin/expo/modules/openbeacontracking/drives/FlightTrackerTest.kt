package expo.modules.openbeacontracking.drives

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

class FlightTrackerTest {
  private fun fix(
    time: Long,
    longitude: Double,
    speed: Double,
  ) = DriveFix(timeMillis = time, latitude = 0.0, longitude = longitude, speed = speed, accuracy = 5.0, batterySaver = false)

  private fun cruise(from: Long) = (1..3).map { fix(from + it * 60_000L, it * 0.13, 240.0) }

  @Test
  fun aNewTrackerPicksUpAFlightFromTheLog() {
    val log = InMemoryFlightLog()
    assertTrue(FlightTracker(log).onFixes(cruise(0L), 180_000L).flying)
    assertTrue(FlightTracker(log).isFlying(200_000L))
  }

  @Test
  fun savesWhenAFlightStartsOrEndsAndOtherwiseEveryFiveMinutes() {
    val log = InMemoryFlightLog()
    val tracker = FlightTracker(log)
    tracker.onFixes(listOf(fix(0L, 0.0, 0.0)), 0L)
    tracker.onFixes(listOf(fix(60_000L, 0.0, 0.0)), 60_000L)
    assertEquals(1, log.saves)
    tracker.onFixes(listOf(fix(300_000L, 0.0, 0.0)), 300_000L)
    assertEquals(2, log.saves)
    tracker.onFixes(cruise(300_000L), 480_000L)
    assertEquals(3, log.saves)
    assertTrue(log.saved?.lastAirborneMillis != null)
    tracker.onFixes(listOf(fix(480_000L + FlightDetector.LANDED_FOR_MILLIS, 0.39, 0.0)), 480_000L + FlightDetector.LANDED_FOR_MILLIS)
    assertEquals(4, log.saves)
    assertNull(log.saved?.lastAirborneMillis)
  }

  @Test
  fun reportsTheTakeoffOnceAndTheLandingOnce() {
    val tracker = FlightTracker(InMemoryFlightLog())
    val takeoff = tracker.onFixes(listOf(fix(0L, 0.0, 0.0)) + cruise(0L), 180_000L)
    val cruising = tracker.onFixes(listOf(fix(240_000L, 0.52, 240.0)), 240_000L)
    val landing = tracker.onFixes(listOf(fix(300_000L, 0.53, 30.0), fix(310_000L, 0.531, 8.0)), 310_000L)
    assertEquals(listOf(FlightEventType.TAKEOFF), takeoff.events.map { it.type })
    assertEquals(0L, takeoff.events.single().departure.timeMillis)
    assertEquals(emptyList(), cruising.events)
    assertEquals(listOf(FlightEventType.LANDED), landing.events.map { it.type })
    assertEquals(310_000L, landing.events.single().at.timeMillis)
  }

  @Test
  fun clearingForgetsTheFlightAndTheLastPosition() {
    val log = InMemoryFlightLog()
    val tracker = FlightTracker(log)
    tracker.onFixes(cruise(0L), 180_000L)
    tracker.clear()
    assertFalse(tracker.isFlying(200_000L))
    assertNull(log.saved)
    assertFalse(FlightTracker(log).isFlying(200_000L))
  }
}
