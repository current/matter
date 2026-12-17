import Foundation

/// The Home Screen widgets' snapshot and the agent run's Live Activity. The app target implements
/// it (`MatterAgentActivityBridge`), next to the ActivityKit types the widget extension shares.
@objc public protocol AgentActivityPresenting: AnyObject {
  func setSnapshot(_ json: String)
  func present(_ content: [String: Any])
  func end()
}

/// Finds the app's presenter by name, so this pod never needs the widget's types.
public enum AgentActivityLink {
  private static let presenter: AgentActivityPresenting? = {
    guard LiveActivitySupport.available,
      let type = NSClassFromString("MatterAgentActivityBridge") as? NSObject.Type
    else { return nil }
    return type.init() as? AgentActivityPresenting
  }()

  public static func setSnapshot(_ json: String) {
    DispatchQueue.main.async { presenter?.setSnapshot(json) }
  }

  public static func present(_ content: [String: Any]) {
    DispatchQueue.main.async { presenter?.present(content) }
  }

  public static func end() {
    DispatchQueue.main.async { presenter?.end() }
  }
}
