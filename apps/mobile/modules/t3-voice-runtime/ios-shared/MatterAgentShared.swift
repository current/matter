import ActivityKit
import Foundation
import Security

/// An agent run in the Dynamic Island and on the Lock Screen. Compiled into the app and the widget
/// extension alike: ActivityKit matches the two by this type's name.
struct MatterRunAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    var title: String
    var project: String?
    var provider: String
    var symbol: String
    var tint: String
    /// running, needs, done or failed.
    var phase: String
    var status: String
    var stepIndex: Int?
    var stepCount: Int?
    var url: String
    var needsYouLabel: String
    var doneLabel: String
    var failedLabel: String
    /// "Step {index} of {count}", in the app's language.
    var stepOfLabel: String
  }

  /// `environmentId:threadId`; another chat is another activity.
  var chatId: String
  var startedAt: Date
}

/// What the Home Screen widgets show, written by the app while it runs.
struct MatterWidgetSnapshot: Codable {
  struct Copy: Codable {
    var needsYou = "Needs you"
    var working = "Working"
    var done = "Done"
    var noChats = "No chats yet"
    var allClear = "Nothing needs you"
    var usageLeft = "Usage left"
    var noUsage = "No usage limits"
    var openMatter = "Open Matter"
    var left = "left"
  }

  struct Tile: Codable, Hashable {
    var symbol: String
    var tint: String
  }

  struct Row: Codable, Hashable, Identifiable {
    var id: String
    var title: String
    var provider: String
    var project: String?
    var tile: Tile
    /// needs, failed, running, quiet, waiting, unread or idle.
    var state: String
    var line: String?
    var at: Double
    var url: String
    /// An Orchestrate chat; absent from older snapshots.
    var orchestrator: Bool?
  }

  struct Activity: Codable {
    var needsYouCount = 0
    var workingCount = 0
    var rows: [Row] = []
  }

  struct Account: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    var driver: String
    var left: Double
    var window: String
    var resetsAt: Double?
  }

  struct Usage: Codable {
    var machine: String?
    /// Opens Usage in the app.
    var url: String?
    var accounts: [Account] = []
  }

  var v = 1
  var updatedAt: Double = 0
  var text = Copy()
  var activity = Activity()
  var usage = Usage()
}

/// The snapshot lives in the app's keychain group: Personal Team builds can't sign an App Group,
/// but the app and its extension share the one keychain group they both carry.
enum MatterWidgetStore {
  private static let service = "matter.widgets"
  private static let account = "snapshot.v1"

  static func write(_ data: Data) {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
    ]
    let attributes: [String: Any] = [
      kSecValueData as String: data,
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
    ]
    if SecItemUpdate(query as CFDictionary, attributes as CFDictionary) == errSecItemNotFound {
      SecItemAdd(query.merging(attributes) { $1 } as CFDictionary, nil)
    }
  }

  static func read() -> MatterWidgetSnapshot? {
    let query: [String: Any] = [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecReturnData as String: true,
      kSecMatchLimit as String: kSecMatchLimitOne,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data
    else { return nil }
    return try? JSONDecoder().decode(MatterWidgetSnapshot.self, from: data)
  }
}
