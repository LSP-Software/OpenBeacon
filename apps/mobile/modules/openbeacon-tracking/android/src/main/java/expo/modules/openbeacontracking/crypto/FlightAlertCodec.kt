package expo.modules.openbeacontracking.crypto

import com.google.crypto.tink.aead.internal.InsecureNonceXChaCha20Poly1305
import java.nio.ByteBuffer
import java.security.MessageDigest
import java.security.SecureRandom
import kotlin.math.abs
import kotlin.math.roundToLong

enum class FlightAlertType { TAKEOFF, LANDED }

data class FlightAlertPoint(
  val timeMillis: Long,
  val latitude: Double,
  val longitude: Double,
)

data class FlightAlertMessage(
  val type: FlightAlertType,
  val messageId: String,
  val flightId: String,
  val departure: FlightAlertPoint,
  val at: FlightAlertPoint,
)

data class SealedFlightAlert(
  val messageId: String,
  val nonce: String,
  val ciphertext: String,
)

object FlightAlertCodec {
  const val KIND = "flight"
  const val VERSION = 1
  const val LENGTH = 64
  const val ENCRYPTED_LENGTH = LENGTH + 16
  private const val END = 62
  private const val MAX_TIME_MILLIS = (1L shl 48) - 1
  private val idPattern = Regex("^[0-9a-f]{32}$")
  private val secureRandom = SecureRandom()

  fun newId(): String = ByteArray(16).also { secureRandom.nextBytes(it) }.joinToString("") { "%02x".format(it) }

  fun flightId(departure: FlightAlertPoint): String =
    MessageDigest
      .getInstance("SHA-256")
      .digest("openbeacon.flight-id.v1:${departure.timeMillis}:${departure.latitude}:${departure.longitude}".toByteArray(Charsets.UTF_8))
      .copyOf(16)
      .joinToString("") { "%02x".format(it) }

  private fun ByteBuffer.putPoint(point: FlightAlertPoint): ByteBuffer {
    require(point.timeMillis in 1..MAX_TIME_MILLIS)
    return putShort((point.timeMillis ushr 32).toShort())
      .putInt(point.timeMillis.toInt())
      .putInt(e7(point.latitude, 90.0))
      .putInt(e7(point.longitude, 180.0))
  }

  private fun ByteBuffer.getPoint(offset: Int): FlightAlertPoint? {
    val time = (getShort(offset).toLong() and 0xFFFF shl 32) or (getInt(offset + 2).toLong() and 0xFFFF_FFFF)
    val latitude = getInt(offset + 6)
    val longitude = getInt(offset + 10)
    if (time == 0L || abs(latitude.toLong()) > 900_000_000L || abs(longitude.toLong()) > 1_800_000_000L) return null
    return FlightAlertPoint(time, latitude / 1e7, longitude / 1e7)
  }

  private fun e7(
    value: Double,
    limit: Double,
  ): Int {
    require(value.isFinite() && abs(value) <= limit)
    return (value * 1e7).roundToLong().toInt()
  }

  private fun idBytes(id: String) = ByteArray(16) { id.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

  fun encode(message: FlightAlertMessage): ByteArray? =
    try {
      require(idPattern.matches(message.messageId) && idPattern.matches(message.flightId))
      require(message.at.timeMillis >= message.departure.timeMillis)
      ByteBuffer
        .allocate(LENGTH)
        .put(VERSION.toByte())
        .put((message.type.ordinal + 1).toByte())
        .put(idBytes(message.messageId))
        .put(idBytes(message.flightId))
        .putPoint(message.departure)
        .putPoint(message.at)
        .array()
    } catch (error: IllegalArgumentException) {
      null
    }

  fun decode(bytes: ByteArray): FlightAlertMessage? {
    if (bytes.size != LENGTH || bytes[0].toInt() != VERSION) return null
    val type = FlightAlertType.entries.getOrNull(bytes[1].toInt() - 1) ?: return null
    if ((END until LENGTH).any { bytes[it].toInt() != 0 }) return null
    val buffer = ByteBuffer.wrap(bytes)
    val departure = buffer.getPoint(34) ?: return null
    val at = buffer.getPoint(48) ?: return null
    if (at.timeMillis < departure.timeMillis) return null
    return FlightAlertMessage(
      type = type,
      messageId = bytes.copyOfRange(2, 18).joinToString("") { "%02x".format(it) },
      flightId = bytes.copyOfRange(18, 34).joinToString("") { "%02x".format(it) },
      departure = departure,
      at = at,
    )
  }

  fun associatedData(
    groupId: String,
    epochId: String,
    senderDeviceId: String,
    messageId: String,
  ): ByteArray = GroupPayloadEncrypt.buildAssociatedData(groupId, epochId, KIND, senderDeviceId, messageId = messageId)

  fun seal(
    message: FlightAlertMessage,
    epochKey: ByteArray,
    groupId: String,
    epochId: String,
    senderDeviceId: String,
    nonce: ByteArray? = null,
  ): SealedFlightAlert? {
    val plaintext = encode(message) ?: return null
    require(epochKey.size == GroupPayloadEncrypt.EPOCH_KEY_LENGTH) { "Invalid epoch key length." }
    val resolvedNonce = nonce ?: ByteArray(GroupPayloadEncrypt.NONCE_LENGTH).also { secureRandom.nextBytes(it) }
    require(resolvedNonce.size == GroupPayloadEncrypt.NONCE_LENGTH) { "Invalid nonce length." }
    val ciphertext = InsecureNonceXChaCha20Poly1305(epochKey).encrypt(resolvedNonce, plaintext, associatedData(groupId, epochId, senderDeviceId, message.messageId))
    return SealedFlightAlert(
      messageId = message.messageId,
      nonce = GroupPayloadEncrypt.encodeBase64(resolvedNonce),
      ciphertext = GroupPayloadEncrypt.encodeBase64(ciphertext),
    )
  }

  fun open(
    sealed: SealedFlightAlert,
    epochKey: ByteArray,
    groupId: String,
    epochId: String,
    senderDeviceId: String,
  ): FlightAlertMessage {
    val plaintext =
      InsecureNonceXChaCha20Poly1305(epochKey).decrypt(
        GroupPayloadEncrypt.decodeBase64(sealed.nonce),
        GroupPayloadEncrypt.decodeBase64(sealed.ciphertext),
        associatedData(groupId, epochId, senderDeviceId, sealed.messageId),
      )
    val message = decode(plaintext) ?: throw IllegalArgumentException("Unreadable flight alert.")
    require(message.messageId == sealed.messageId) { "Unreadable flight alert." }
    return message
  }
}
