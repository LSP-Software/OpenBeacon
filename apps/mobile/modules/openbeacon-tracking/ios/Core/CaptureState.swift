import Foundation

struct SharingCaptureState: Equatable {
  static let clockToleranceMs: Int64 = 5_000

  var revisionPrefix = ""
  var paused = false
  var pausedUntil: Int64? = nil
  var resumeAfter: Int64 = 0

  func isPaused(now: Int64) -> Bool {
    paused && (pausedUntil.map { $0 > now } ?? true)
  }

  var isConfirmedIndefinitePause: Bool {
    paused && pausedUntil == nil && !revisionPrefix.isEmpty
  }

  func canCapture(timestamp: Int64, now: Int64) -> Bool {
    !isPaused(now: now) && timestamp > resumeAfter
  }

  func isAtLeastAsRecentAs(_ current: SharingCaptureState) -> Bool {
    let revision = Self.revisionParts(revisionPrefix)
    let previous = Self.revisionParts(current.revisionPrefix)
    return (0...1).allSatisfy { index in
      (index < revision.count ? revision[index] : 0) >= (index < previous.count ? previous[index] : 0)
    }
  }

  func isSame(as other: SharingCaptureState) -> Bool {
    revisionPrefix == other.revisionPrefix
      && paused == other.paused
      && Self.isSameTime(pausedUntil, other.pausedUntil)
      && Self.isSameTime(resumeAfter > 0 ? resumeAfter : nil, other.resumeAfter > 0 ? other.resumeAfter : nil)
  }

  private static func isSameTime(_ first: Int64?, _ second: Int64?) -> Bool {
    guard let first, let second else { return first == second }
    return abs(first - second) < clockToleranceMs
  }

  func canReplace(_ current: SharingCaptureState, confirmedRevision: String) -> Bool {
    (revisionPrefix.isEmpty && paused)
      || (isAtLeastAsRecentAs(current) && isAtLeastAsRecentAs(SharingCaptureState(revisionPrefix: confirmedRevision)))
  }

  static func confirmedRevision(stored: String?, current: SharingCaptureState) -> String {
    stored ?? current.revisionPrefix
  }

  func confirmedRevision(replacing previous: String) -> String {
    revisionPrefix.isEmpty ? previous : revisionPrefix
  }

  private static func revisionParts(_ prefix: String) -> [Int64] {
    var trimmed = Substring(prefix)
    if trimmed.hasPrefix("s") { trimmed = trimmed.dropFirst() }
    if trimmed.hasSuffix(":") { trimmed = trimmed.dropLast() }
    return trimmed.split(separator: ".", omittingEmptySubsequences: false).map { Int64($0) ?? 0 }
  }
}

final class CaptureCommandState {
  private let lock = NSLock()
  private var generation: Int64 = 0

  func start() -> Int64 {
    lock.lock()
    defer { lock.unlock() }
    generation += 1
    return generation
  }

  func stop() {
    lock.lock()
    defer { lock.unlock() }
    generation += 1
  }

  func current() -> Int64 {
    lock.lock()
    defer { lock.unlock() }
    return generation
  }

  func isCurrent(_ command: Int64) -> Bool {
    current() == command
  }
}

struct CaptureRefreshState {
  private var requested: Int64 = 0
  private var completed: Int64 = 0

  mutating func request() {
    requested += 1
  }

  var pending: Int64? {
    requested > completed ? requested : nil
  }

  mutating func complete(_ generation: Int64) {
    completed = max(completed, generation)
  }

  mutating func clear() {
    completed = requested
  }
}

struct LocationPrecisionState {
  static let coarseAfterMs: Int64 = 180_000

  private var neededAt: Int64?
  private(set) var isCoarse = false

  mutating func isNeeded(_ needed: Bool, accuracyMeters: Double?, now: Int64) -> Bool {
    if let accuracy = accuracyMeters, accuracy <= CaptureSamplingPolicy.maxSpeedAccuracyMeters { isCoarse = false }
    guard !needed, let since = neededAt, now >= since else {
      neededAt = now
      return true
    }
    if now - since < Self.coarseAfterMs { return true }
    isCoarse = true
    return false
  }
}

struct BatterySnapshot {
  let level: Int
  let charging: Bool
  let powerSaveMode: Bool
  let levelKnown: Bool
}

