import ActivityKit
import AppIntents
import Foundation
import UIKit
import os
internal import T3VoiceRuntime

/// Where ActivityKit's refusals go: Console.app, filtered by the app's bundle id.
let liveActivityLog = Logger(
  subsystem: Bundle.main.bundleIdentifier ?? "Matter", category: "live-activity")

/// The app's side of the voice Live Activity. The runtime pod finds it by name, and only in a
/// build that embeds the widget extension.
@objc(MatterVoiceActivityBridge)
final class MatterVoiceActivityBridge: NSObject, VoiceActivityPresenting {
  /// A session changes something or ends within 10 minutes. An activity with nothing new for longer
  /// is a call that never came back, or an app that died; the widget then stops its clock.
  private static let staleAfter: TimeInterval = 15 * 60
  /// iOS shows one of an app's activities in the island, the highest scored, and the first started
  /// among equals. An open microphone outranks any chat (`MatterAgentActivityBridge` scores 0).
  private static let relevance = 100.0

  private var activity: Activity<MatterVoiceAttributes>?
  /// Every ActivityKit call suspends, so each operation waits for the one before it.
  @MainActor private var tail: Task<Void, Never>?

  override init() {
    super.init()
    // A session never outlives the process, so any activity still up is from one that crashed.
    // Queued first, so it can't end an activity a present has just requested.
    DispatchQueue.main.async {
      self.enqueue {
        for stale in Activity<MatterVoiceAttributes>.activities {
          await stale.end(nil, dismissalPolicy: .immediate)
        }
      }
    }
    // Swiping the app away ends the session; its activity has to go in the same moment.
    NotificationCenter.default.addObserver(
      forName: UIApplication.willTerminateNotification, object: nil, queue: nil
    ) { _ in
      let ended = DispatchSemaphore(value: 0)
      Task.detached {
        for activity in Activity<MatterVoiceAttributes>.activities {
          await activity.end(nil, dismissalPolicy: .immediate)
        }
        ended.signal()
      }
      _ = ended.wait(timeout: .now() + 2)
    }
  }

  @MainActor private func enqueue(_ operation: @escaping @MainActor () async -> Void) {
    let previous = tail
    tail = Task { @MainActor in
      await previous?.value
      await operation()
    }
  }

  func present(_ content: [String: Any]) {
    present(content, completion: {})
  }

  func present(_ content: [String: Any], completion: @escaping () -> Void) {
    let state = MatterVoiceAttributes.ContentState(
      phase: content["phase"] as? String ?? "connecting",
      label: content["label"] as? String ?? "",
      caption: content["caption"] as? String ?? "",
      captionIsYours: content["captionIsYours"] as? Bool ?? false,
      muted: content["muted"] as? Bool ?? false)
    let startedAt = (content["startedAt"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) }
    let preserveIfActive = content["preserveIfActive"] as? Bool == true
    let content = ActivityContent(
      state: state, staleDate: .now + Self.staleAfter, relevanceScore: Self.relevance)
    DispatchQueue.main.async {
      self.enqueue {
        defer { completion() }
        if let activity = self.activity, activity.activityState == .active {
          if preserveIfActive { return }
          await activity.update(content)
          return
        }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
          liveActivityLog.notice("Voice activity skipped: Live Activities are off for Matter")
          return
        }
        do {
          self.activity = try Activity.request(
            attributes: MatterVoiceAttributes(startedAt: startedAt ?? .now),
            content: content,
            pushType: nil)
        } catch {
          self.activity = nil
          liveActivityLog.error(
            "Voice activity request failed: \(String(describing: error), privacy: .public)")
        }
      }
    }
  }

  func dismiss() {
    DispatchQueue.main.async {
      self.enqueue {
        let current = self.activity
        self.activity = nil
        if let current {
          await current.end(nil, dismissalPolicy: .immediate)
        }
        for stale in Activity<MatterVoiceAttributes>.activities {
          await stale.end(nil, dismissalPolicy: .immediate)
        }
      }
    }
  }
}

/// What the island's and Control Center's intents do, in the app's process. The session itself
/// lives in JavaScript, so each one is handed to it (queued until it listens, on a cold start).
enum VoiceIntentHandler {
  static func toggleMute() async { VoiceIntentInbox.post("toggle-mute") }

  static func end() async { VoiceIntentInbox.post("end") }

  static func start() async throws {
    // An AudioRecordingIntent must show its Live Activity before it returns, or iOS stops it.
    // Preserve an already-active session's Live Activity; if none is active (cold start or after a
    // failed/terminated session dismissed it), show "Connecting…" until JS restarts or dismisses it.
    await VoiceActivityLink.presentAndWait([
      "phase": "connecting",
      "label": String(localized: "Connecting…"),
      "caption": "",
      "captionIsYours": false,
      "muted": false,
      "startedAt": Date.now.timeIntervalSince1970 * 1000,
      "preserveIfActive": true,
    ])
    await VoiceIntentInbox.startAndWait()
  }
}

/// Siri and the Action button find Voice Mode by these.
struct MatterVoiceShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: StartVoiceModeIntent(),
      phrases: ["Talk to \(.applicationName)", "Start Voice Mode in \(.applicationName)"],
      shortTitle: "Voice Mode",
      systemImageName: "waveform")
  }
}
