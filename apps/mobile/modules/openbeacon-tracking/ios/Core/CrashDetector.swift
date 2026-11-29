import Foundation

struct CrashSuspicion: Equatable {
  var timeMillis: Int64
  var latitude: Double
  var longitude: Double
  var speedBefore: Double
}

final class CrashDetector {
  static let gateSpeed = 40 / 3.6
  static let spikeMagnitude = 4 * 9.80665
  static let gateAgeMillis: Int64 = 5_000
  static let batterySaverGateAgeMillis: Int64 = 25_000
  static let settleMillis: Int64 = 3_000
  static let stillSpeed = 2.0
  static let stillMillis: Int64 = 15_000
  static let giveUpMillis: Int64 = 60_000
  static let quietAfterMillis: Int64 = 300_000
  private static let keepFixesMillis: Int64 = 120_000

  private struct SeenFix {
    var fix: DriveFix
    var inDrive: Bool
    var accurate: Bool
  }

  private enum Outcome {
    case wait
    case drop
    case crash(CrashSuspicion)
  }

  private let isAlertOpen: () -> Bool
  private var fixes: [SeenFix] = []
  private var spikes: [Int64] = []
  private var quietUntilMillis = Int64.min
  private static let maxPendingSpikes = 32

  init(isAlertOpen: @escaping () -> Bool = { false }) {
    self.isAlertOpen = isAlertOpen
  }

  func onFix(_ fix: DriveFix, inDrive: Bool) -> CrashSuspicion? {
    guard fix.speed != nil else { return nil }
    if let last = fixes.last, fix.timeMillis <= last.fix.timeMillis { return nil }
    let accurate = fix.accuracy.map { $0 <= DriveDetector.maxAccuracyMeters } ?? false
    fixes.append(SeenFix(fix: fix, inDrive: inDrive, accurate: accurate))
    fixes.removeAll { fix.timeMillis - $0.fix.timeMillis > Self.keepFixesMillis }
    return evaluate(timeMillis: fix.timeMillis)
  }

  func onMotion(timeMillis: Int64, magnitude: Double) -> CrashSuspicion? {
    guard magnitude >= Self.spikeMagnitude, timeMillis >= quietUntilMillis else { return onTime(nowMillis: timeMillis) }
    guard !spikes.contains(where: { abs($0 - timeMillis) <= Self.settleMillis }) else { return nil }
    spikes.append(timeMillis)
    spikes.sort()
    if spikes.count > Self.maxPendingSpikes { spikes.removeFirst() }
    return evaluate(timeMillis: timeMillis)
  }

  func onTime(nowMillis: Int64) -> CrashSuspicion? {
    guard let first = spikes.first, nowMillis >= first + Self.giveUpMillis else { return nil }
    return evaluate(timeMillis: nowMillis)
  }

  func reset() {
    fixes.removeAll()
    spikes.removeAll()
    quietUntilMillis = Int64.min
  }

  private func evaluate(timeMillis: Int64) -> CrashSuspicion? {
    guard let latest = fixes.last?.fix.timeMillis else { return nil }
    let now = max(latest, timeMillis)
    for spike in spikes where latest >= spike || now >= spike + Self.giveUpMillis {
      switch judge(spike: spike, now: now) {
      case .wait:
        continue
      case .drop:
        spikes.removeAll { $0 == spike }
      case .crash(let suspicion):
        if isAlertOpen() {
          spikes.removeAll { $0 == spike }
          continue
        }
        spikes.removeAll()
        quietUntilMillis = spike + Self.quietAfterMillis
        return suspicion
      }
    }
    return nil
  }

  private func judge(spike: Int64, now: Int64) -> Outcome {
    if spike < quietUntilMillis { return .drop }
    guard let gate = fixes.last(where: { $0.accurate && $0.fix.timeMillis <= spike }) else { return .drop }
    let maxAge = gate.fix.batterySaver ? Self.batterySaverGateAgeMillis : Self.gateAgeMillis
    guard gate.inDrive, (gate.fix.speed ?? 0) >= Self.gateSpeed, spike - gate.fix.timeMillis <= maxAge else { return .drop }
    let after = fixes.filter { $0.fix.timeMillis > spike + Self.settleMillis && $0.fix.timeMillis <= spike + Self.giveUpMillis }
    if after.contains(where: { ($0.fix.speed ?? 0) >= Self.stillSpeed }) { return .drop }
    if !after.contains(where: { $0.fix.timeMillis >= spike + Self.stillMillis }) && now < spike + Self.giveUpMillis { return .wait }
    let spot = after.first(where: { $0.accurate })?.fix ?? gate.fix
    return .crash(CrashSuspicion(timeMillis: spike, latitude: spot.latitude, longitude: spot.longitude, speedBefore: gate.fix.speed ?? 0))
  }
}
