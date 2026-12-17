import ActivityKit
import Foundation
import WidgetKit
import os
internal import T3VoiceRuntime

/// The app's side of the agent widgets and the run Live Activity. The runtime pod finds it by
/// name, and only in a build that embeds the widget extension.
@objc(MatterAgentActivityBridge)
final class MatterAgentActivityBridge: NSObject, AgentActivityPresenting {
  private var activity: Activity<MatterRunAttributes>?
  /// Every ActivityKit call suspends, so each operation waits for the one before it; otherwise a
  /// chat switch and an end interleave, leaving an activity no reference can end.
  @MainActor private var tail: Task<Void, Never>?

  override init() {
    super.init()
    // JS presents the run again as it starts; anything still up is from an earlier process.
    // Queued first, so it can't end an activity a present has just requested.
    DispatchQueue.main.async {
      self.enqueue {
        for stale in Activity<MatterRunAttributes>.activities {
          await stale.end(nil, dismissalPolicy: .immediate)
        }
      }
    }
  }

  @MainActor private func enqueue(_ operation: @escaping @MainActor () async -> Void) {
    let previous = tail
    tail = Task { @MainActor in
      await previous?.value
      await operation()
    }
  }

  func setSnapshot(_ json: String) {
    MatterWidgetStore.write(Data(json.utf8))
    WidgetCenter.shared.reloadAllTimelines()
  }

  func present(_ content: [String: Any]) {
    let tile = content["tile"] as? [String: Any]
    let step = content["step"] as? [String: Any]
    let text = content["text"] as? [String: Any]
    let state = MatterRunAttributes.ContentState(
      title: content["title"] as? String ?? "",
      project: content["project"] as? String,
      provider: content["provider"] as? String ?? "",
      symbol: tile?["symbol"] as? String ?? "folder.fill",
      tint: tile?["tint"] as? String ?? "systemGray",
      phase: content["phase"] as? String ?? "running",
      status: content["status"] as? String ?? "",
      stepIndex: (step?["index"] as? NSNumber)?.intValue,
      stepCount: (step?["count"] as? NSNumber)?.intValue,
      url: content["url"] as? String ?? "",
      needsYouLabel: text?["needsYou"] as? String ?? "Needs you",
      doneLabel: text?["done"] as? String ?? "Done",
      failedLabel: text?["failed"] as? String ?? "Failed",
      stepOfLabel: text?["stepOf"] as? String ?? "Step {index} of {count}")
    let chatId = content["id"] as? String ?? ""
    let startedAt = (content["startedAt"] as? Double).map { Date(timeIntervalSince1970: $0 / 1000) }
    // A run the app stops hearing about (suspended) reads as out of date after ten minutes.
    let staleDate = Date.now.addingTimeInterval(10 * 60)
    DispatchQueue.main.async {
      self.enqueue {
        await self.show(chatId: chatId, startedAt: startedAt, state: state, staleDate: staleDate)
      }
    }
  }

  @MainActor private func show(
    chatId: String, startedAt: Date?, state: MatterRunAttributes.ContentState, staleDate: Date
  ) async {
    // Past its stale date an activity is `.stale`, still on screen: update or end it, never drop it.
    if let activity, activity.activityState == .active || activity.activityState == .stale {
      if activity.attributes.chatId == chatId {
        await activity.update(ActivityContent(state: state, staleDate: staleDate))
        return
      }
      await activity.end(nil, dismissalPolicy: .immediate)
    }
    activity = nil
    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      liveActivityLog.notice("Run activity skipped: Live Activities are off for Matter")
      return
    }
    do {
      activity = try Activity.request(
        attributes: MatterRunAttributes(chatId: chatId, startedAt: startedAt ?? .now),
        content: ActivityContent(state: state, staleDate: staleDate),
        pushType: nil)
    } catch {
      liveActivityLog.error(
        "Run activity request failed: \(String(describing: error), privacy: .public)")
    }
  }

  func end() {
    DispatchQueue.main.async {
      self.enqueue {
        guard let activity = self.activity else { return }
        self.activity = nil
        await activity.end(nil, dismissalPolicy: .immediate)
      }
    }
  }
}
