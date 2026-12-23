import Synchronization

/// Control thread → render thread.
struct PlaybackCommand {
  enum Kind: UInt8 { case start, end, flush, reset }
  var kind: Kind
  var turn: UInt32
  /// start: where the turn's audio begins; end: where it ends; flush: drop everything before.
  var index: Int
}

/// Render thread → control thread.
struct PlaybackEvent {
  enum Kind: UInt8 { case started, drained, stalled, flushed }
  var kind: Kind
  var turn: UInt32
  var epoch: Int
  var at: Double
  var playedFrames: Int
  var stallMs: Double
}

/// The reply player: a 24 kHz jitter buffer and the render function that drains it. The live
/// engine's source node and the offline renderer call the same `render`, so prebuffering,
/// stalls, flushes, route pauses and gain ramps behave the same in tests as on the speaker.
final class PlaybackCore: @unchecked Sendable {
  static let sampleRate = 24_000.0
  static let msPerFrame = 1000.0 / sampleRate
  /// Gain ramps (duck, unduck, barge-in) take 10 ms; a flush fades out over 5 ms.
  static let rampFrames: Float = 240
  static let flushFadeFrames = 120

  let epoch: Int
  /// About 87 s of reply audio: TTS can run far ahead of real time.
  let ring = SampleRing(capacity: 1 << 21)
  let commands = SPSCRing<PlaybackCommand>(capacity: 256, empty: PlaybackCommand(kind: .start, turn: 0, index: 0))
  let events: SPSCRing<PlaybackEvent>
  let targetGain = AtomicFloat(1)
  let prebufferFrames = Atomic<Int>(1440)
  /// Paused during audio route reconfiguration: holds ring readIndex and playedFrames intact.
  let paused = Atomic<Bool>(false)
  /// Incremented on every audio render callback so route recovery can verify the playback clock.
  let renderTicks = Atomic<Int>(0)
  /// The turn whose audio is audible now (started, not drained or flushed), or -1.
  let playingTurn = Atomic<Int>(-1)
  let playedFrames = Atomic<Int>(0)
  /// Epoch ms when the last turn finished playing (drain/flush), for take-turns echo-tail gating.
  let lastPlaybackEndedAtMs = Atomic<Int64>(0)
  let outputLevel = AtomicFloat(0)
  /// Called on the render thread after events were queued; must be real-time safe.
  var eventsPosted: (() -> Void)?
  /// Offline rendering: the epoch ms of the first rendered frame. Live rendering reads host time.
  var virtualStartMs: Double?

  // Render-thread state.
  private var renderedFrames = 0
  private var active = false
  private var started = false
  private var ended = false
  private var rebuffering = false
  private var turn: UInt32 = 0
  private var endIndex = 0
  private var played = 0
  private var stalledAt = -1.0
  private var gain: Float = 1
  private var rampTarget: Float = 1
  private var rampStep: Float = 0

  init(epoch: Int = 0) {
    self.epoch = epoch
    self.events = SPSCRing<PlaybackEvent>(
      capacity: 256,
      empty: PlaybackEvent(kind: .started, turn: 0, epoch: epoch, at: 0, playedFrames: 0, stallMs: 0))
  }

  // MARK: Control thread

