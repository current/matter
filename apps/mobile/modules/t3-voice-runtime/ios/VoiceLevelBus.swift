import Foundation

/// Live mic and reply levels, shared by the audio runtime and the orb views, so an orb follows the
/// voice on its own frame clock without a trip through JavaScript. The values are the ones the
/// desktop helper's `level` event carries (peak RMS over the last ~66 ms, 0–1 full scale), written
/// about 15 times a second; readers smooth them as the web orbs do.
final class VoiceLevelBus: @unchecked Sendable {
  static let shared = VoiceLevelBus()

  /// Your voice while the mic is open (0 while muted).
  let input = AtomicFloat(0)
  /// The reply as it reaches the speaker.
  let output = AtomicFloat(0)

  func reset() {
    input.store(0)
    output.store(0)
  }
}