enum CaptureSamplingPolicy {
  static let defaultIntervalMs: Int64 = 30_000
  static let movingIntervalMs: Int64 = 10_000
  static let batterySaverDefaultIntervalMs: Int64 = 60_000
  static let batterySaverMovingIntervalMs: Int64 = 20_000
  static let flightIntervalMs: Int64 = 60_000
  static let uploadIntervalMs: Int64 = 60_000
  static let batterySaverUploadIntervalMs: Int64 = 120_000
  static let fastestUploadIntervalMs: Int64 = 10_000
  static let maxDistanceBetweenUploadsMeters = 100.0
  static let nearestFixSlackMs: Int64 = movingIntervalMs / 2
  static let movingSpeedMps = 0.5
  static let maxSpeedAccuracyMeters = 20.0
  static let stationaryDistanceMeters = 25.0
  static let maxCoarseAccuracyMeters = 100.0
  static let maxStationarySkipMs: Int64 = 300_000
  static let lowBatteryLevel = 15

  static func evaluate(
    battery: BatterySnapshot,
    speedMetersPerSecond: Double?,
    accuracyMeters: Double?,
    distanceFromLastQueuedMeters: Double?,
    timeSinceLastQueuedMs: Int64?,
    forcedRefresh: Bool = false,
    lowPowerMode: Bool = false,
    confirmingPlace: Bool = false,
    flying: Bool = false,
    coarseLocation: Bool = false
  ) -> (shouldQueue: Bool, intervalMs: Int64, forceUpload: Bool, uploadIntervalMs: Int64, needsPreciseLocation: Bool) {
    let batterySaver = battery.powerSaveMode || (battery.levelKnown && battery.level <= lowBatteryLevel && !battery.charging)
    let accurate = accuracyMeters.map { $0 <= maxSpeedAccuracyMeters } ?? false
    let trustedSpeed: Double? = accurate ? speedMetersPerSecond : nil
    let coveredMeters: Double? = distanceFromLastQueuedMeters.map { $0 - (accuracyMeters ?? 0) }
    let moving: Bool = {
      if let speed = trustedSpeed { return speed >= movingSpeedMps }
      guard let covered = coveredMeters, let elapsed = timeSinceLastQueuedMs else { return false }
      return covered >= stationaryDistanceMeters && covered >= movingSpeedMps * Double(elapsed) / 1_000
    }()
    let intervalMs: Int64 = {
      if flying { return flightIntervalMs }
      if batterySaver { return moving || confirmingPlace ? batterySaverMovingIntervalMs : batterySaverDefaultIntervalMs }
      return moving || confirmingPlace ? movingIntervalMs : defaultIntervalMs
    }()

    let shouldQueue: Bool = {
      if forcedRefresh { return true }
      guard let distance = distanceFromLastQueuedMeters, let elapsed = timeSinceLastQueuedMs else { return true }
      let movedMeters = coarseLocation && !accurate ? distance - (accuracyMeters ?? 0) : distance
      return elapsed >= maxStationarySkipMs || moving || movedMeters >= stationaryDistanceMeters
    }()

    let nextUploadIntervalMs: Int64 = {
      if batterySaver { return batterySaverUploadIntervalMs }
      guard moving else { return uploadIntervalMs }
      guard !lowPowerMode, let speed = trustedSpeed else { return uploadIntervalMs - nearestFixSlackMs }
      let untilMaxDistanceMs = Int64(maxDistanceBetweenUploadsMeters / speed * 1_000)
      return min(max(untilMaxDistanceMs, fastestUploadIntervalMs), uploadIntervalMs) - nearestFixSlackMs
    }()

    let needsPreciseLocation: Bool = {
      if forcedRefresh || moving || confirmingPlace || flying { return true }
      guard let distance = distanceFromLastQueuedMeters, let accuracy = accuracyMeters else { return true }
      return distance >= stationaryDistanceMeters || accuracy > maxCoarseAccuracyMeters
    }()

    return (
      shouldQueue: shouldQueue,
      intervalMs: intervalMs,
      forceUpload: forcedRefresh,
      uploadIntervalMs: nextUploadIntervalMs,
      needsPreciseLocation: needsPreciseLocation
    )
  }
}

struct PlaceGeofence: Equatable {
  let groupId: String
  let placeId: String
  let latitude: Double
  let longitude: Double
  let radiusMeters: Double
}

