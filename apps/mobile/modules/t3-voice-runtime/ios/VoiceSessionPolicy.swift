import Foundation

#if os(iOS)
import AVFoundation
typealias VoiceRouteChangeReason = AVAudioSession.RouteChangeReason
#else
// AVAudioSession is unavailable to the macOS fixture runner.
enum VoiceRouteChangeReason {
  case newDeviceAvailable, oldDeviceUnavailable, categoryChange, override, routeConfigurationChange
}
#endif

/// Pure route and echo-protection policy shared across startup and route changes.
enum VoiceRoutePolicy {
  static func shouldRecover(
    reason: VoiceRouteChangeReason, routeChanged: Bool, isRunning: Bool
  ) -> Bool {
    // Starting voice processing itself posts category, override and configuration changes.
    switch reason {
    case .newDeviceAvailable, .oldDeviceUnavailable: return routeChanged || !isRunning
    default: return false
    }
  }

  /// The server's own rule (`voiceRuntimeWs.ts`): `live` needs echo cancellation and barge-in,
  /// whatever the route; otherwise the two take turns.
  static func resolveEffectiveMode(requestedMode: String, processingActive: Bool, bargeIn: Bool) -> String {
    if requestedMode == "takeTurns" || !bargeIn || !processingActive { return "takeTurns" }
    return "live"
  }

  /// Local verified capture readiness is authoritative over a stale startup `false` echoed by
  /// the server's `ready.voice.captureReady`.
  static func resolveCaptureReady(localCaptureVerified: Bool, serverCaptureReady: Bool?) -> Bool {
    localCaptureVerified || (serverCaptureReady == true)
  }
}

/// Terminal teardown policy for Live Activities.
enum VoiceTeardownPolicy {
  /// Dismiss Live Activities on every terminal teardown/failure/expiry path,
  /// keeping them only across transient session restarts or resumable call pauses.
  static func shouldDismissLiveActivity(reason: String) -> Bool {
    reason != "restart" && reason != "interrupted"
  }
}

/// Tracks emitted runtime status and allows explicit settlement on `ready` (bypassing
/// deduplication across reconnect/resume so UI never stays stuck on "connecting").
struct VoiceStatusTracker: Sendable {
  private(set) var current: String = "connecting"

  mutating func markConnecting() {
    current = "connecting"
  }

  mutating func transition(to next: String, force: Bool = false) -> Bool {
    if !force && current == next { return false }
    current = next
    return true
  }
}

/// Decision produced by post-start / post-route audio health validation.
enum VoiceRouteValidationDecision: Equatable, Sendable {
  case healthy
  case fallbackToTap
  case rebuild(attempt: Int)
  case exhausted(message: String)
}

enum VoiceRouteValidator {
  static func evaluate(
    inputFrameArrived: Bool,
    playbackClockAlive: Bool,
    usingTap: Bool,
    hasMic: Bool,
    rebuildCount: Int,
    maxRebuilds: Int
  ) -> VoiceRouteValidationDecision {
    if playbackClockAlive && inputFrameArrived {
      return .healthy
    }
    if !inputFrameArrived && !usingTap && hasMic {
      return .fallbackToTap
    }
    if rebuildCount < maxRebuilds {
      return .rebuild(attempt: rebuildCount + 1)
    }
    if !inputFrameArrived && !playbackClockAlive {
      return .exhausted(message: "Audio route stopped responding. Tap Try Again.")
    }
    if !inputFrameArrived {
      return .exhausted(message: "Microphone stopped delivering audio on this route. Tap Try Again.")
    }
    return .exhausted(message: "Audio playback stopped responding on this route. Tap Try Again.")
  }
}

/// Server-issued v2 lease credential used to resume a disconnected session within 30 s.
struct VoiceResumeState: Equatable, Sendable {
  let environmentId: String
  let ownerId: String
  let sessionId: String
  var epoch: Int
  var resumeHandle: String
  var micSeq: Int
  var eventSeq: Int
  var playedSamples: Int

  func toDictionary() -> [String: Any] {
    [
      "environmentId": environmentId,
      "ownerId": ownerId,
      "sessionId": sessionId,
      "epoch": epoch,
      "resumeHandle": resumeHandle,
      "micSeq": micSeq,
      "eventSeq": eventSeq,
      "playedSamples": playedSamples,
    ]
  }
}

