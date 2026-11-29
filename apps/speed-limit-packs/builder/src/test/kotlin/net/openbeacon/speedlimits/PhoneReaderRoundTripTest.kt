package net.openbeacon.speedlimits

import expo.modules.openbeacontracking.drives.ByteArrayPackSource
import expo.modules.openbeacontracking.drives.SpeedLimitPack
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class PhoneReaderRoundTripTest {
  @Test
  fun thePhoneReadsEveryTileOfARealisticPack() {
    val random = Random(7)
    val writer = PackWriter("test/round-trip", 20261201)
    val roads =
      List(20_000) {
        val pointCount = random.nextInt(2, 8)
        var lon = random.nextInt(-7_500_000, -7_000_000)
        var lat = random.nextInt(-3_500_000, -3_000_000)
        val lons = IntArray(pointCount)
        val lats = IntArray(pointCount)
        for (point in 0 until pointCount) {
          lon += random.nextInt(-30_000, 30_000)
          lat += random.nextInt(-30_000, 30_000)
          lons[point] = lon
          lats[point] = lat
        }
        val attributes =
          RoadAttributes(
            RoadClass.entries.random(random),
            Oneway.No,
            Limit(LimitSource.Posted, random.nextInt(0, 1300)),
            Limit(LimitSource.RoadType, 0),
          )
        writer.add(SourceRoad(attributes, lons, lats))
        val kept = simplify(lons, lats)
        Triple(attributes, IntArray(kept.size) { lons[kept[it]] }, IntArray(kept.size) { lats[kept[it]] })
      }

    val pack = SpeedLimitPack.open(ByteArrayPackSource(writer.toByteArray()))
    val pieces = pack.tiles.flatMap { pack.readTile(it) }

    assertEquals(roads.size, pack.roadCount)
    assertTrue(pack.tiles.size > 1_000)
    assertEquals(roads.indices.toSet(), pieces.map { it.roadId }.toSet())
    pieces.forEach { piece ->
      val (attributes, lons, lats) = roads[piece.roadId]
      val start = lons.indices.first { lons[it] == piece.lonE5[0] && lats[it] == piece.latE5[0] }
      assertEquals(lons.slice(start until start + piece.lonE5.size), piece.lonE5.toList())
      assertEquals(lats.slice(start until start + piece.latE5.size), piece.latE5.toList())
      assertEquals(attributes.roadClass.code, piece.roadClass)
      assertEquals(attributes.forward.tenthsKmh, piece.forward.tenthsKmh)
    }
  }
}
