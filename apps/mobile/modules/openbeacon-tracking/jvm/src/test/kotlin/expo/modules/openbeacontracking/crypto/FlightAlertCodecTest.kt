package expo.modules.openbeacontracking.crypto

import java.nio.charset.StandardCharsets
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import org.json.JSONObject

class FlightAlertCodecTest {
  private val vectors =
    JSONObject(
      javaClass.classLoader!!
        .getResourceAsStream("flight-alert-v1.json")!!
        .bufferedReader(StandardCharsets.UTF_8)
        .readText(),
    )

  private fun point(json: JSONObject) = FlightAlertPoint(json.getLong("time"), json.getDouble("latitude"), json.getDouble("longitude"))

  private fun message(json: JSONObject) =
    FlightAlertMessage(
      type = FlightAlertType.valueOf(json.getString("type")),
      messageId = json.getString("messageId"),
      flightId = json.getString("flightId"),
      departure = point(json.getJSONObject("departure")),
      at = point(json.getJSONObject("at")),
    )

  private fun hex(bytes: ByteArray?) = bytes?.joinToString("") { "%02x".format(it) }

  private fun bytes(hex: String) = ByteArray(hex.length / 2) { hex.substring(it * 2, it * 2 + 2).toInt(16).toByte() }

  private fun cases(name: String) = vectors.getJSONArray(name).let { array -> (0 until array.length()).map { array.getJSONObject(it) } }

  @Test
  fun lengthsMatchTheVectors() {
    assertEquals(vectors.getInt("version"), FlightAlertCodec.VERSION)
    assertEquals(vectors.getInt("length"), FlightAlertCodec.LENGTH)
    assertEquals(vectors.getInt("encryptedLength"), FlightAlertCodec.ENCRYPTED_LENGTH)
  }

  @Test
  fun encodesAndDecodesTheSharedMessages() {
    for (case in cases("encode")) {
      val name = case.getString("name")
      assertEquals(case.getString("hex"), hex(FlightAlertCodec.encode(message(case.getJSONObject("message")))), name)
      assertEquals(message(case.getJSONObject("decoded")), FlightAlertCodec.decode(bytes(case.getString("hex"))), name)
    }
  }

  @Test
  fun refusesTheSharedRejects() {
    for (case in cases("encodeReject")) {
      assertNull(FlightAlertCodec.encode(message(case.getJSONObject("message"))), case.getString("name"))
    }
    for (case in cases("decodeReject")) {
      assertNull(FlightAlertCodec.decode(bytes(case.getString("hex"))), case.getString("name"))
    }
  }

  @Test
  fun sealsToTheSharedCiphertextAndOpensOnlyWithTheSameMetadata() {
    val sealed = vectors.getJSONObject("sealed")
    val epochKey = bytes(sealed.getString("epochKeyHex"))
    val nonce = bytes(sealed.getString("nonceHex"))
    val encode = cases("encode")
    for (case in sealed.getJSONArray("cases").let { array -> (0 until array.length()).map { array.getJSONObject(it) } }) {
      val name = case.getString("name")
      val metadata = case.getJSONObject("metadata")
      val message = message(encode.first { it.getString("name") == name }.getJSONObject("message"))
      val groupId = metadata.getString("groupId")
      val epochId = metadata.getString("epochId")
      val deviceId = metadata.getString("senderDeviceId")
      val result = FlightAlertCodec.seal(message, epochKey, groupId, epochId, deviceId, nonce)!!
      assertEquals(case.getString("ciphertextBase64"), result.ciphertext, name)
      assertEquals(case.getString("aadJson"), String(FlightAlertCodec.associatedData(groupId, epochId, deviceId, message.messageId), Charsets.UTF_8), name)
      assertEquals(message, FlightAlertCodec.open(result, epochKey, groupId, epochId, deviceId), name)
      assertFailsWith<Exception> { FlightAlertCodec.open(result, epochKey, "another_group", epochId, deviceId) }
    }
  }

  @Test
  fun aFlightsTakeoffAndLandingShareOneFlightId() {
    val departure = FlightAlertPoint(1_795_975_200_000L, 51.4700223, -0.4542955)
    assertEquals(FlightAlertCodec.flightId(departure), FlightAlertCodec.flightId(departure.copy()))
    assertEquals(32, FlightAlertCodec.flightId(departure).length)
    assertEquals(false, FlightAlertCodec.flightId(departure) == FlightAlertCodec.flightId(departure.copy(timeMillis = departure.timeMillis + 1)))
  }
}
