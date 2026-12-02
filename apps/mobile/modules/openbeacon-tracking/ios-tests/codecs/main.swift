import Foundation

var failures = 0

func check(_ condition: Bool, _ message: String) {
  if !condition {
    failures += 1
    print("FAIL: \(message)")
  }
}

let pointVectors = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: Any]
let hex = { (data: Data) in data.map { String(format: "%02x", $0) }.joined() }
let encodePoint = { (point: [String: Any]) -> Data? in
  let battery = point["battery"] as! [String: Any]
  return TrackingPointCodec.encode(
    latitude: (point["latitude"] as! NSNumber).doubleValue,
    longitude: (point["longitude"] as! NSNumber).doubleValue,
    timestampMillis: (point["time"] as! NSNumber).int64Value,
    stayUntilMillis: (point["stayUntil"] as? NSNumber)?.int64Value,
    accuracyMeters: (point["accuracy"] as? NSNumber)?.doubleValue,
    speedMetersPerSecond: (point["speed"] as? NSNumber)?.doubleValue,
    batteryLevel: (battery["level"] as? NSNumber)?.intValue,
    batteryCharging: battery["charging"] as! Bool,
    driveDetectionOff: point["driveDetectionOff"] as? Bool ?? false,
    crashAlertsOff: point["crashAlertsOff"] as? Bool ?? false,
    driveAlertsOff: point["driveAlertsOff"] as? Bool ?? false,
    flight: point["flight"] as? Bool ?? false
  )
}
for vector in pointVectors["encode"] as! [[String: Any]] {
  let encoded = encodePoint(vector["point"] as! [String: Any])
  check(encoded.map(hex) == vector["hex"] as? String, "tracking point \(vector["name"]!): encodes to the shared bytes")
  check(encoded?.count == TrackingPointCodec.length, "tracking point \(vector["name"]!): is \(TrackingPointCodec.length) bytes")
}
for vector in pointVectors["encodeReject"] as! [[String: Any]] {
  check(encodePoint(vector["point"] as! [String: Any]) == nil, "tracking point \(vector["name"]!): is refused")
}
check(
  TrackingPointCodec.encode(
    latitude: 51.5,
    longitude: -0.1,
    timestampMillis: 1_764_000_000_000,
    stayUntilMillis: nil,
    accuracyMeters: 1e300,
    speedMetersPerSecond: 1e300,
    batteryLevel: 50,
    batteryCharging: false
  )?.count == TrackingPointCodec.length,
  "tracking point: a speed and accuracy past every integer are capped instead of crashing"
)

_ = try runDriveRecordCodecChecks(vectorsPath: CommandLine.arguments[2]) { check($0, $1) }

if failures > 0 {
  print("\(failures) tracking point and drive record codec check(s) failed")
  exit(1)
}
print("Tracking point and drive record codec checks passed")