/// Rejects stale server epochs and duplicate/out-of-order server event sequences.
struct VoiceServerSequenceGate: Sendable {
  private(set) var serverEpoch: Int = 0
  private(set) var lastEventSeq: Int = 0

  mutating func accept(epoch: Int?, eventSeq: Int?) -> Bool {
    if let epoch {
      if epoch < serverEpoch { return false }
      if epoch > serverEpoch { serverEpoch = epoch }
    }
    if let eventSeq {
      if eventSeq <= lastEventSeq { return false }
      lastEventSeq = eventSeq
    }
    return true
  }
}

/// Bounded in-memory unacknowledged mic audio buffer (up to 8 s @ 20 ms/frame = 400 frames).
/// Discards immediately on mute/end, replays contiguously on reconnect, and surfaces any gap
/// honestly if the bound was exceeded while disconnected.
struct UnackedMicBuffer: Sendable {
  struct Entry: Sendable {
    let seq: UInt32
    let pcm: Data
  }

  static let defaultMaxFrames = 400
  static let frameMs = 20.0

  let maxFrames: Int
  private(set) var entries: [Entry] = []
  private(set) var nextSeq: UInt32 = 0
  private(set) var ackedSeq: UInt32 = 0
  private(set) var droppedFrames: Int = 0

  init(maxFrames: Int = defaultMaxFrames) {
    self.maxFrames = max(1, maxFrames)
  }

  var count: Int { entries.count }

  mutating func append(pcm: Data) -> (seq: UInt32, v2Frame: Data) {
    nextSeq &+= 1
    let seq = nextSeq
    entries.append(Entry(seq: seq, pcm: pcm))
    if entries.count > maxFrames {
      let overflow = entries.count - maxFrames
      entries.removeFirst(overflow)
      droppedFrames += overflow
    }
    return (seq, Self.encodeV2Frame(seq: seq, pcm: pcm))
  }

  mutating func acknowledge(through seq: UInt32) {
    if seq > ackedSeq { ackedSeq = seq }
    if !entries.isEmpty {
      entries.removeAll { $0.seq <= ackedSeq }
    }
  }

  /// Drops all buffered audio immediately (mute, end-call, fatal teardown).
  mutating func discardAll(resetNextSeqTo seq: UInt32? = nil) {
    entries.removeAll(keepingCapacity: false)
    droppedFrames = 0
    if let seq {
      nextSeq = seq
      ackedSeq = max(ackedSeq, seq)
    }
  }

  /// Synchronizes with `ready.voice.micSeq` after initial connect or reconnect.
  /// Computes missing audio duration strictly against the authoritative `serverMicSeq`,
  /// retaining every contiguous tail frame after `serverMicSeq` and re-sequencing on true
  /// overflow so the v2 server accepts the recovered tail without closing the socket.
  mutating func prepareReplay(serverMicSeq: UInt32) -> (frames: [Data], droppedMs: Double) {
    if serverMicSeq > ackedSeq { ackedSeq = serverMicSeq }
    entries.removeAll { $0.seq <= serverMicSeq }
    droppedFrames = 0

    // Frames lost to the bound leave a gap the server would refuse, so what is left moves up to it.
    let missing = entries.first.map { $0.seq - serverMicSeq - 1 } ?? 0
    entries = entries.map { Entry(seq: $0.seq - missing, pcm: $0.pcm) }
    nextSeq = entries.last?.seq ?? serverMicSeq
    return (entries.map { Self.encodeV2Frame(seq: $0.seq, pcm: $0.pcm) }, Double(missing) * Self.frameMs)
  }

  /// Returns raw PCM frames (v1 legacy servers without micSeq prefix) and clears the buffer.
  mutating func drainRawPcm() -> [Data] {
    let raw = entries.map(\.pcm)
    entries.removeAll(keepingCapacity: false)
    droppedFrames = 0
    return raw
  }

  static func encodeV2Frame(seq: UInt32, pcm: Data) -> Data {
    var out = Data(capacity: 4 + pcm.count)
    var le = seq.littleEndian
    withUnsafeBytes(of: &le) { out.append(contentsOf: $0) }
    out.append(pcm)
    return out
  }
}

/// Tracks the active barge-in candidate so ducked gain (15%) always restores on timeout or
/// any terminal path (result, flush, drain, mute, stop, route switch).
struct BargeCandidateState: Equatable, Sendable {
  let candidateId: String
  let generationId: UInt32
  let startedAtMs: Double
}
