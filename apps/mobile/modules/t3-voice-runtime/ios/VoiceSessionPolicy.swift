import Foundation

/// Pure route and echo-protection policy shared across startup and route changes.
enum VoiceRoutePolicy {
  /// Headphones and Bluetooth headsets acoustically isolate playback from the mic.
  static func isHeadphoneRoute(_ routeClass: String) -> Bool {
    routeClass == "headphones" || routeClass == "bluetooth"
  }

  /// Speakerphone / open-air routes with failed hardware AEC automatically enter explicit
  /// take-turns mode rather than running open-mic with broken echo cancellation.
  static func resolveEffectiveMode(
    requestedMode: String,
    routeClass: String,
    processingActive: Bool,
    bargeIn: Bool
  ) -> String {
    if requestedMode == "takeTurns" || !bargeIn { return "takeTurns" }
    if !processingActive && !isHeadphoneRoute(routeClass) { return "takeTurns" }
    return "live"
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
  /// Returns contiguous frames to send (`serverMicSeq + 1 ...`) and any dropped audio gap in ms.
  mutating func prepareReplay(serverMicSeq: UInt32) -> (frames: [(seq: UInt32, data: Data)], droppedMs: Double) {
    if serverMicSeq > ackedSeq { ackedSeq = serverMicSeq }
    entries.removeAll { $0.seq <= serverMicSeq }

    guard let first = entries.first else {
      let gapMs = Double(droppedFrames) * Self.frameMs
      droppedFrames = 0
      nextSeq = serverMicSeq
      return ([], gapMs)
    }

    let missingBetween = first.seq > serverMicSeq + 1 ? Int(first.seq - serverMicSeq - 1) : 0
    if droppedFrames > 0 || missingBetween > 0 {
      let lostFrames = max(droppedFrames, missingBetween) + entries.count
      entries.removeAll(keepingCapacity: false)
      droppedFrames = 0
      nextSeq = serverMicSeq
      return ([], Double(lostFrames) * Self.frameMs)
    }

    // Contiguous tail starting exactly at serverMicSeq + 1: replay with zero lost words.
    var out: [(seq: UInt32, data: Data)] = []
    out.reserveCapacity(entries.count)
    for entry in entries {
      out.append((entry.seq, Self.encodeV2Frame(seq: entry.seq, pcm: entry.pcm)))
    }
    nextSeq = entries.last?.seq ?? serverMicSeq
    return (out, 0)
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
