package expo.modules.openbeacontracking.drives

import kotlin.test.Test
import kotlin.test.assertEquals

class NewestFixesTest {
  @Test
  fun aBatchThatArrivesLateIsDropped() {
    val newest = NewestFixes()

    assertEquals(listOf(600L, 610L), newest.after(listOf(610L, 600L)) { it })
    assertEquals(emptyList(), newest.after(listOf(500L, 510L)) { it })
    assertEquals(listOf(620L), newest.after(listOf(605L, 610L, 620L)) { it })
  }
}
