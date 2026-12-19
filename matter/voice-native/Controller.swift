import Foundation

/// Command handling and turn bookkeeping. Live, every method runs on `queue`; offline, the
/// renderer calls the same methods from its single thread, with `now` on the virtual clock.
final class Controller: @unchecked Sendable {
  enum Capture {
    case none
    case mic
    case liveInject(LiveInjector)
    case virtualInject(VirtualInjector)
  }

  static let version = "0.1.0"
  /// A torn-down engine costs a restart on the next turn; keep it briefly so back-to-back
  /// replies and the device's output latency tail are not cut.
  static let engineLingerMs = 1000

  let queue = DispatchQueue(label: "matter-voice.control", qos: .userInteractive)
  let writer: Writer
  let playback: PlaybackCore
  let sink: CaptureSink
  let offline: Bool
  var now: () -> Double = Clock.epochMs
  var hotkey: Hotkey?
  var actions: Actions?
  var audio: AudioHost?
  private(set) var outputLatencyMs = 0.0
  private(set) var inputLatencyMs = 0.0
  private(set) var capture = Capture.none

  /// The turn whose audio is in the ring and still wanted.
  private var currentTurn: UInt32?
  /// Turns that will still report drained or flushed from the render side.
  private var awaitingEnd = Set<UInt32>()
  private var flushRequested = Set<UInt32>()
  private var endIndexByTurn: [UInt32: Int] = [:]
  /// Recently finished turns, so their late audio is dropped.
  private var finishedTurns: [UInt32] = []
  private var overflowReported = false
  private var levelTimer: DispatchSourceTimer?
  private var lingerGeneration = 0

  init(writer: Writer, playback: PlaybackCore, sink: CaptureSink, offline: Bool) {
    self.writer = writer
    self.playback = playback
    self.sink = sink
    self.offline = offline
  }

  /// Reads the default devices' latencies (properties only; no IO starts).
  func measureLatencies() {
    outputLatencyMs = SystemInfo.defaultDeviceLatencyMs(input: false)
    inputLatencyMs = SystemInfo.defaultDeviceLatencyMs(input: true)
  }

  func sendHello(catalog: AppCatalog) {
    measureLatencies()
    writer.send([
      "type": "hello", "version": Controller.version, "reportsProcessing": true, "hotkey": hotkey?.mechanism.rawValue ?? "off",
      "outputLatencyMs": outputLatencyMs, "inputLatencyMs": inputLatencyMs,
      "micPermission": SystemInfo.micPermission(), "apps": catalog.names,
    ])
  }

  // MARK: Commands

  func handle(json message: [String: Any]) {
    let type = message["type"] as? String ?? ""
    switch type {
    case "escape-session":
      hotkey?.watchEscape(session: message["sessionId"] as? String, writer: writer)
    case "config":
      if let mode = message["hotkey"] as? String { hotkey?.setEnabled(mode == "right-option") }
      if let ms = (message["prebufferMs"] as? NSNumber)?.doubleValue, ms.isFinite {
        playback.prebufferFrames.store(Int(max(0, min(2000, ms)) * 24), ordering: .relaxed)
      }
      if let silent = message["silentOutput"] as? Bool { audio?.silentOutput = silent }
    case "start-capture":
      sink.allowOverlap.store(message["bargeIn"] as? Bool ?? true, ordering: .relaxed)
      startCapture(requestedAt: (message["requestedAt"] as? NSNumber)?.doubleValue ?? now(),
        inject: message["inject"] as? String)
    case "stop-capture":
      stopCapture(reason: "request")
    case "flush":
      if let turn = turnId(message) { flush(turn) }
    case "end-of-turn-audio":
      if let turn = turnId(message) { endOfTurn(turn) }
    case "duck":
      let gain = (message["gain"] as? NSNumber)?.floatValue ?? CaptureSink.bargeInGain
      playback.targetGain.store(gain.isFinite ? max(0, min(1, gain)) : CaptureSink.bargeInGain)
    case "unduck":
      playback.targetGain.store(1)
    case "action":
      guard let id = message["id"] as? String, let action = message["action"] as? [String: Any] else {
        return writer.sendError("action needs an id and an action")
      }
      guard let actions else { return writer.sendError("actions are unavailable") }
      actions.run(id: id, action: action)
    case "ping":
      writer.send(["type": "pong", "sentAt": (message["sentAt"] as? NSNumber)?.doubleValue ?? 0, "at": now()])
    case "quit":
      shutdown()
    default:
      writer.sendError("unknown command \(type)")
    }
  }

