import UIKit
import UserNotifications

enum NoticeSlot: String {
  case compatibility
  case sharingChanged
  case locationPermission
  case locationServices
  case signedOut
}

enum Notice: String {
  case appTooOld
  case serverTooOld
  case selfHostedServerTooOld
  case outOfSync
  case locationPermission
  case locationServices
  case deviceRemoved
  case signedOut
  case sharingResumed
  case sharingChanged

  var slot: NoticeSlot {
    switch self {
    case .appTooOld, .serverTooOld, .selfHostedServerTooOld, .outOfSync: return .compatibility
    case .locationPermission: return .locationPermission
    case .locationServices: return .locationServices
    case .deviceRemoved, .signedOut: return .signedOut
    case .sharingResumed, .sharingChanged: return .sharingChanged
    }
  }

  var title: String {
    switch self {
    case .appTooOld: return "Update OpenBeacon"
    case .serverTooOld, .selfHostedServerTooOld, .outOfSync: return "Location sharing paused"
    case .locationPermission: return "Location sharing stopped"
    case .locationServices: return "Location Services is switched off"
    case .deviceRemoved, .signedOut: return "Signed out of OpenBeacon"
    case .sharingResumed: return "Location sharing turned back on"
    case .sharingChanged: return "Location sharing changed"
    }
  }

  var body: String {
    switch self {
    case .appTooOld: return "This phone has stopped sharing your location. Update the app to start sharing again."
    case .serverTooOld: return "We're updating OpenBeacon's servers. Sharing will start again shortly."
    case .selfHostedServerTooOld: return "Your server needs updating before this phone can share its location again."
    case .outOfSync: return "The app and your server don't match. Open the app for details."
    case .locationPermission: return "OpenBeacon needs your precise location all the time to share it. Tap to turn it back on."
    case .locationServices: return "Your groups can't see where you are until you turn it back on. In Settings, go to Privacy & Security, then Location Services."
    case .deviceRemoved: return "This phone was removed from your account and has stopped sharing your location."
    case .signedOut: return "This phone has stopped sharing your location. Sign in again to keep sharing."
    case .sharingResumed: return "You turned sharing on from another device. Tap to start sharing from this phone."
    case .sharingChanged: return "Sharing was changed from another device. Tap to update this phone."
    }
  }

  var link: String? {
    self == .locationPermission || self == .locationServices ? "openbeacon:///account/overview" : nil
  }
}

enum EventNoticeKind: String, CaseIterable {
  case alert
  case placesChanged
  case groupActivity
  case accountAlert
  case flightAlert

  var tag: String {
    switch self {
    case .alert: return "openbeacon_place_alert"
    case .placesChanged: return "openbeacon_places_changed"
    case .groupActivity: return "openbeacon_group_activity"
    case .accountAlert: return "openbeacon_account_alert"
    case .flightAlert: return "openbeacon_flight_alert"
    }
  }

  var aboutOthers: Bool {
    switch self {
    case .alert, .placesChanged, .groupActivity, .flightAlert: return true
    case .accountAlert: return false
    }
  }
}

final class Notices: NSObject, UNUserNotificationCenterDelegate {
  static let shared = Notices()

  private static let center = UNUserNotificationCenter.current()
  private static let shownOnce: Set<NoticeSlot> = [.locationPermission, .locationServices]
  private static let quietSeconds: TimeInterval = 3_600

  static func authorizationStatus() -> UNAuthorizationStatus {
    let semaphore = DispatchSemaphore(value: 0)
    var status = UNAuthorizationStatus.notDetermined
    center.getNotificationSettings { settings in
      status = settings.authorizationStatus
      semaphore.signal()
    }
    _ = semaphore.wait(timeout: .now() + 2)
    return status
  }

  static func areEnabled() -> Bool {
    [.authorized, .provisional, .ephemeral].contains(authorizationStatus())
  }

