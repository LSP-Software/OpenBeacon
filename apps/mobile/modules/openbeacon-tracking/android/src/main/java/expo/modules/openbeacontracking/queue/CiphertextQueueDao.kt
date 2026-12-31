package expo.modules.openbeacontracking.queue

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query

@Dao
interface CiphertextQueueDao {
  @Query("SELECT COUNT(*) FROM ciphertext_queue WHERE owner IS NULL AND senderDeviceId = :senderDeviceId")
  fun countUnassigned(senderDeviceId: String): Int

  @Query("UPDATE ciphertext_queue SET owner = :owner WHERE owner IS NULL AND senderDeviceId = :senderDeviceId")
  fun assignUnassigned(senderDeviceId: String, owner: String)

  @Query("DELETE FROM ciphertext_queue WHERE status = 'IN_FLIGHT' AND (lastAttemptAt < :before OR lastAttemptAt > :now) AND $SUPERSEDED")
  fun deleteSupersededInterrupted(before: Long, now: Long)

  @Query("UPDATE ciphertext_queue SET status = 'PENDING' WHERE status = 'IN_FLIGHT' AND (lastAttemptAt < :before OR lastAttemptAt > :now)")
  fun recoverInterrupted(before: Long, now: Long)

  @Insert(onConflict = OnConflictStrategy.IGNORE)
  fun insertAll(entities: List<CiphertextQueueEntity>): List<Long>

  @Query("SELECT COUNT(*) FROM ciphertext_queue WHERE clientPointId = :clientPointId")
  fun countByClientPointId(clientPointId: String): Int

  @Query("DELETE FROM ciphertext_queue WHERE clientPointId = :clientPointId AND status = :pendingStatus")
  fun deletePendingByClientPointId(
    clientPointId: String,
    pendingStatus: String = CiphertextQueueRow.STATUS_PENDING,
  )

  @Query(
    """
    DELETE FROM ciphertext_queue
    WHERE owner IS :owner AND groupId = :groupId AND epochId = :epochId AND senderDeviceId = :senderDeviceId
      AND kind = :kind AND role = :liveRole AND status = :pendingStatus
    """,
  )
  fun deletePendingLive(
    owner: String?,
    groupId: String,
    epochId: String,
    senderDeviceId: String,
    kind: String,
    liveRole: String = CiphertextQueueRow.ROLE_LIVE,
    pendingStatus: String = CiphertextQueueRow.STATUS_PENDING,
  )

  @Query(
    """
    SELECT * FROM ciphertext_queue
    WHERE status = :status AND id > :afterId AND (:owner IS NULL OR owner = :owner)
      AND (:exceptRole IS NULL OR role != :exceptRole)
    ORDER BY id ASC
    LIMIT :limit
    """,
  )
  fun listByStatus(
    status: String,
    limit: Int,
    owner: String?,
    afterId: Long,
    exceptRole: String? = null,
  ): List<CiphertextQueueEntity>

  @Query(
    """
    UPDATE ciphertext_queue
    SET status = :inFlightStatus,
        attemptCount = attemptCount + 1,
        lastAttemptAt = :attemptedAt
    WHERE id IN (:ids) AND status = :pendingStatus
    """,
  )
  fun markInFlight(
    ids: List<Long>,
    attemptedAt: Long,
    pendingStatus: String = CiphertextQueueRow.STATUS_PENDING,
    inFlightStatus: String = CiphertextQueueRow.STATUS_IN_FLIGHT,
  )

  @Query("SELECT id FROM ciphertext_queue WHERE id IN (:ids) AND status = :pendingStatus")
  fun listPendingIds(
    ids: List<Long>,
    pendingStatus: String = CiphertextQueueRow.STATUS_PENDING,
  ): List<Long>

  @Query("DELETE FROM ciphertext_queue WHERE id IN (:ids)")
  fun deleteByIds(ids: List<Long>)

  @Query(
    """
    DELETE FROM ciphertext_queue
    WHERE id NOT IN (:ids) AND role IN ('STAY', 'LIVE') AND EXISTS (
      SELECT 1 FROM ciphertext_queue AS newer
      WHERE newer.id IN (:ids) AND newer.id > ciphertext_queue.id AND newer.role = ciphertext_queue.role
        AND newer.owner IS ciphertext_queue.owner
        AND (
          (newer.role = 'STAY' AND newer.clientPointId = ciphertext_queue.clientPointId)
          OR (newer.role = 'LIVE' AND newer.groupId = ciphertext_queue.groupId AND newer.epochId = ciphertext_queue.epochId
            AND newer.senderDeviceId = ciphertext_queue.senderDeviceId AND newer.kind = ciphertext_queue.kind)
        )
    )
    """,
  )
  fun deleteOlderCopies(ids: List<Long>)

  @Query("DELETE FROM ciphertext_queue WHERE owner = :owner")
  fun deleteByOwner(owner: String)

  @Query("DELETE FROM ciphertext_queue WHERE owner = :owner AND groupId = :groupId")
  fun deleteByGroup(
    owner: String,
    groupId: String,
  )

  @Query("SELECT COUNT(*) FROM ciphertext_queue")
  fun count(): Int

  @Query("SELECT * FROM ciphertext_queue WHERE status = :pendingStatus ORDER BY id ASC LIMIT :limit")
  fun listOldestPending(
    limit: Int,
    pendingStatus: String = CiphertextQueueRow.STATUS_PENDING,
  ): List<CiphertextQueueEntity>

  @Query("SELECT * FROM ciphertext_queue_eviction WHERE owner = :owner")
  fun getEviction(owner: String): CiphertextQueueEvictionEntity?

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  fun saveEviction(eviction: CiphertextQueueEvictionEntity)

  @Query("DELETE FROM ciphertext_queue_eviction WHERE owner = :owner AND revision = :revision")
  fun acknowledgeEviction(
    owner: String,
    revision: Long,
  )

  @Query("DELETE FROM ciphertext_queue WHERE id IN (:ids) AND $SUPERSEDED")
  fun deleteSuperseded(ids: List<Long>)

  @Query(
    """
    UPDATE ciphertext_queue
    SET status = :pendingStatus,
        lastAttemptAt = :attemptedAt,
        lastError = :error
    WHERE id IN (:ids)
    """,
  )
  fun requeue(
    ids: List<Long>,
    attemptedAt: Long,
    error: String?,
    pendingStatus: String = CiphertextQueueRow.STATUS_PENDING,
  )
}

private const val SUPERSEDED =
  """
  (
    (role = 'STAY' AND EXISTS (
      SELECT 1 FROM ciphertext_queue AS newer
      WHERE newer.owner IS ciphertext_queue.owner AND newer.clientPointId = ciphertext_queue.clientPointId AND newer.id > ciphertext_queue.id
    ))
    OR (role = 'LIVE' AND EXISTS (
      SELECT 1 FROM ciphertext_queue AS newer
      WHERE newer.role = 'LIVE' AND newer.owner IS ciphertext_queue.owner AND newer.groupId = ciphertext_queue.groupId
        AND newer.epochId = ciphertext_queue.epochId AND newer.senderDeviceId = ciphertext_queue.senderDeviceId
        AND newer.kind = ciphertext_queue.kind AND newer.id > ciphertext_queue.id
    ))
  )
  """
