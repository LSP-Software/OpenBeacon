import Foundation

func runFlightDetectorChecks(casesPath: String, check: (Bool, String) -> Void) throws {
  let file = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: casesPath))) as! [String: Any]
  let startTime = (file["startTime"] as! NSNumber).int64Value
  let origin = file["origin"] as! [String: NSNumber]
  let latitude = origin["latitude"]!.doubleValue
  let metresPerDegree = 111_320.0 * cos(latitude * .pi / 180)

  for testCase in file["cases"] as! [[String: Any]] {
    let name = testCase["name"] as! String
    var longitude = origin["longitude"]!.doubleValue
    var time = startTime
    var detector = FlightDetector()
    var flying = false
    var events: [String] = []
    let record = { (step: FlightStep) -> Bool in
      if let event = step.event {
        events.append("\(event.type.rawValue) \((event.at.timeMillis - startTime) / 1_000) \((event.departure.timeMillis - startTime) / 1_000)")
      }
      return step.flying
    }
    for (index, step) in (testCase["steps"] as! [[String: Any]]).enumerated() {
      if let move = step["move"] as? [String: Any] {
        let speed = (move["speed"] as! NSNumber).doubleValue
        let every = (move["every"] as! NSNumber).int64Value
        for _ in 0..<(move["count"] as! NSNumber).intValue {
          time += every * 1_000
          longitude += speed * Double(every) / metresPerDegree
          flying = record(detector.onFix(
            DriveFix(
              timeMillis: time,
              latitude: latitude,
              longitude: longitude,
              speed: (move["reportSpeed"] as? Bool ?? true) ? ((move["reportedSpeed"] as? NSNumber)?.doubleValue ?? speed) : nil,
              accuracy: (move["accuracy"] as? NSNumber)?.doubleValue ?? 5,
              batterySaver: false
            )
          ))
        }
      } else if let jump = step["jump"] as? [String: NSNumber] {
        time += jump["after"]!.int64Value * 1_000
        longitude += jump["metres"]!.doubleValue / metresPerDegree
        flying = record(detector.onFix(DriveFix(timeMillis: time, latitude: latitude, longitude: longitude, speed: 0, accuracy: 5, batterySaver: false)))
      } else if step["restore"] != nil {
        detector = FlightDetector(state: detector.state)
      } else if let expect = step["expect"] as? [String: Any] {
        check(flying == expect["flying"] as! Bool, "\(name): flying at step \(index)")
      }
    }
    let expected = (testCase["events"] as! [[String: Any]]).map {
      "\($0["type"] as! String) \(($0["at"] as! NSNumber).int64Value) \(($0["departure"] as! NSNumber).int64Value)"
    }
    check(events == expected, "\(name): events \(events) should be \(expected)")
  }
}
