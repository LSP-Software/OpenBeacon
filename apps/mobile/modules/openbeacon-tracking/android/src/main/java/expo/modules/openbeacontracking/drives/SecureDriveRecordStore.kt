package expo.modules.openbeacontracking.drives

import android.content.Context
import android.util.Log
import expo.modules.openbeacontracking.crypto.DriveRecord
import expo.modules.openbeacontracking.crypto.DriveRecordCodec
import expo.modules.openbeacontracking.crypto.GroupPayloadEncrypt
import expo.modules.openbeacontracking.keys.KeystoreSealer
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

class SecureDriveRecordStore(
  private val file: File,
  private val sealer: KeystoreSealer = KeystoreSealer(KEY_ALIAS),
  private val nowMillis: () -> Long = { System.currentTimeMillis() },
) : DriveRecordStore {
  constructor(context: Context) : this(File(context.applicationContext.noBackupFilesDir, FILE_NAME))

  private var recovered = emptyList<File>()

  class UnreadableDriveRecords(cause: Exception) : Exception("Recorded drives can't be read.", cause)

  @Synchronized
  override fun save(owner: String, record: DriveRecord) {
    val records =
      try {
        read()
      } catch (error: UnreadableDriveRecords) {
        Log.e(TAG, "Setting unreadable recorded drives aside before saving a new one.", error)
        val setAside = generateSequence(1) { it + 1 }.map { File(file.parentFile, "${file.name}$SET_ASIDE$it") }.first { !it.exists() }
        check(file.renameTo(setAside))
        read()
      }
    write(records + (owner to record))
  }

  @Synchronized
  override fun list(owner: String): List<DriveRecord> =
    try {
      read().filter { it.first == owner }.map { it.second }
    } catch (error: UnreadableDriveRecords) {
      Log.e(TAG, "Failed to read recorded drives.", error)
      emptyList()
    }

  @Synchronized
  override fun delete(owner: String, driveIds: Set<String>) {
    write(read().filterNot { it.first == owner && it.second.driveId in driveIds })
  }

  @Synchronized
  override fun clear(owner: String?) {
    if (owner == null) {
      file.delete()
      setAsideFiles().forEach { it.delete() }
      return
    }
    write(read().filterNot { it.first == owner })
  }

  private fun read(): List<Pair<String, DriveRecord>> {
    val current = open(file)
    val opened =
      setAsideFiles().mapNotNull { source ->
        if (nowMillis() - source.lastModified() >= DriveRecordLimits.KEEP_MILLIS) {
          source.delete()
          return@mapNotNull null
        }
        try {
          source to open(source)
        } catch (_: UnreadableDriveRecords) {
          null
        }
      }
    recovered = opened.map { it.first }
    return opened.flatMap { it.second } + current
  }

  private fun setAsideFiles(): List<File> =
    file.parentFile
      ?.listFiles { candidate -> candidate.name.startsWith("${file.name}$SET_ASIDE") }
      .orEmpty()
      .sortedWith(compareBy({ it.lastModified() }, { it.name.removePrefix("${file.name}$SET_ASIDE").toIntOrNull() ?: 0 }))

  private fun open(source: File): List<Pair<String, DriveRecord>> {
    if (!source.exists()) return emptyList()
    return try {
      val array = JSONObject(sealer.open(source.readText())).getJSONArray("records")
      (0 until array.length()).mapNotNull { index ->
        val item = array.getJSONObject(index)
        DriveRecordCodec.decode(GroupPayloadEncrypt.decodeBase64(item.getString("record")))?.let { item.getString("owner") to it }
      }
    } catch (error: Exception) {
      throw UnreadableDriveRecords(error)
    }
  }

  private fun write(records: List<Pair<String, DriveRecord>>) {
    val kept = records.filter { nowMillis() - it.second.end.timeMillis < DriveRecordLimits.KEEP_MILLIS }.takeLast(DriveRecordLimits.MAX_RECORDS)
    if (kept.isEmpty()) {
      if (file.exists()) file.delete()
    } else {
      val array = JSONArray()
      kept.forEach { (owner, record) ->
        val encoded = DriveRecordCodec.encode(record) ?: return@forEach
        array.put(JSONObject().put("owner", owner).put("record", GroupPayloadEncrypt.encodeBase64(encoded)))
      }
      val temporary = File(file.parentFile, "${file.name}.tmp")
      temporary.writeText(sealer.seal(JSONObject().put("records", array).toString()))
      check(temporary.renameTo(file))
    }
    recovered.forEach { it.delete() }
    recovered = emptyList()
  }

  companion object {
    private const val TAG = "SecureDriveRecordStore"
    private const val SET_ASIDE = ".unreadable."
    private const val KEY_ALIAS = "openbeacon_tracking_drive_records_v1"
    private const val FILE_NAME = "openbeacon_drive_records_v1"
  }
}
