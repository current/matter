import Foundation

/// Shows the running session in the Dynamic Island and on the Lock Screen. The app target
/// implements it (`MatterVoiceActivityBridge`), next to the ActivityKit types the widget shares.
@objc public protocol VoiceActivityPresenting: AnyObject {
  func present(_ content: [String: Any])
  func dismiss()
}

/// Finds the app's presenter by name, so this pod never needs the widget's types.
public enum VoiceActivityLink {
  private static let presenter: VoiceActivityPresenting? = {
    guard LiveActivitySupport.available,
      let type = NSClassFromString("MatterVoiceActivityBridge") as? NSObject.Type
    else { return nil }
    return type.init() as? VoiceActivityPresenting
  }()

  public static func present(_ content: [String: Any]) {
    DispatchQueue.main.async { presenter?.present(content) }
  }

  public static func dismiss() {
    DispatchQueue.main.async { presenter?.dismiss() }
  }
}

/// Requests from the island, the Lock Screen and Control Center (toggle-mute, end, start), held
/// until JavaScript listens: an intent can cold-launch the app before its runtime is up.
public final class VoiceIntentInbox {
  private static let lock = NSLock()
  private static var pending: [String] = []
  private static var deliver: ((String) -> Void)?

  public static func post(_ action: String) {
    lock.lock()
    guard let deliver else {
      // Never dispatch a cold-start recording request that was already cancelled.
      if action == "end" { pending.removeAll() }
      pending.append(action)
      lock.unlock()
      return
    }
    lock.unlock()
    deliver(action)
  }

  static func listen(_ handler: ((String) -> Void)?) {
    lock.lock()
    deliver = handler
    let queued = handler == nil ? [] : pending
    if handler != nil { pending = [] }
    lock.unlock()
    queued.forEach { handler?($0) }
  }
}
