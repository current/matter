import Foundation

/// Whether this build embeds the widget extension. Without it ActivityKit refuses every request
/// and the widgets don't exist, so the links stay silent and JS offers no Live Activities.
public enum LiveActivitySupport {
  public static let available: Bool = {
    guard let plugIns = Bundle.main.builtInPlugInsURL else { return false }
    return FileManager.default.fileExists(
      atPath: plugIns.appendingPathComponent("MatterVoiceActivity.appex").path)
  }()
}
