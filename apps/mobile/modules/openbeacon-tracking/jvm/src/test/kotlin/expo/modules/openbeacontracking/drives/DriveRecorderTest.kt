package expo.modules.openbeacontracking.drives

import expo.modules.openbeacontracking.capture.CaptureHistoryShare
import expo.modules.openbeacontracking.crypto.DriveRecord
import expo.modules.openbeacontracking.crypto.DriveRecordCodec
import expo.modules.openbeacontracking.crypto.DrivingEvent
import expo.modules.openbeacontracking.crypto.DrivingEventType
import expo.modules.openbeacontracking.crypto.SpeedLimit
import expo.modules.openbeacontracking.crypto.SpeedLimitSource
import expo.modules.openbeacontracking.crypto.SealedDriveRecord
import expo.modules.openbeacontracking.keys.EpochKeyHistory
import expo.modules.openbeacontracking.keys.InMemoryEpochKeyStore
import expo.modules.openbeacontracking.keys.InMemoryTimedEpochKeyStore
import expo.modules.openbeacontracking.keys.ProvisionedEpochKey
import kotlin.math.cos
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class DriveRecorderTest {
  private val startTime = 1_795_594_440_000L
  private var time = startTime
  private var longitude = -0.1
  private val keyStore = EpochKeyHistory(InMemoryEpochKeyStore(), InMemoryTimedEpochKeyStore(), nowMillis = { time })
  private var keys: List<ProvisionedEpochKey>
    get() = keyStore.list()
    set(value) = keyStore.replaceAll(value)
  private val queue = InMemoryDriveQueue()
  private val log = InMemoryDriveLog()
  private val records = InMemoryDriveRecordStore()
  private var share = CaptureHistoryShare()

  init {
    keys = listOf(key("family", "family-epoch-1"), key("work", "work-epoch-1"))
  }

  private fun key(
    groupId: String,
    epochId: String,
  ) = ProvisionedEpochKey(groupId, epochId, ByteArray(32) { epochId.length.toByte() }, "device-1", "trackingPoint")

  private fun recorder(roads: SpeedLimitRoads? = null) =
    DriveRecorder(
      log = log,
      records = records,
      queue = queue,
      epochKeys = { keys },
      epochKeysAt = { keyStore.keysAt(it) },
      historyShare = { share },
      utcOffsetMinutes = { 60 },
      findSpeeding = { fixes -> SpeedingFinder.find(fixes, roads) },
    )

  private fun fixes(
    speed: Double,
    count: Int,
  ) = (1..count).map {
    time += 1_000
    longitude += speed / (111_320.0 * cos(Math.toRadians(51.5)))
    DriveFix(time, 51.5, longitude, speed, 5.0, batterySaver = false)
  }

  private fun driveWithSensors(
    recorder: DriveRecorder,
    speeds: List<Double>,
  ): List<DriveRecord> {
    var previous = speeds.first()
    return speeds.chunked(10).flatMap { batch ->
      val fixes = mutableListOf<DriveFix>()
      val samples = mutableListOf<AccelerometerSample>()
      for (speed in batch) {
        samples += (0 until 10).map { AccelerometerSample(time + it * 100L, 0.0, speed - previous, 9.81) }
        previous = speed
        time += 1_000
        longitude += speed / (111_320.0 * cos(Math.toRadians(51.5)))
        fixes += DriveFix(time, 51.5, longitude, speed, 5.0, batterySaver = false)
      }
      recorder.onAccelerometer(samples)
      recorder.onFixes("owner", fixes)
    }
  }

  private fun open(row: DriveQueueRow, epochId: String): DriveRecord? =
    DriveRecordCodec.open(
      SealedDriveRecord(row.driveId, row.startHour, row.nonce, row.ciphertext),
      ByteArray(32) { epochId.length.toByte() },
      row.groupId,
      epochId,
      row.senderDeviceId,
    )

  @Test
  fun eachGroupsCopySaysWhetherTheDriverTellsThatGroupAndTheDriverHearsOnce() {
    val heard = mutableListOf<Pair<String, List<String>>>()
    val recorder =
      DriveRecorder(
        log = log,
        records = records,
        queue = queue,
        epochKeys = { keys },
      epochKeysAt = { keyStore.keysAt(it) },
        historyShare = { share },
        utcOffsetMinutes = { 60 },
        tellGroup = { groupId -> groupId != "work" },
        onFinished = { record, groupIds -> heard += record.driveId to groupIds.sorted() },
      )
    recorder.onFixes("owner", fixes(15.0, 200))
    val finished = recorder.onFixes("owner", fixes(0.0, 300)).single()

    val told = queue.list("owner", 10).associate { row -> row.groupId to open(row, "${row.groupId}-epoch-1")?.tellGroup }
    assertEquals(mapOf("family" to true, "work" to false), told)
    assertEquals(listOf(finished.driveId to listOf("family", "work")), heard)
  }

  @Test
  fun aFinishedDriveIsQueuedForEachGroupUnderTheEpochCurrentWhenItStarted() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 100))
    keys = listOf(key("family", "family-epoch-22"), key("work", "work-epoch-1"))
    recorder.onFixes("owner", fixes(15.0, 100))
    val finished = recorder.onFixes("owner", fixes(0.0, 300))

    val record = finished.single()
    val rows = queue.list("owner", 10)
    assertEquals(setOf("family" to "family-epoch-1", "work" to "work-epoch-1"), rows.map { it.groupId to it.epochId }.toSet())
    rows.forEach { row -> assertEquals(record.copy(tellGroup = true), open(row, row.epochId)) }
    assertFailsWith<Exception> { open(rows.first { it.groupId == "family" }, "family-epoch-22") }
    assertEquals(startTime + 1_000, record.start.timeMillis)
    assertEquals(60, record.utcOffsetMinutes)
    assertTrue(record.counts.values.all { it == 0 } && record.events.isEmpty() && !record.speedLimitsChecked && !record.passenger)
    assertEquals(listOf(record), records.list("owner"))
    assertNull(log.read())
  }

  @Test
  fun aMemberWhoJoinedAfterTheBackDatedStartCannotReadTheDrive() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(4.0, 120))
    keys = listOf(key("family", "family-epoch-22"), key("work", "work-epoch-1"))
    recorder.onFixes("owner", fixes(4.0, 60) + fixes(15.0, 100))
    val record = recorder.onFixes("owner", fixes(0.0, 300)).single()

    assertEquals(startTime + 1_000, record.start.timeMillis)
    val family = queue.list("owner", 10).single { it.groupId == "family" }
    assertEquals("family-epoch-1", family.epochId)
    assertEquals(record, open(family, "family-epoch-1"))
  }

  @Test
  fun speedingOnAPostedRoadIsCountedBeforeTheDriveIsQueued() {
    val road =
      PackRoadPiece(
        roadId = 1,
        roadClass = 3,
        oneway = false,
        forward = RoadLimit(RoadLimitSource.Posted, 483),
        backward = RoadLimit(RoadLimitSource.Posted, 483),
        lonE5 = intArrayOf(-10_100, 0),
        latE5 = intArrayOf(5_150_000, 5_150_000),
      )
    val recorder = recorder(SpeedLimitRoads { _, _, _ -> listOf(road) })
    recorder.onFixes("owner", fixes(13.0, 60) + fixes(20.0, 40) + fixes(13.0, 60))
    val record = recorder.onFixes("owner", fixes(0.0, 300)).single()

    assertTrue(record.speedLimitsChecked)
    assertEquals(1, record.counts[DrivingEventType.SPEEDING])
    val event = record.events.single()
    assertEquals(DrivingEventType.SPEEDING, event.type)
    assertEquals(SpeedLimitSource.POSTED, event.limit?.source)
    assertEquals(13.42, event.limit!!.speed, 0.01)
    assertEquals(20.0, event.peak, 0.01)
    queue.list("owner", 10).forEach { row -> assertEquals(record, open(row, row.epochId)) }
  }

  @Test
  fun aDriveWithNoSpeedLimitPackSaysSpeedingWasNotChecked() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(30.0, 150))
    val record = recorder.onFixes("owner", fixes(0.0, 300)).single()

    assertTrue(!record.speedLimitsChecked && record.events.isEmpty())
  }

  @Test
  fun aSpeedLimitPackThatFailsToReadStillRecordsTheDriveUnchecked() {
    val recorder =
      DriveRecorder(
        log = log,
        records = records,
        queue = queue,
        epochKeys = { keys },
        epochKeysAt = { keyStore.keysAt(it) },
        historyShare = { share },
        utcOffsetMinutes = { 60 },
        findSpeeding = { throw IllegalStateException("Corrupt pack") },
      )
    recorder.onFixes("owner", fixes(30.0, 150))
    val record = recorder.onFixes("owner", fixes(0.0, 300)).single()

    assertTrue(!record.speedLimitsChecked)
    assertEquals(0, record.counts[DrivingEventType.SPEEDING])
    assertEquals(listOf(record), records.list("owner"))
    assertEquals(2, queue.list("owner", 10).size)
    assertNull(log.read())
  }

  @Test
  fun speedsBeyondWhatADriveRecordHoldsAreCappedInsteadOfLosingTheDrive() {
    val recorder =
      DriveRecorder(
        log = log,
        records = records,
        queue = queue,
        epochKeys = { keys },
        epochKeysAt = { keyStore.keysAt(it) },
        historyShare = { share },
        utcOffsetMinutes = { 60 },
        findSpeeding = { fixes ->
          val spike = fixes[fixes.size / 2]
          SpeedingResult(
            checked = true,
            events =
              listOf(
                DrivingEvent(
                  type = DrivingEventType.SPEEDING,
                  timeOffsetSeconds = 30.0,
                  durationSeconds = 100_000.0,
                  latitude = spike.latitude,
                  longitude = spike.longitude,
                  peak = 900.0,
                  limit = SpeedLimit(700.0, SpeedLimitSource.POSTED),
                ),
              ),
          )
        },
      )
    val drive = fixes(30.0, 150)
    recorder.onFixes("owner", drive.mapIndexed { index, fix -> if (index == 75) fix.copy(speed = 900.0) else fix })
    val record = recorder.onFixes("owner", fixes(0.0, 300)).single()

    assertEquals(DriveRecordCodec.MAX_SPEED, record.topSpeed)
    val speeding = record.events.single()
    assertEquals(DriveRecordCodec.MAX_SPEED, speeding.peak)
    assertEquals(DriveRecordCodec.MAX_SPEED, speeding.limit?.speed)
    assertEquals(DriveRecordCodec.MAX_EVENT_DURATION_SECONDS, speeding.durationSeconds)
    assertEquals(listOf(record), records.list("owner"))
  }

  @Test
  fun aGroupLeftDuringTheDriveGetsNoCopyAndLastLocationGroupsGetNone() {
    share = CaptureHistoryShare(account = "WEEK", groups = mapOf("work" to "LAST_LOCATION"))
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 100))
    keys = keys + key("joined-mid-drive", "new-epoch")
    keys = keys.filterNot { it.groupId == "family" }
    recorder.onFixes("owner", fixes(15.0, 100))
    recorder.onFixes("owner", fixes(0.0, 300))
    assertEquals(emptyList(), queue.list("owner", 10))
  }

  @Test
  fun aDriveInProgressSurvivesTheAppBeingKilledAndEndsAtItsLastFixAfterTheGap() {
    recorder().onFixes("owner", fixes(15.0, 200))
    time += 3_600_000
    val restarted = recorder()
    val finished = restarted.onFixes("owner", fixes(0.0, 1))
    assertEquals(startTime + 200_000, finished.single().end.timeMillis)
    assertEquals(2, queue.list("owner", 10).size)
  }

  private fun finishDriveThenLoseTheAppBeforeItsLogIsCleared(): DriveRecord {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 200))
    val unfinished = log.read()!!
    val finished = recorder.onFixes("owner", fixes(0.0, 300)).single()
    log.save(unfinished)
    return finished
  }

  @Test
  fun aDriveThatFinishedJustBeforeTheAppWasKilledIsNotFoundAgain() {
    val finished = finishDriveThenLoseTheAppBeforeItsLogIsCleared()
    queue.deleteByOwner("owner")

    assertNull(recorder().interrupt("owner"))
    assertEquals(emptyList(), queue.list("owner", 10))
    assertEquals(listOf(finished), records.list("owner"))
  }

  @Test
  fun aDeletedDriveIsNotFoundAgainFromTheFixesOfAnAppThatWasKilled() {
    val finished = finishDriveThenLoseTheAppBeforeItsLogIsCleared()
    val restarted = recorder()
    restarted.deleteDrives("owner", listOf(finished.driveId))

    assertNull(log.read())
    assertNull(restarted.interrupt("owner"))
    assertEquals(emptyList(), queue.list("owner", 10))
    assertEquals(emptyList(), records.list("owner"))
  }

  @Test
  fun aDriveKeepsItsIdWhenTheAppIsKilledWhileItIsRecorded() {
    recorder().onFixes("owner", fixes(15.0, 200))
    val driveId = log.read()!!.driveId
    val restarted = recorder()
    restarted.onFixes("owner", fixes(15.0, 20))
    assertEquals(driveId, restarted.interrupt("owner")?.driveId)
  }

  @Test
  fun deletingAnotherDriveKeepsTheOneInProgress() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 200))
    val earlier = recorder.onFixes("owner", fixes(0.0, 300)).single()
    recorder.onFixes("owner", fixes(15.0, 200))
    recorder.deleteDrives("owner", listOf(earlier.driveId))

    val later = recorder.onFixes("owner", fixes(0.0, 300)).single()
    assertTrue(later.driveId != earlier.driveId)
    assertEquals(listOf(later), records.list("owner"))
  }

  @Test
  fun aLogFromAnOlderAppStillFinishesItsDrive() {
    recorder().onFixes("owner", fixes(15.0, 200))
    log.save(log.read()!!.copy(driveId = null))
    assertEquals(32, recorder().interrupt("owner")?.driveId?.length)
    assertEquals(2, queue.list("owner", 10).size)
  }

  @Test
  fun aDriveGoingOnLongAfterARotationStaysSealedUnderItsStartEpoch() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 100))
    keys = listOf(key("family", "family-epoch-2"), key("work", "work-epoch-1"))
    recorder.onFixes("owner", fixes(15.0, 1_801))
    val record = recorder.onFixes("owner", fixes(0.0, 300)).single()

    val rows = queue.list("owner", 10)
    assertEquals(setOf("family" to "family-epoch-1", "work" to "work-epoch-1"), rows.map { it.groupId to it.epochId }.toSet())
    rows.forEach { row -> assertEquals(record, open(row, row.epochId)) }
  }

  @Test
  fun aRestoredDriveSkipsGroupsWhoseStartEpochIsGone() {
    recorder().onFixes("owner", fixes(15.0, 200))
    keys = listOf(key("family", "family-epoch-2"), key("work", "work-epoch-1"))
    time += EpochKeyHistory.KEEP_MILLIS + 1
    keys = keys
    val restarted = recorder()
    restarted.interrupt("owner")
    assertEquals(listOf("work"), queue.list("owner", 10).map { it.groupId })
  }

  @Test
  fun aStaleDriveIsFinishedWhenCaptureStartsAgain() {
    recorder().onFixes("owner", fixes(15.0, 200))
    val finished = recorder().tick("owner", time + 600_000)
    assertEquals(startTime + 200_000, finished?.end?.timeMillis)
  }

  @Test
  fun turningDriveDetectionOffThrowsAwayTheDriveInProgress() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 200))
    recorder.discard()
    recorder.onFixes("owner", fixes(0.0, 300))
    assertEquals(emptyList(), queue.list("owner", 10))
    assertEquals(emptyList(), records.list("owner"))
    assertNull(log.read())
  }

  @Test
  fun aDriveNeverCarriesOverToAnotherAccount() {
    recorder().onFixes("owner", fixes(15.0, 200))
    val other = recorder()
    other.onFixes("someone-else", fixes(0.0, 300))
    other.interrupt("someone-else")
    assertEquals(emptyList(), queue.list("owner", 10))
    assertEquals(emptyList(), queue.list("someone-else", 10))
    assertEquals(emptyList(), records.list("someone-else"))
  }

  @Test
  fun theRecordingDeviceKeepsTheFullRecordForItsOwnerOnly() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 200))
    val finished = recorder.onFixes("owner", fixes(0.0, 300)).single()
    assertEquals(finished, recorder.record("owner", finished.driveId))
    assertEquals(null, recorder.record("someone-else", finished.driveId))
  }

  @Test
  fun deletingOwnDrivesRemovesTheLocalRecordAndAnyQueuedCopies() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 200))
    val driveId = recorder.onFixes("owner", fixes(0.0, 300)).single().driveId
    assertEquals(listOf(driveId), recorder.driveIds("owner"))
    recorder.deleteDrives("owner", listOf(driveId))
    assertEquals(emptyList(), recorder.driveIds("owner"))
    assertEquals(emptyList(), queue.list("owner", 10))
  }

  @Test
  fun deletingDrivesWhoseRecordsCantBeReadStillStopsTheirQueuedCopiesUploading() {
    val unreadable =
      object : DriveRecordStore by records {
        override fun delete(owner: String, driveIds: Set<String>) = throw IllegalStateException("Recorded drives can't be read.")
      }
    val recorder =
      DriveRecorder(
        log = log,
        records = unreadable,
        queue = queue,
        epochKeys = { keys },
        epochKeysAt = { keyStore.keysAt(it) },
        historyShare = { share },
        utcOffsetMinutes = { 60 },
        findSpeeding = { fixes -> SpeedingFinder.find(fixes, null) },
      )
    recorder.onFixes("owner", fixes(15.0, 200))
    val driveId = recorder.onFixes("owner", fixes(0.0, 300)).single().driveId
    assertEquals(2, queue.list("owner", 10).size)

    assertFailsWith<IllegalStateException> { recorder.deleteDrives("owner", listOf(driveId)) }

    assertEquals(emptyList(), queue.list("owner", 10))
  }

  @Test
  fun signingOutForgetsTheFullRecordsOfEveryAccount() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(15.0, 200))
    recorder.onFixes("owner", fixes(0.0, 300))
    recorder.onFixes("other", fixes(15.0, 200))
    recorder.onFixes("other", fixes(0.0, 300))
    recorder.clearRecords()
    assertEquals(emptyList(), recorder.driveIds("owner"))
    assertEquals(emptyList(), recorder.driveIds("other"))
  }

  @Test
  fun aFinishedDriveCarriesItsMostSevereEventsWithExactCounts() {
    val recorder = recorder()
    val speeds = MutableList(20) { 20.0 }
    repeat(30) {
      speeds += List(11) { 16.0 }
      speeds += List(11) { 20.0 }
    }
    recorder.onPhoneUse(PhoneUseChange(startTime + 100_000, PhoneUseSignal.HANDHELD_CALL_STARTED))
    recorder.onPhoneUse(PhoneUseChange(startTime + 110_000, PhoneUseSignal.HANDHELD_CALL_ENDED))
    val record = (driveWithSensors(recorder, speeds) + driveWithSensors(recorder, List(300) { 0.0 })).single()

    assertEquals(
      mapOf(DrivingEventType.HARD_BRAKING to 30, DrivingEventType.RAPID_ACCELERATION to 30, DrivingEventType.SPEEDING to 0, DrivingEventType.PHONE_USE to 1),
      record.counts,
    )
    assertEquals(48, record.events.size)
    assertEquals(DrivingEventType.PHONE_USE, record.events.first().type)
    assertEquals(99.0, record.events.first().timeOffsetSeconds)
    assertEquals(10.0, record.events.first().durationSeconds)
    queue.list("owner", 10).forEach { row -> assertEquals(record, open(row, row.epochId)) }
  }

  @Test
  fun aDriveWithSpeedingAndSensorEventsKeepsBothRankedTypeByType() {
    val road =
      PackRoadPiece(
        roadId = 1,
        roadClass = 3,
        oneway = false,
        forward = RoadLimit(RoadLimitSource.Posted, 483),
        backward = RoadLimit(RoadLimitSource.Posted, 483),
        lonE5 = intArrayOf(-10_100, 50_000),
        latE5 = intArrayOf(5_150_000, 5_150_000),
      )
    val recorder = recorder(SpeedLimitRoads { _, _, _ -> listOf(road) })
    val speeds = MutableList(150) { 20.0 }
    repeat(3) {
      speeds += List(11) { 16.0 }
      speeds += List(11) { 20.0 }
    }
    recorder.onPhoneUse(PhoneUseChange(startTime + 30_000, PhoneUseSignal.HANDHELD_CALL_STARTED))
    recorder.onPhoneUse(PhoneUseChange(startTime + 40_000, PhoneUseSignal.HANDHELD_CALL_ENDED))
    val record = (driveWithSensors(recorder, speeds) + driveWithSensors(recorder, List(300) { 0.0 })).single()

    assertEquals(
      mapOf(DrivingEventType.HARD_BRAKING to 3, DrivingEventType.RAPID_ACCELERATION to 3, DrivingEventType.SPEEDING to 1, DrivingEventType.PHONE_USE to 1),
      record.counts,
    )
    assertTrue(record.speedLimitsChecked)
    assertEquals(
      listOf(DrivingEventType.PHONE_USE, DrivingEventType.SPEEDING) +
        List(3) { listOf(DrivingEventType.HARD_BRAKING, DrivingEventType.RAPID_ACCELERATION) }.flatten(),
      record.events.map { it.type },
    )
    queue.list("owner", 10).forEach { row -> assertEquals(record, open(row, row.epochId)) }
  }

  @Test
  fun aDriveWithoutAccelerometerReadingsRecordsNoBrakingOrAcceleration() {
    val recorder = recorder()
    recorder.onFixes("owner", fixes(20.0, 20) + fixes(16.0, 60) + fixes(20.0, 60))
    val record = recorder.onFixes("owner", fixes(0.0, 300)).single()
    assertEquals(0, record.counts[DrivingEventType.HARD_BRAKING])
    assertEquals(0, record.counts[DrivingEventType.RAPID_ACCELERATION])
    assertTrue(record.events.isEmpty())
  }
}
