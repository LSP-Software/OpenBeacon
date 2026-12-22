import Foundation

struct FlightPosition: Equatable {
  var timeMillis: Int64
  var latitude: Double
  var longitude: Double
}

struct FlightState: Equatable {
  var last: FlightPosition?
  var ground: FlightPosition?
  var airborneRun = 0
  var lastAirborneMillis: Int64?
  var departure: FlightPosition?
  var landedMillis: Int64?
  var slowFixes = 0
  var walkingSince: Int64?
}

enum FlightEventType: String {
  case takeoff = "TAKEOFF"
  case landed = "LANDED"
}

struct FlightEvent: Equatable {
  var type: FlightEventType
  var departure: FlightPosition
  var at: FlightPosition
}

struct FlightStep {
  var flying: Bool
  var event: FlightEvent?
}

final class FlightDetector {
  static let airborneSpeed = 100.0
  static let landedSpeed = 40.0
  static let confirmFixes = 3
  static let confirmLandingFixes = 2
  static let landedHoldMillis: Int64 = 600_000
  static let minJumpMeters = 100_000.0
  static let minJumpSpeed = 300 / 3.6
  static let landedForMillis: Int64 = 1_800_000
  static let walkAwayMillis: Int64 = 180_000
  static let movingSpeed = 0.5
  static let walkingSpeed = 2.2
  static let maxAccuracyMeters = 100.0
  static let maxSilentFlightMillis: Int64 = 6 * 3_600_000
  private static let minTravelledSeconds = 5.0
  private static let maxDerivedSpeedGapSeconds = 120.0
  private static let earthRadiusMeters = 6_371_008.8

  private(set) var state: FlightState

  init(state: FlightState = FlightState()) {
    self.state = state
  }

  func reset() {
    state = FlightState()
  }

  func isFlying(nowMillis: Int64) -> Bool {
    guard let lastAirborne = state.lastAirborneMillis else { return false }
    if let landed = state.landedMillis, nowMillis - landed >= Self.landedHoldMillis { return false }
    return nowMillis - lastAirborne < Self.landedForMillis
  }

  func onFix(_ fix: DriveFix) -> FlightStep {
    let last = state.last
    guard
      let accuracy = fix.accuracy,
      accuracy <= Self.maxAccuracyMeters,
      fix.latitude.isFinite,
      fix.longitude.isFinite,
      last.map({ fix.timeMillis > $0.timeMillis }) ?? true
    else { return FlightStep(flying: isFlying(nowMillis: fix.timeMillis)) }
    let seconds = last.map { Double(fix.timeMillis - $0.timeMillis) / 1_000 }
    let meters = last.map { Self.distanceMeters($0, fix) }
    var speed: Double?
    if let reported = fix.speed, reported.isFinite, reported >= 0 {
      speed = reported
    } else if let seconds, let meters, seconds <= Self.maxDerivedSpeedGapSeconds {
      speed = meters / seconds
    }
    var travelled: Double?
    if let seconds, let meters, seconds >= Self.minTravelledSeconds, seconds <= Self.maxDerivedSpeedGapSeconds, fix.speed == nil || (speed ?? 0) >= Self.landedSpeed {
      travelled = meters / seconds
    }
    let airborne = max(speed ?? 0, travelled ?? 0) >= Self.airborneSpeed
    let airborneRun = airborne ? state.airborneRun + 1 : 0
    let wasFlying = isFlying(nowMillis: fix.timeMillis)
    let unlanded = state.lastAirborneMillis.map { state.landedMillis == nil && fix.timeMillis - $0 < Self.maxSilentFlightMillis } ?? false
    let position = FlightPosition(timeMillis: fix.timeMillis, latitude: fix.latitude, longitude: fix.longitude)
    let ground = airborne ? state.ground : position

    if airborne && unlanded {
      state.last = position
      state.airborneRun = airborneRun
      state.lastAirborneMillis = fix.timeMillis
      state.slowFixes = 0
      state.walkingSince = nil
      return FlightStep(flying: true)
    }
    if airborne && airborneRun >= Self.confirmFixes {
      let departure = state.ground ?? position
      state = FlightState(last: position, ground: state.ground, airborneRun: airborneRun, lastAirborneMillis: fix.timeMillis, departure: departure)
      return FlightStep(flying: true, event: FlightEvent(type: .takeoff, departure: departure, at: position))
    }
    if !airborne, !unlanded, let last, let seconds, let meters, meters >= Self.minJumpMeters, meters / seconds >= Self.minJumpSpeed {
      state = FlightState(last: position, ground: position, lastAirborneMillis: fix.timeMillis, departure: last, landedMillis: fix.timeMillis)
      return FlightStep(flying: true, event: FlightEvent(type: .landed, departure: last, at: position))
    }
    if !wasFlying {
      let departure = state.departure
      state = FlightState(last: position, ground: ground, airborneRun: airborneRun)
      guard unlanded, let departure else { return FlightStep(flying: false) }
      return FlightStep(flying: false, event: FlightEvent(type: .landed, departure: departure, at: position))
    }
    let walking = speed.map { $0 >= Self.movingSpeed && $0 <= Self.walkingSpeed } ?? false
    let walkingSince = walking ? (state.walkingSince ?? fix.timeMillis) : nil
    let slowFixes = (speed.map { $0 < Self.landedSpeed } ?? false) ? state.slowFixes + 1 : 0
    let landing = state.landedMillis == nil && slowFixes >= Self.confirmLandingFixes
    let landedEvent = landing ? state.departure.map { FlightEvent(type: .landed, departure: $0, at: position) } : nil
    if let walkingSince, fix.timeMillis - walkingSince >= Self.walkAwayMillis {
      state = FlightState(last: position, ground: position)
      return FlightStep(flying: false, event: landedEvent)
    }
    state.last = position
    state.ground = ground
    state.airborneRun = airborneRun
    if landing { state.landedMillis = fix.timeMillis }
    state.slowFixes = slowFixes
    state.walkingSince = walkingSince
    return FlightStep(flying: true, event: landedEvent)
  }

  private static func distanceMeters(_ from: FlightPosition, _ to: DriveFix) -> Double {
    let fromLatitude = from.latitude * .pi / 180
    let toLatitude = to.latitude * .pi / 180
    let a =
      pow(sin((toLatitude - fromLatitude) / 2), 2)
      + cos(fromLatitude) * cos(toLatitude) * pow(sin((to.longitude - from.longitude) * .pi / 180 / 2), 2)
    return 2 * earthRadiusMeters * asin(sqrt(min(max(a, 0), 1)))
  }
}
