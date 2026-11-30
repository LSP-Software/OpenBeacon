package net.openbeacon.speedlimits

import java.io.IOException
import java.time.Duration
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class RetryTest {
  private val sleeps = mutableListOf<Duration>()

  private fun <T> retry(call: () -> T) = withRetries(sleep = { sleeps.add(it) }, call = call)

  @Test
  fun aServerErrorIsRetriedWithALongerWaitEachTime() {
    var calls = 0

    val result =
      retry {
        calls += 1
        if (calls < 3) throw HttpFailure(503, "GET failed: HTTP 503")
        "index"
      }

    assertEquals("index", result)
    assertEquals(listOf(Duration.ofMinutes(1), Duration.ofMinutes(2)), sleeps)
  }

  @Test
  fun aDroppedConnectionAndRateLimitAreRetried() {
    val failures = ArrayDeque<IOException>(listOf(IOException("connection reset"), HttpFailure(429, "HTTP 429")))

    assertEquals(7L, retry { failures.removeFirstOrNull()?.let { throw it } ?: 7L })
    assertEquals(2, sleeps.size)
  }

  @Test
  fun theLastFailureIsThrownAfterFiveAttemptsSpreadOverFifteenMinutes() {
    var calls = 0

    val error =
      assertFailsWith<HttpFailure> {
        retry {
          calls += 1
          throw HttpFailure(502, "attempt $calls")
        }
      }

    assertEquals(5, calls)
    assertEquals("attempt 5", error.message)
    assertEquals(listOf(1L, 2L, 4L, 8L).map(Duration::ofMinutes), sleeps)
  }

  @Test
  fun aMissingFileIsNotRetried() {
    var calls = 0

    assertFailsWith<HttpFailure> {
      retry {
        calls += 1
        throw HttpFailure(404, "HTTP 404")
      }
    }

    assertEquals(1, calls)
    assertEquals(emptyList(), sleeps)
  }
}
