import ExpoModulesCore
import Foundation

public class T3VoiceRuntimeModule: Module {
  private lazy var runtime = VoiceRuntime { [weak self] event in
    self?.sendEvent("onVoiceEvent", event)
  }

  public func definition() -> ModuleDefinition {
    Name("T3VoiceRuntime")

    Events("onVoiceEvent", "onVoiceIntent")

    /// False when the build left out the widget extension: no Live Activities, no widgets.
    Constant("supportsLiveActivities") { LiveActivitySupport.available }

    OnStartObserving("onVoiceIntent") {
      VoiceIntentInbox.listen { [weak self] action in
        self?.sendEvent("onVoiceIntent", ["action": action])
      }
    }
    OnStopObserving("onVoiceIntent") { VoiceIntentInbox.listen(nil) }

    /// `url` is the runtime socket with its one-use ticket; `inject` and `silent` are for
    /// development runs (a WAV in place of the mic, replies at zero volume).
    Function("start") { (options: [String: Any]) in
      guard let raw = options["url"] as? String, let url = URL(string: raw) else {
        throw VoiceRuntimeError("Voice Mode needs a runtime URL")
      }
      let inject = (options["inject"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      let expectedBotId = (options["expectedBotId"] as? String).flatMap { $0.isEmpty ? nil : $0 }
      let endpointPreset: String = switch options["endpointPreset"] as? String {
      case "fast": "fast"
      case "patient": "patient"
      default: "balanced"
      }
      let voiceMode = (options["voiceMode"] as? String) == "takeTurns" ? "takeTurns" : "live"
      let epoch = (options["epoch"] as? NSNumber)?.intValue ?? 1
      self.runtime.start(
        VoiceRuntime.StartOptions(
          url: url,
          mode: (options["mode"] as? String) == "ptt" ? "ptt" : "handsfree",
          voiceMode: voiceMode,
          endpointPreset: endpointPreset,
          bargeIn: options["bargeIn"] as? Bool ?? true,
          activeThreadId: options["activeThreadId"] as? String,
          expectedBotId: expectedBotId,
          muted: options["muted"] as? Bool == true,
          epoch: epoch,
          sessionId: options["sessionId"] as? String,
          inject: inject,
          silentOutput: options["silent"] as? Bool == true))
    }

    Function("reconnect") { (options: [String: Any]) in
      guard let raw = options["url"] as? String, let url = URL(string: raw) else {
        throw VoiceRuntimeError("Voice Mode needs a reconnect URL")
      }
      let epoch = (options["epoch"] as? NSNumber)?.intValue ?? 0
      self.runtime.reconnect(url: url, epoch: epoch)
    }

    Function("stop") { self.runtime.stop() }

    /// Compiles a style's shader ahead of its first show, so the orb never opens blank.
    Function("prewarmOrb") { (style: String) in
      DispatchQueue.main.async {
        MainActor.assumeIsolated {
          if let style = VoiceOrbStyle(rawValue: style) {
            _ = VoiceOrbPipelines.shared.pipeline(for: style) {}
          }
        }
      }
    }
    /// The session in the Dynamic Island and on the Lock Screen; JS sends it only when it changes.
    Function("presentActivity") { (content: [String: Any]) in VoiceActivityLink.present(content) }
    Function("dismissActivity") { VoiceActivityLink.dismiss() }
    /// The Home Screen widgets' snapshot and the agent run's Live Activity; JS sends each only
    /// when it changes.
    Function("setWidgetSnapshot") { (json: String) in AgentActivityLink.setSnapshot(json) }
    Function("presentRunActivity") { (content: [String: Any]) in AgentActivityLink.present(content) }
    Function("endRunActivity") { AgentActivityLink.end() }
    Function("setMuted") { (muted: Bool) in self.runtime.setMuted(muted) }
    Function("stopSpeech") { self.runtime.stopSpeech() }
    Function("cancelWork") { (taskId: String) in self.runtime.cancelWork(taskId) }
    Function("cancel") { self.runtime.cancel() }
    Function("cancelLaunch") { self.runtime.cancelLaunch() }
    Function("pttEnd") { self.runtime.pttEnd() }

    OnDestroy {
      self.runtime.stop()
      VoiceActivityLink.dismiss()
    }

    View(VoiceOrbView.self) {
      Prop("orbStyle") { (view: VoiceOrbView, value: String) in view.setOrbStyle(value) }
      Prop("orbState") { (view: VoiceOrbView, value: String) in view.setOrbState(value) }
      Prop("still") { (view: VoiceOrbView, value: Bool) in view.setStill(value) }
      Prop("sphereDiameter") { (view: VoiceOrbView, value: Double) in view.setSphereDiameter(value) }
    }
  }
}