  /// Appends little-endian Int16 PCM; returns the number of samples that did not fit.
  func append(pcm: UnsafeRawBufferPointer) -> Int {
    let count = pcm.count / 2
    let w = ring.writeIndex.load(ordering: .relaxed)
    let n = min(count, ring.free())
    for i in 0..<n {
      let value = Int16(littleEndian: pcm.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))
      ring.set(w + i, Float(value) / 32768)
    }
    ring.writeIndex.store(w + n, ordering: .releasing)
    return count - n
  }

  var writePosition: Int { ring.writeIndex.load(ordering: .relaxed) }

  func send(_ command: PlaybackCommand) {
    // 256 slots; control sends a handful per turn, so a full queue means the render side is gone.
    _ = commands.push(command)
  }

  /// Clears orphaned playback state on disconnect/reconnect so an unfinished generation whose
  /// server-side end marker will never arrive cannot hold `playingTurn >= 0` in rebuffering.
  func resetOrphanedPlayback() {
    playingTurn.store(-1, ordering: .relaxed)
    lastPlaybackEndedAtMs.store(0, ordering: .relaxed)
    targetGain.store(1)
    send(PlaybackCommand(kind: .reset, turn: 0, index: writePosition))
  }

  var playedMs: Double { Double(playedFrames.load(ordering: .relaxed)) * PlaybackCore.msPerFrame }

  // MARK: Render thread (no allocation, no locks)

  func render(_ out: UnsafeMutablePointer<Float>, frames: Int, hostTime: UInt64?) {
    let ticks = renderTicks.load(ordering: .relaxed)
    renderTicks.store(ticks &+ 1, ordering: .relaxed)

    let startMs: Double
    if let virtualStartMs {
      startMs = virtualStartMs + Double(renderedFrames) * PlaybackCore.msPerFrame
    } else if let hostTime {
      startMs = Clock.epochMs(hostTime: hostTime)
    } else {
      startMs = Clock.epochMs()
    }
    renderedFrames &+= frames
    var posted = false
    var written = 0
    var cutShort = false

    while let command = commands.pop() {
      switch command.kind {
      case .start:
        let r = ring.readIndex.load(ordering: .relaxed)
        if command.index > r { ring.readIndex.store(command.index, ordering: .releasing) }
        active = true
        started = false
        ended = false
        rebuffering = false
        turn = command.turn
        played = 0
        stalledAt = -1
        gain = targetGain.load()
        rampTarget = gain
        rampStep = 0
        playedFrames.store(0, ordering: .relaxed)
      case .end:
        if active && command.turn == turn {
          ended = true
          endIndex = command.index
        }
      case .flush:
        if active && command.turn == turn {
          if rebuffering && stalledAt >= 0 {
            // Cut short while dry: still report the stall, up to the flush.
            posted = post(.stalled, turn, stalledAt, stallMs: startMs - stalledAt) || posted
          }
          if started && !rebuffering && !cutShort && !paused.load(ordering: .relaxed) {
            // Fade what this cycle would have played over 5 ms instead of clicking.
            var r = ring.readIndex.load(ordering: .relaxed)
            let available = ring.writeIndex.load(ordering: .acquiring) - r
            let n = min(frames, PlaybackCore.flushFadeFrames, available)
            for i in 0..<n {
              out[i] = ring.at(r + i) * gain * Float(n - i) / Float(n)
            }
            r += n
            played += n
            ring.readIndex.store(r, ordering: .releasing)
            written = n
          }
          let r = ring.readIndex.load(ordering: .relaxed)
          if command.index > r { ring.readIndex.store(command.index, ordering: .releasing) }
          cutShort = true
          active = false
          playingTurn.store(-1, ordering: .relaxed)
          lastPlaybackEndedAtMs.store(Int64(startMs + Double(written) * PlaybackCore.msPerFrame), ordering: .relaxed)
          playedFrames.store(played, ordering: .relaxed)
          targetGain.store(1)
          gain = 1
          rampTarget = 1
          rampStep = 0
        }
        let flushedPlayed = command.turn == turn ? played : 0
        posted = post(.flushed, command.turn, startMs + Double(written) * PlaybackCore.msPerFrame, played: flushedPlayed) || posted
      case .reset:
        let r = ring.readIndex.load(ordering: .relaxed)
        if command.index > r { ring.readIndex.store(command.index, ordering: .releasing) }
        active = false
        started = false
        ended = false
        rebuffering = false
        stalledAt = -1
        played = 0
        cutShort = true
        playingTurn.store(-1, ordering: .relaxed)
        lastPlaybackEndedAtMs.store(0, ordering: .relaxed)
        playedFrames.store(0, ordering: .relaxed)
        targetGain.store(1)
        gain = 1
        rampTarget = 1
        rampStep = 0
      }
    }

    if cutShort || !active || paused.load(ordering: .relaxed) {
      fill(out, from: written, to: frames, level: 0)
      if posted { eventsPosted?() }
      return
    }

    var r = ring.readIndex.load(ordering: .relaxed)
    let available = ring.writeIndex.load(ordering: .acquiring) - r
    let limit = ended ? max(0, min(available, endIndex - r)) : available

    if !started || rebuffering {
      if ended && limit == 0 {
        // The queue ran dry exactly where the turn ended: that was the end, not a stall.
        posted = finish(at: rebuffering ? stalledAt : startMs) || posted
        fill(out, from: 0, to: frames, level: 0)
        if posted { eventsPosted?() }
        return
      }
      if limit >= prebufferFrames.load(ordering: .relaxed) || ended {
        if !started {
          started = true
          playingTurn.store(Int(turn), ordering: .relaxed)
          posted = post(.started, turn, startMs) || posted
        } else {
          rebuffering = false
          posted = post(.stalled, turn, stalledAt, stallMs: startMs - stalledAt) || posted
          stalledAt = -1
          // It stopped mid-word: ramp back in rather than click.
          gain = 0
          rampTarget = 0
        }
      } else {
        fill(out, from: 0, to: frames, level: 0)
        if posted { eventsPosted?() }
        return
      }
    }

    let target = targetGain.load()
    if target != rampTarget {
      rampTarget = target
      rampStep = (target - gain) / PlaybackCore.rampFrames
    }
    let n = min(frames, limit)
    var energy: Float = 0
    for i in 0..<n {
      if gain != rampTarget {
        gain += rampStep
        if (rampStep >= 0 && gain >= rampTarget) || (rampStep < 0 && gain <= rampTarget) { gain = rampTarget }
      }
      let sample = ring.at(r + i) * gain
      out[i] = sample
      energy += sample * sample
    }
    if n < frames && !ended {
      // Running dry mid-word: fade the last samples out rather than cut them off.
      let fade = min(n, PlaybackCore.flushFadeFrames)
      for i in 0..<fade { out[n - 1 - i] *= Float(i) / Float(fade) }
    }
    r += n
    played += n
    ring.readIndex.store(r, ordering: .releasing)
    playedFrames.store(played, ordering: .relaxed)
    fill(out, from: n, to: frames, level: frames > 0 ? (energy / Float(frames)).squareRoot() : 0)

    if ended && r >= endIndex {
      posted = finish(at: startMs + Double(n) * PlaybackCore.msPerFrame) || posted
    } else if n < frames {
      rebuffering = true
      stalledAt = startMs + Double(n) * PlaybackCore.msPerFrame
    }
    if posted { eventsPosted?() }
  }

  private func finish(at: Double) -> Bool {
    active = false
    playingTurn.store(-1, ordering: .relaxed)
    lastPlaybackEndedAtMs.store(Int64(at), ordering: .relaxed)
    targetGain.store(1)
    return post(.drained, turn, at)
  }

  private func fill(_ out: UnsafeMutablePointer<Float>, from: Int, to: Int, level: Float) {
    if from < to { (out + from).update(repeating: 0, count: to - from) }
    outputLevel.raise(to: level)
  }

  private func post(
    _ kind: PlaybackEvent.Kind, _ turn: UInt32, _ at: Double, stallMs: Double = 0, played: Int? = nil
  ) -> Bool {
    events.push(
      PlaybackEvent(kind: kind, turn: turn, epoch: epoch, at: at, playedFrames: played ?? self.played, stallMs: stallMs))
    return true
  }
}