struct PlaceCrossing: Equatable {
  let place: PlaceGeofence
  let arrived: Bool
  let occurredAt: Int64
}

final class PlaceDwellDetector {
  static let dwellMs: Int64 = 120_000
  static let arrivalClearDwellMs: Int64 = 45_000
  static let departureClearDwellMs: Int64 = 30_000
  static let maxClearArrivalSpeedMps = 1.0
  static let minClearDepartureSpeedMps = 0.5
  static let boundaryMarginMeters = 30.0
  static let maxAccuracyMeters = 200.0
  private static let earthRadiusMeters = 6_371_008.8

  private struct DwellState {
    let place: PlaceGeofence
    var inside: Bool? = nil
    var candidateInside: Bool? = nil
    var candidateSince: Int64 = 0
    var clearSince: Int64? = nil
    var lastFixAt: Int64 = .min
  }

  private var states: [String: DwellState] = [:]

  func onFix(
    places: [PlaceGeofence],
    latitude: Double,
    longitude: Double,
    accuracyMeters: Double?,
    timestampMillis: Int64,
    speedMetersPerSecond: Double? = nil
  ) -> [PlaceCrossing] {
    let placeIds = Set(places.map(\.placeId))
    states = states.filter { placeIds.contains($0.key) }
    var crossings: [PlaceCrossing] = []
    for place in places {
      if let accuracyMeters, accuracyMeters > min(Self.maxAccuracyMeters, 2 * place.radiusMeters) { continue }
      let existing = states[place.placeId]
      var next = existing?.place == place ? existing! : DwellState(place: place)
      if timestampMillis <= next.lastFixAt { continue }
      let distance = Self.distanceMeters(place.latitude, place.longitude, latitude, longitude)
      let observedInside: Bool? =
        distance <= place.radiusMeters ? true : distance > place.radiusMeters + Self.boundaryMarginMeters ? false : nil
      if let observedInside {
        let clear: Bool = {
          guard let accuracy = accuracyMeters else { return false }
          if observedInside {
            return distance + accuracy <= place.radiusMeters && (speedMetersPerSecond.map { $0 < Self.maxClearArrivalSpeedMps } ?? true)
          }
          return distance - accuracy > place.radiusMeters + Self.boundaryMarginMeters
            && (speedMetersPerSecond.map { $0 >= Self.minClearDepartureSpeedMps } ?? false)
        }()
        if next.inside == nil {
          next.inside = observedInside
          next.candidateInside = nil
        } else if observedInside == next.inside {
          next.candidateInside = nil
        } else if next.candidateInside != observedInside {
          next.candidateInside = observedInside
          next.candidateSince = timestampMillis
          next.clearSince = clear ? timestampMillis : nil
        } else {
          let clearSince: Int64? = clear ? (next.clearSince ?? timestampMillis) : nil
          let clearDwellMs = observedInside ? Self.arrivalClearDwellMs : Self.departureClearDwellMs
          if timestampMillis - next.candidateSince >= Self.dwellMs
            || clearSince.map({ timestampMillis - $0 >= clearDwellMs }) ?? false
          {
            crossings.append(PlaceCrossing(place: place, arrived: observedInside, occurredAt: next.candidateSince))
            next.inside = observedInside
            next.candidateInside = nil
          } else {
            next.clearSince = clearSince
          }
        }
      }
      next.lastFixAt = timestampMillis
      states[place.placeId] = next
    }
    return crossings
  }

  func isConfirming(nowMillis: Int64) -> Bool {
    states.values.contains { $0.candidateInside != nil && nowMillis - $0.candidateSince < Self.dwellMs }
  }

  func reset() {
    states.removeAll()
  }

  static func distanceMeters(_ fromLatitude: Double, _ fromLongitude: Double, _ toLatitude: Double, _ toLongitude: Double) -> Double {
    let radians = { (degrees: Double) in degrees * .pi / 180 }
    let deltaLatitude = radians(toLatitude - fromLatitude)
    let deltaLongitude = radians(toLongitude - fromLongitude)
    let a =
      sin(deltaLatitude / 2) * sin(deltaLatitude / 2) +
      cos(radians(fromLatitude)) * cos(radians(toLatitude)) * sin(deltaLongitude / 2) * sin(deltaLongitude / 2)
    return 2 * earthRadiusMeters * asin(min(1.0, a.squareRoot()))
  }
}