  static func requestPermission(_ completion: @escaping (String) -> Void) {
    switch authorizationStatus() {
    case .notDetermined:
      center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
        completion(granted ? "granted" : "denied")
      }
    case .denied:
      completion("blocked")
    default:
      completion("granted")
    }
  }

  static func show(_ notice: Notice) -> Bool {
    if !areEnabled() { return false }
    let defaults = UserDefaults.standard
    let slot = notice.slot
    let showOnce = shownOnce.contains(slot)
    if showOnce && defaults.bool(forKey: alertedKey(slot)) { return true }
    let now = Date().timeIntervalSince1970
    let sinceAlert = now - defaults.double(forKey: alertedAtKey(slot))
    let quiet = slot == .locationServices && sinceAlert >= 0 && sinceAlert < quietSeconds
    let content = UNMutableNotificationContent()
    content.title = notice.title
    content.body = notice.body
    if quiet {
      if #available(iOS 15.0, *) { content.interruptionLevel = .passive }
    } else {
      content.sound = .default
    }
    if let link = notice.link { content.userInfo = ["link": link] }
    center.add(UNNotificationRequest(identifier: identifier(slot), content: content, trigger: nil))
    if showOnce {
      defaults.set(true, forKey: alertedKey(slot))
      if !quiet { defaults.set(now, forKey: alertedAtKey(slot)) }
    }
    return true
  }

  static func showEvent(kind: String, key: String, title: String, body: String?, groupName: String?, link: String) -> Bool {
    guard let kind = EventNoticeKind(rawValue: kind) else { return false }
    if !areEnabled() { return false }
    let content = UNMutableNotificationContent()
    content.title = title
    if let groupName { content.subtitle = groupName }
    if let body { content.body = body }
    content.threadIdentifier = kind.tag
    content.userInfo = ["link": link]
    if kind != .placesChanged { content.sound = .default }
    center.add(UNNotificationRequest(identifier: identifier(kind, key), content: content, trigger: nil))
    return true
  }

  static func clearEvents(keepSecurityAlerts: Bool, _ completion: @escaping () -> Void) {
    let prefixes = EventNoticeKind.allCases.filter { $0.aboutOthers || !keepSecurityAlerts }.map { identifier($0, "") }
    let isCleared = { (id: String) in prefixes.contains { id.hasPrefix($0) } }
    center.getPendingNotificationRequests { pending in
      center.removePendingNotificationRequests(withIdentifiers: pending.map(\.identifier).filter(isCleared))
      center.getDeliveredNotifications { delivered in
        center.removeDeliveredNotifications(withIdentifiers: delivered.map(\.request.identifier).filter(isCleared))
        completion()
      }
    }
  }

  static func dismiss(_ slot: NoticeSlot) {
    center.removeDeliveredNotifications(withIdentifiers: [identifier(slot)])
    if shownOnce.contains(slot) { UserDefaults.standard.removeObject(forKey: alertedKey(slot)) }
  }

  private static func alertedKey(_ slot: NoticeSlot) -> String {
    "openbeacon_notices.\(slot.rawValue)"
  }

  private static func alertedAtKey(_ slot: NoticeSlot) -> String {
    "\(alertedKey(slot)).alertedAt"
  }

  private static func identifier(_ slot: NoticeSlot) -> String {
    "openbeacon_notice.\(slot.rawValue)"
  }

  private static func identifier(_ kind: EventNoticeKind, _ key: String) -> String {
    "\(kind.tag).\(key)"
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) {
    completionHandler([.banner, .list, .sound])
  }

  func userNotificationCenter(
    _ center: UNUserNotificationCenter,
    didReceive response: UNNotificationResponse,
    withCompletionHandler completionHandler: @escaping () -> Void
  ) {
    if let link = response.notification.request.content.userInfo["link"] as? String, let url = URL(string: link) {
      DispatchQueue.main.async { UIApplication.shared.open(url) }
    }
    completionHandler()
  }
}
