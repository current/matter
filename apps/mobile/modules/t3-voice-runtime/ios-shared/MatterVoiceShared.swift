import ActivityKit
import AppIntents
import Foundation

/// A running Voice Mode session as the Dynamic Island and the Lock Screen show it. Compiled into
/// the app and the widget extension alike: ActivityKit matches the two by this type's name.
struct MatterVoiceAttributes: ActivityAttributes {
  struct ContentState: Codable, Hashable {
    /// connecting, listening, hearing, thinking, speaking, working, muted, paused or error.
    var phase: String
    /// The state in words, in the app's language.
    var label: String
    /// The newest line: what was heard, or the reply.
    var caption: String
    var captionIsYours: Bool
    var muted: Bool
  }

  var startedAt: Date
}

/// Mutes or unmutes the running session from the island or the Lock Screen, in the app's process.
struct ToggleVoiceMuteIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Mute Voice Mode"
  static let isDiscoverable = false

  func perform() async throws -> some IntentResult {
    await VoiceIntentHandler.toggleMute()
    return .result()
  }
}

/// Ends the running session; its words still land in the chat, as an End in the app does.
struct EndVoiceModeIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "End Voice Mode"
  static let isDiscoverable = false

  func perform() async throws -> some IntentResult {
    await VoiceIntentHandler.end()
    return .result()
  }
}

/// Starts Voice Mode without opening the app: the Control Center control and the Action button.
/// It talks about the last chat, or none when there isn't one.
struct StartVoiceModeIntent: AudioRecordingIntent {
  static let title: LocalizedStringResource = "Start Voice Mode"
  static let description = IntentDescription("Talk with Matter about your last chat.")

  func perform() async throws -> some IntentResult {
    try await VoiceIntentHandler.start()
    return .result()
  }
}