  /// Kind-3 frame: u32 turnId, then 24 kHz Int16 PCM.
  func handle(playbackFrame payload: Data) {
    guard payload.count >= 4 else { return writer.sendError("playback frame without a turn id") }
    let turn = payload.withUnsafeBytes { UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self)) }
    if finishedTurns.contains(turn) { return }
    if currentTurn != turn {
      // Audio of a new turn replaces whatever is still playing.
      for old in awaitingEnd where old != turn { flush(old) }
      currentTurn = turn
      awaitingEnd.insert(turn)
      overflowReported = false
      playback.targetGain.store(1)
      playback.send(PlaybackCommand(kind: .start, turn: turn, index: playback.writePosition))
      activityChanged()
    }
    let dropped = payload.withUnsafeBytes { raw in
      playback.append(pcm: UnsafeRawBufferPointer(rebasing: raw[4...]))
    }
    if dropped > 0 && !overflowReported {
      overflowReported = true
      writer.sendError("reply audio overflowed the playback buffer; dropped \(dropped) samples")
    }
  }

  private func turnId(_ message: [String: Any]) -> UInt32? {
    guard let value = (message["turnId"] as? NSNumber)?.int64Value, value >= 0, value <= Int64(UInt32.max) else {
      writer.sendError("\(message["type"] ?? "command") needs a turnId")
      return nil
    }
    return UInt32(value)
  }

  private func flush(_ turn: UInt32) {
    if currentTurn == turn { currentTurn = nil }
    markFinished(turn)
    if awaitingEnd.contains(turn) {
      // Still audible (possibly past end-of-turn-audio): the render side stops it and reports.
      if flushRequested.insert(turn).inserted {
        // Drop only this turn's audio: a newer turn's may already follow it in the ring.
        let index = endIndexByTurn[turn] ?? playback.writePosition
        playback.send(PlaybackCommand(kind: .flush, turn: turn, index: index))
      }
      return
    }
    // Nothing of it is playing: answer at once so main is never left waiting.
    markFinished(turn)
    sendPlayback(turn, "flushed", at: now(), playedFrames: 0)
  }

  private func endOfTurn(_ turn: UInt32) {
    if currentTurn == turn {
      currentTurn = nil
      markFinished(turn)
      endIndexByTurn[turn] = playback.writePosition
      playback.send(PlaybackCommand(kind: .end, turn: turn, index: playback.writePosition))
      return
    }
    if finishedTurns.contains(turn) { return }
    // A turn that never had audio has nothing to drain.
    markFinished(turn)
    sendPlayback(turn, "drained", at: now(), playedFrames: 0)
  }

  private func markFinished(_ turn: UInt32) {
    if finishedTurns.contains(turn) { return }
    finishedTurns.append(turn)
    if finishedTurns.count > 64 { finishedTurns.removeFirst(finishedTurns.count - 64) }
  }

  // MARK: Render events

  func drainPlaybackEvents() {
    while let event = playback.events.pop() {
      switch event.kind {
      case .started:
        sendPlayback(
          event.turn, "started", at: event.at, playedFrames: event.playedFrames,
          extra: ["audibleAt": event.at + outputLatencyMs])
      case .stalled:
        sendPlayback(event.turn, "stalled", at: event.at, playedFrames: event.playedFrames, extra: ["stallMs": event.stallMs])
      case .drained, .flushed:
        // The first terminal event wins: a flush can race a drain on the render side.
        guard awaitingEnd.remove(event.turn) != nil else { continue }
        flushRequested.remove(event.turn)
        endIndexByTurn.removeValue(forKey: event.turn)
        if currentTurn == event.turn { currentTurn = nil }
        markFinished(event.turn)
        sendPlayback(event.turn, event.kind == .drained ? "drained" : "flushed", at: event.at, playedFrames: event.playedFrames)
        activityChanged()
      }
    }
  }

  private func sendPlayback(_ turn: UInt32, _ name: String, at: Double, playedFrames: Int, extra: [String: Any] = [:]) {
    var message: [String: Any] = [
      "type": "playback", "turnId": Int(turn), "event": name, "at": at,
      "playedMs": Double(playedFrames) * PlaybackCore.msPerFrame,
    ]
    message.merge(extra) { $1 }
    writer.send(message)
  }

  // MARK: Capture

  private func startCapture(requestedAt: Double, inject: String?) {
    if case .none = capture {} else { stopCapture(reason: "request") }
    if let inject {
      let clip: InjectClip
      do { clip = try InjectClip(path: inject) } catch {
        return writer.sendError("cannot inject \(inject): \(error)")
      }
      if offline {
        capture = .virtualInject(VirtualInjector(clip: clip, sink: sink, requestedAt: requestedAt, startMs: now()))
      } else {
        let injector = LiveInjector(clip: clip, sink: sink) { [weak self] in
          self?.queue.async { self?.injectEnded() }
        }
        capture = .liveInject(injector)
        injector.start(requestedAt: requestedAt)
      }
      activityChanged()
      return
    }
    guard !offline, let audio else { return writer.sendError("the mic is unavailable in offline rendering") }
    let permission = SystemInfo.micPermission()
    guard permission == "granted" else {
      return writer.sendError("microphone permission is \(permission); not starting capture")
    }
    do {
      capture = .mic
      try audio.startMic(requestedAt: requestedAt)
      activityChanged()
    } catch {
      capture = .none
      audio.teardown()
      writer.sendError("cannot start the mic: \(error)")
      writer.send(["type": "mic-stopped", "at": now(), "reason": "error"])
      activityChanged()
    }
  }

  func stopCapture(reason: String) {
    switch capture {
    case .none:
      return
    case .mic:
      capture = .none
      audio?.stopMic(playing: !awaitingEnd.isEmpty)
    case .liveInject(let injector):
      capture = .none
      injector.stop()
    case .virtualInject:
      capture = .none
    }
    writer.send(["type": "mic-stopped", "at": now(), "reason": reason])
    activityChanged()
  }

  private func injectEnded() {
    capture = .none
    writer.send(["type": "mic-stopped", "at": now(), "reason": "inject-end"])
    activityChanged()
  }

  /// Offline: sends injected frames due by now.
  func pumpVirtualCapture() {
    guard case .virtualInject(let injector) = capture else { return }
    if injector.pump(now: now()) { injectEnded() }
  }

  // MARK: Engine, levels

  var isActive: Bool {
    if case .none = capture { return !awaitingEnd.isEmpty }
    return true
  }

  /// Starts or stops the level timer and (live) the engine to match what is going on.
  private func activityChanged() {
    let active = isActive
    if !offline {
      if active && levelTimer == nil {
        let timer = DispatchSource.makeTimerSource(queue: queue)
        timer.schedule(deadline: .now(), repeating: .nanoseconds(66_666_667), leeway: .milliseconds(5))
        timer.setEventHandler { [weak self] in self?.tickLevels() }
        levelTimer = timer
        timer.resume()
      } else if !active, let timer = levelTimer {
        timer.cancel()
        levelTimer = nil
      }
    }
    guard let audio else { return }
    let playing = !awaitingEnd.isEmpty
    lingerGeneration += 1
    if playing {
      do { try audio.update(playing: true) } catch { writer.sendError("cannot start playback: \(error)") }
    } else if audio.isRunning {
      let generation = lingerGeneration
      queue.asyncAfter(deadline: .now() + .milliseconds(Controller.engineLingerMs)) { [weak self] in
        guard let self, generation == lingerGeneration, awaitingEnd.isEmpty else { return }
        try? audio.update(playing: false)
      }
    }
  }

  func tickLevels() {
    writer.send(
      ["type": "level", "input": Double(sink.inputLevel.exchange(0)), "output": Double(playback.outputLevel.exchange(0)),
        "playedMs": playback.playedMs],
      droppable: true)
  }

  func engineConfigurationChanged() {
    guard let audio, !audio.rebuild(playing: !awaitingEnd.isEmpty), case .mic = capture else { return }
    capture = .none
    writer.send(["type": "mic-stopped", "at": now(), "reason": "error"])
    activityChanged()
  }

  func shutdown() {
    stopCapture(reason: "request")
    audio?.teardown()
    writer.flush()
    exit(0)
  }
}
