package expo.modules.openbeacontracking.drives

import kotlin.test.Test
import kotlin.test.assertEquals

class EmergencyNumbersTest {
  @Test
  fun picksTheLocalNumberForTheNetworkOrSimCountry() {
    assertEquals("999", EmergencyNumbers.forCountry("gb"))
    assertEquals("911", EmergencyNumbers.forCountry("US"))
    assertEquals("000", EmergencyNumbers.forCountry("au"))
    assertEquals("112", EmergencyNumbers.forCountry("fr"))
    assertEquals("999", EmergencyNumbers.forCountry("ie"))
    assertEquals("998", EmergencyNumbers.forCountry("AE"))
    assertEquals("1669", EmergencyNumbers.forCountry("th"))
    assertEquals("1990", EmergencyNumbers.forCountry("LK"))
    assertEquals("811", EmergencyNumbers.forCountry("tt"))
  }

  @Test
  fun usesTheEuWideNumberWhere112IsTheLocalOne() {
    assertEquals("112", EmergencyNumbers.forCountry("de"))
    assertEquals("112", EmergencyNumbers.forCountry("IN"))
    assertEquals("112", EmergencyNumbers.forCountry("tr"))
  }

  @Test
  fun fallsBackTo112WhenTheCountryIsUnknown() {
    assertEquals("112", EmergencyNumbers.forCountry(null))
    assertEquals("112", EmergencyNumbers.forCountry(""))
    assertEquals("112", EmergencyNumbers.forCountry("zz"))
  }
}
