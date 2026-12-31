package expo.modules.openbeacontracking.drives

import java.nio.charset.StandardCharsets
import kotlin.math.cos
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import org.json.JSONObject

class FlightDetectorTest {
  private val cases =
    JSONObject(
      javaClass.classLoader!!
        .getResourceAsStream("flight-detection-v1.json")!!
        .bufferedReader(StandardCharsets.UTF_8)
        .readText(),
    )

  private fun fix(
    time: Long,
    latitude: Double,
    longitude: Double,
    speed: Double?,
    accuracy: Double = 5.0,
  ) = DriveFix(timeMillis = time, latitude = latitude, longitude = longitude, speed = speed, accuracy = accuracy, batterySaver = false)

  @Test
  fun runsEverySharedCase() {
    val origin = cases.getJSONObject("origin")
    val latitude = origin.getDouble("latitude")
    val metresPerDegree = 111_320.0 * cos(Math.toRadians(latitude))
    val all = cases.getJSONArray("cases")
    for (caseIndex in 0 until all.length()) {
      val case = all.getJSONObject(caseIndex)
      val name = case.getString("name")
      var longitude = origin.getDouble("longitude")
      var time = cases.getLong("startTime")
      var detector = FlightDetector()
      var flying = false
      val events = mutableListOf<String>()
      val start = cases.getLong("startTime")
      val record = { step: FlightStep ->
        step.event?.let { events += "${it.type} ${(it.at.timeMillis - start) / 1_000} ${(it.departure.timeMillis - start) / 1_000}" }
        step.flying
      }
      val steps = case.getJSONArray("steps")
      for (index in 0 until steps.length()) {
        val step = steps.getJSONObject(index)
        when {
          step.has("move") -> {
            val move = step.getJSONObject("move")
            val speed = move.getDouble("speed")
            val every = move.getInt("every")
            repeat(move.getInt("count")) {
              time += every * 1_000L
              longitude += speed * every / metresPerDegree
              flying =
                record(
                  detector.onFix(
                    fix(time, latitude, longitude, if (move.optBoolean("reportSpeed", true)) move.optDouble("reportedSpeed", speed) else null, move.optDouble("accuracy", 5.0)),
                  ),
                )
            }
          }
          step.has("jump") -> {
            val jump = step.getJSONObject("jump")
            time += jump.getLong("after") * 1_000L
            longitude += jump.getDouble("metres") / metresPerDegree
            flying = record(detector.onFix(fix(time, latitude, longitude, 0.0)))
          }
          step.has("restore") -> detector = FlightDetector(detector.state)
          step.has("expect") -> assertEquals(step.getJSONObject("expect").getBoolean("flying"), flying, "$name: flying at step $index")
        }
      }
      val expected = case.getJSONArray("events").let { array -> (0 until array.length()).map { array.getJSONObject(it) } }
      assertEquals(expected.map { "${it.getString("type")} ${it.getLong("at")} ${it.getLong("departure")}" }, events, "$name: events")
    }
  }

  @Test
  fun stillFlyingUntilThirtyMinutesAfterTheLastFastFix() {
    val detector = FlightDetector()
    var longitude = 0.0
    for (second in 1..5) {
      longitude += 0.02
      detector.onFix(fix(second * 60_000L, 0.0, longitude, 240.0))
    }
    assertTrue(detector.isFlying(5 * 60_000L + FlightDetector.LANDED_FOR_MILLIS - 1))
    assertFalse(detector.isFlying(5 * 60_000L + FlightDetector.LANDED_FOR_MILLIS))
  }

  @Test
  fun aStillPhoneWhoseFixesJumpBetweenTwoPlacesNeverFlies() {
    val detector = FlightDetector()
    val events =
      (1..40).mapNotNull { step ->
        val longitude = if (step % 2 == 0) 0.08 else 0.0
        detector.onFix(fix(step * 30_000L, 51.5, longitude, 0.0, accuracy = 40.0)).event
      }
    assertEquals(emptyList(), events)
    assertFalse(detector.isFlying(41 * 30_000L))
  }

  @Test
  fun ignoresFixesOlderThanTheLastOne() {
    val detector = FlightDetector()
    detector.onFix(fix(600_000L, 0.0, 0.0, 0.0))
    assertFalse(detector.onFix(fix(597_000L, 0.0, 10.0, 0.0)).flying)
    assertEquals(600_000L, detector.state.last?.timeMillis)
  }

  @Test
  fun aClockSetBackInTheAirKeepsTheSameFlightUntilItLands() {
    val detector = FlightDetector()
    var longitude = 0.0
    val events = mutableListOf<FlightEvent>()
    val fly = { minutes: LongRange, speed: Double ->
      for (minute in minutes) {
        longitude += speed * 60 / 111_320.0
        detector.onFix(fix(minute * 60_000L, 0.0, longitude, speed)).event?.let { events += it }
      }
    }

    fly(600L..610L, 240.0)
    fly(430L..440L, 240.0)
    assertTrue(detector.isFlying(440 * 60_000L))
    fly(441L..445L, 0.0)

    assertEquals(listOf(FlightEventType.TAKEOFF, FlightEventType.LANDED), events.map { it.type })
    assertEquals(442 * 60_000L, events.last().at.timeMillis)
    assertEquals(422 * 60_000L - 1_000L, events.last().departure.timeMillis)
    assertEquals(events.first().departure, events.first().identity)
    assertEquals(events.first().identity, events.last().identity)
    assertFalse(detector.isFlying(453 * 60_000L))
  }

  @Test
  fun aClockSetBackOnTheGroundNeverLooksLikeAFlight() {
    val detector = FlightDetector()
    detector.onFix(fix(600 * 60_000L, 0.0, 0.0, 0.0))

    val step = detector.onFix(fix(500 * 60_000L, 0.0, 2.0, null))

    assertEquals(FlightStep(false), step)
  }
}
