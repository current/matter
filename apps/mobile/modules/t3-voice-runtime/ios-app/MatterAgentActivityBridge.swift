import ActivityKit
import Foundation
import WidgetKit
internal import T3VoiceRuntime

/// The app's side of the agent widgets and the run Live Activity. The runtime pod finds it by
/// name, so a build without the widget extension still installs and simply shows none.
@objc(MatterAgentActivityBridge)
final class MatterAgentActivityBridge: NSObject, AgentActivityPresenting {
  private var activity: Activity<MatterRunAttributes>?

  override init() {
    super.init()
    // JS presents the run again as it starts; anything still up is from an earlier process.
    Task {
      for stale in Activity<MatterRunAttributes>.activities {
        await stale.end(nil, dismissalPolicy: .immediate)
      }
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
    Task { @MainActor in
      if let activity, activity.activityState == .active {
        if activity.attributes.chatId == chatId {
          await activity.update(ActivityContent(state: state, staleDate: staleDate))
          return
        }
        await activity.end(nil, dismissalPolicy: .immediate)
      }
      activity = nil
      guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
      activity = try? Activity.request(
        attributes: MatterRunAttributes(chatId: chatId, startedAt: startedAt ?? .now),
        content: ActivityContent(state: state, staleDate: staleDate),
        pushType: nil)
    }
  }

  func end() {
    Task { @MainActor in
      guard let activity else { return }
      self.activity = nil
      await activity.end(nil, dismissalPolicy: .immediate)
    }
  }
}
