import AVFoundation
import Foundation
import Synchronization

/// Voice Mode's runtime on the phone: what the desktop's `matter-voice` helper and Electron main's
/// bridge (matter/voice-assistant/runtimeBridge.ts) do together, in one place. The mic streams
/// straight to the server's runtime socket and reply audio straight into the player, so no audio
/// crosses into JavaScript; JS gets the same `VoiceBridgeEvent`s the desktop renderer gets, plus
/// `system` (interruptions) and `route` events.
final class VoiceRuntime: NSObject, VoiceCaptureOutput, URLSessionWebSocketDelegate, @unchecked Sendable {
  typealias Emit = @Sendable ([String: Any]) -> Void

  struct StartOptions {
    let url: URL
    let mode: String
    let activeThreadId: String?
    /// The session starts muted (you muted while it connected, or before a call paused it).
    let muted: Bool
    /// Development only: a 16 kHz mono WAV read in place of the mic.
    let inject: String?
    /// Development only: replies play at zero volume.
    let silentOutput: Bool
  }

  /// A reply waits for this much audio before it starts, to ride over network jitter (desktop's).
  static let prebufferMs = 80.0
  private let queue = DispatchQueue(label: "matter-voice.runtime", qos: .userInteractive)
  private let emit: Emit

  private var session: Session?
  private var observers: [NSObjectProtocol] = []
  /// Mute as last asked, kept across the gap before a session exists (a ticket fetch, the
  /// microphone prompt), so a session never opens the mic you muted.
  private var muted = false
  /// Bumped by every start and stop, so a microphone prompt answered after End starts nothing.
  private var generation = 0

  private final class Session {
    let options: StartOptions
    let playback = PlaybackCore()
    let sink: CaptureSink
    var host: VoiceAudioHost?
    var injector: LiveInjector?
    var urlSession: URLSession?
    var socket: URLSessionWebSocketTask?
    var open = false
    var closed = false
    var pendingMic: [Data] = []
    let requestedAt: Double
    var micReadyMs: Double?
    /** Latency trace: an interim transcript was logged for the turn being heard. */
    var tracedInterim = false
    var tracedReply = false
    var connectMs: Double?
    var speechEnds: [Double] = []
    var audibleAt: [UInt32: Double] = [:]
    // Turn bookkeeping, as the desktop helper's Controller keeps it.
    var currentTurn: UInt32?
    var awaitingEnd = Set<UInt32>()
    var flushRequested = Set<UInt32>()
    var endIndexByTurn: [UInt32: Int] = [:]
    var finishedTurns: [UInt32] = []
    var overflowReported = false
    var levelTimer: DispatchSourceTimer?
    let eventsWake = WakeSignal()
    let eventsStop = Atomic<Bool>(false)
    var status = "connecting"

    init(options: StartOptions, requestedAt: Double) {
      self.options = options
      self.requestedAt = requestedAt
      sink = CaptureSink(playback: playback)
    }
  }

  init(emit: @escaping Emit) {
    self.emit = emit
    super.init()
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil) {
        [weak self] note in
        let info = note.userInfo ?? [:]
        let type = (info[AVAudioSessionInterruptionTypeKey] as? UInt).flatMap(AVAudioSession.InterruptionType.init)
        let options = AVAudioSession.InterruptionOptions(
          rawValue: (info[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0)
        self?.queue.async { self?.interruption(type: type, shouldResume: options.contains(.shouldResume)) }
      })
    observers.append(
      center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil) {
        [weak self] _ in
        self?.queue.async { self?.emitRoute() }
      })
    observers.append(
      center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: nil) {
        [weak self] _ in
        self?.queue.async {
          guard self?.session != nil else { return }
          self?.emit(["type": "error", "message": "The audio system restarted. Start Voice Mode again."])
          self?.stopLocked(reason: "error")
        }
      })
  }

  deinit {
    observers.forEach(NotificationCenter.default.removeObserver)
  }

  // MARK: Commands (any thread)

  func start(_ options: StartOptions) {
    queue.async {
      self.generation += 1
      self.muted = options.muted
      self.startLocked(options, generation: self.generation)
    }
  }

  func stop() {
    queue.async {
      self.generation += 1
      self.stopLocked(reason: "request")
    }
  }

  func setMuted(_ muted: Bool) {
    queue.async {
      self.muted = muted
      guard let session = self.session else { return }
      session.sink.muted.store(muted, ordering: .relaxed)
      if muted { VoiceLevelBus.shared.input.store(0) }
    }
  }

  func cancel() { queue.async { self.sendServer(["type": "cancel"]) } }
  func cancelLaunch() { queue.async { self.sendServer(["type": "cancel-launch"]) } }
  func pttEnd() { queue.async { self.sendServer(["type": "ptt-end", "at": Clock.epochMs()]) } }

  var isActive: Bool { queue.sync { session != nil } }

  // MARK: Session

  private func startLocked(_ options: StartOptions, generation: Int) {
    guard generation == self.generation else { return }
    if session != nil { stopLocked(reason: "restart") }
    if options.inject == nil {
      switch AVAudioApplication.shared.recordPermission {
      case .granted:
        break
      case .undetermined:
        AVAudioApplication.requestRecordPermission { [weak self] granted in
          self?.queue.async {
            if granted { self?.startLocked(options, generation: generation) } else { self?.emit(["type": "mic-permission", "permission": "denied"]) }
          }
        }
        return
      default:
        emit(["type": "mic-permission", "permission": "denied"])
        return
      }
    }
    let current = Session(options: options, requestedAt: Clock.epochMs())
    session = current
    current.sink.muted.store(muted, ordering: .relaxed)
    current.playback.prebufferFrames.store(Int(VoiceRuntime.prebufferMs * 24), ordering: .relaxed)
    current.sink.output = self
    setStatus(current, "connecting")

    // The socket's handshake runs while audio starts; mic frames wait in `pendingMic` until it opens.
    // Ephemeral: the socket keeps no cookies or cache, and Expo's dev launcher only hooks
    // `.default`, adding a logging URLProtocol that fails WebSocket tasks after the upgrade.
    let configuration = URLSessionConfiguration.ephemeral
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = 15
    let urlSession = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    let socket = urlSession.webSocketTask(with: options.url)
    socket.maximumMessageSize = 4 * 1024 * 1024
    current.urlSession = urlSession
    current.socket = socket
    socket.resume()
    receive(current, socket)
    do {
      try configureAudioSession()
    } catch {
      fail(current, "Voice Mode couldn't use the microphone: \(error.localizedDescription)")
      return
    }
    let host = VoiceAudioHost(playback: current.playback, sink: current.sink) { [weak self] in
      self?.queue.async { self?.engineConfigurationChanged() }
    }
    current.host = host
    startHost(current, host, requestedAt: current.requestedAt, failure: "Voice Mode couldn't start audio") {
      [weak self] in
      self?.audioStarted(current)
    }
  }

  /// Right after the session activates, or while a route change settles (Bluetooth or AirPods
  /// taking over, a call ending), the input can report a 0 Hz format for a moment, so a failed
  /// start re-activates the session and retries before it gives up.
  private static let hostRetryDelaysMs = [100, 200, 400, 800, 1500]

  private func startHost(
    _ current: Session, _ host: VoiceAudioHost, requestedAt: Double, failure: String, attempt: Int = 0,
    started: @escaping () -> Void
  ) {
    guard session === current, current.host === host else { return }
    do {
      // The last attempt goes without voice processing, which some routes refuse with no format:
      // weaker echo cancellation beats no Voice Mode.
      let lastAttempt = attempt == Self.hostRetryDelaysMs.count
      try host.start(
        withMic: current.options.inject == nil, requestedAt: requestedAt,
        silentOutput: current.options.silentOutput, voiceProcessing: !lastAttempt)
      if lastAttempt { captureError("started without voice processing after the route gave no format") }
      watchMic(current, host)
      started()
    } catch {
      guard attempt < Self.hostRetryDelaysMs.count else {
        fail(current, "\(failure): \(error.localizedDescription)")
        return
      }
      host.teardown()
      queue.asyncAfter(deadline: .now() + .milliseconds(Self.hostRetryDelaysMs[attempt])) { [weak self] in
        guard let self, self.session === current else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        self.startHost(
          current, host, requestedAt: Clock.epochMs(), failure: failure, attempt: attempt + 1, started: started)
      }
    }
  }

  /// The mic reads through a sink node for its small buffers; if it hears nothing within a
  /// second (the Duo's voice-processed input once gave a sink node no frames), it moves to a tap.
  private func watchMic(_ current: Session, _ host: VoiceAudioHost) {
    guard !host.usingTap, host.mic != nil else { return }
    queue.asyncAfter(deadline: .now() + 1) { [weak self] in
      guard let self, self.session === current, current.host === host, host.isRunning, !host.usingTap,
        let mic = host.mic, !mic.heard.load(ordering: .relaxed)
      else { return }
      NSLog("matter-voice: sink node heard nothing in 1 s, reading the mic through a tap")
      do {
        try host.fallBackToTap(requestedAt: Clock.epochMs())
        self.emitRoute()
      } catch {
        self.restartHost(current, host, attempt: 0)
      }
    }
  }

  private func audioStarted(_ current: Session) {
    let options = current.options
    if let inject = options.inject {
      do {
        let clip = try InjectClip(path: inject)
        let injector = LiveInjector(clip: clip, sink: current.sink) {}
        current.injector = injector
        injector.start(requestedAt: current.requestedAt)
      } catch {
        fail(current, "Voice Mode couldn't read the test clip: \(error)")
        return
      }
    }
    startEventThread(current)
    startLevelTimer(current)
    emitRoute()
    queue.asyncAfter(deadline: .now() + 3) { [weak self] in
      guard let self, self.session === current, current.micReadyMs == nil else { return }
      NSLog("matter-voice: no mic frames 3 s after start")
    }
  }

  private func stopLocked(reason: String) {
    guard let current = session else { return }
    session = nil
    current.closed = true
    if current.open, let socket = current.socket {
      socket.send(.string(json(["type": "stop"]))) { _ in }
    }
    current.socket?.cancel(with: .normalClosure, reason: nil)
    current.urlSession?.finishTasksAndInvalidate()
    current.injector?.stop()
    current.host?.teardown()
    current.levelTimer?.cancel()
    current.eventsStop.store(true, ordering: .relaxed)
    current.eventsWake.signal()
    VoiceLevelBus.shared.reset()
    // Other apps' audio (a podcast Voice Mode paused) comes back.
    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    emit(["type": "status", "status": "idle", "mode": NSNull(), "reason": reason])
  }

  private func fail(_ current: Session, _ message: String) {
    emit(["type": "error", "message": message])
    if session === current { stopLocked(reason: "error") }
  }

  private func configureAudioSession() throws {
    let audio = AVAudioSession.sharedInstance()
    // Voice chat: echo cancellation and the voice-tuned route (speaker rather than the earpiece,
    // AirPods and car Bluetooth as a headset), as FaceTime audio does.
    try audio.setCategory(
      .playAndRecord, mode: .voiceChat,
      options: [.defaultToSpeaker, .allowBluetoothHFP, .allowBluetoothA2DP])
    // iOS silences haptics while the mic records unless asked; Voice Mode's taps and cues need them.
    try? audio.setAllowHapticsAndSystemSoundsDuringRecording(true)
    try? audio.setPreferredIOBufferDuration(0.01)
    // No preferred sample rate: voice processing runs the hardware at its own rate (24 kHz on the
    // Duo), and asking for another made each engine start change the route under the last one.
    try audio.setActive(true)
  }

  private func setStatus(_ current: Session, _ status: String) {
    guard session === current, current.status != status else { return }
    current.status = status
    emit(["type": "status", "status": status, "mode": current.options.mode])
  }

  private func emitRoute() {
    guard session != nil else { return }
    let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
    let output = outputs.first
    emit([
      "type": "route",
      "output": output?.portName ?? "",
      "kind": output.map { routeKind($0.portType) } ?? "speaker",
    ])
  }

  private func routeKind(_ port: AVAudioSession.Port) -> String {
    switch port {
    case .builtInSpeaker: return "speaker"
    case .builtInReceiver: return "receiver"
    case .bluetoothHFP, .bluetoothA2DP, .bluetoothLE: return "bluetooth"
    case .headphones, .usbAudio: return "headphones"
    case .carAudio: return "car"
    case .airPlay: return "airplay"
    default: return "other"
    }
  }

  private func interruption(type: AVAudioSession.InterruptionType?, shouldResume: Bool) {
    switch type {
    case .began:
      // A call or Siri took the audio; the session can't hear or speak through it.
      guard session != nil else { return }
      stopLocked(reason: "interrupted")
      emit(["type": "system", "kind": "interrupted"])
    case .ended:
      emit(["type": "system", "kind": shouldResume ? "resumable" : "ended"])
    default:
      return
    }
  }

  private func engineConfigurationChanged() {
    guard let current = session, let host = current.host else { return }
    NSLog(
      "matter-voice: audio configuration changed (engine %@, hardware %.0f Hz)",
      host.isRunning ? "running" : "stopped", AVAudioSession.sharedInstance().sampleRate)
    guard !host.isRunning else { return }
    // The route changed under the engine (AirPods in or out, voice processing settling): start
    // the same engine again on the new route.
    restartHost(current, host, attempt: 0)
  }

  private func restartHost(_ current: Session, _ host: VoiceAudioHost, attempt: Int) {
    guard session === current, current.host === host, !host.isRunning else { return }
    do {
      try host.restart(requestedAt: Clock.epochMs())
      watchMic(current, host)
      emitRoute()
    } catch {
      guard attempt < Self.hostRetryDelaysMs.count else {
        // Last resort: a new engine without voice processing.
        host.teardown()
        startHost(
          current, host, requestedAt: Clock.epochMs(), failure: "Voice Mode lost the audio route",
          attempt: Self.hostRetryDelaysMs.count
        ) { [weak self] in
          self?.emitRoute()
        }
        return
      }
      queue.asyncAfter(deadline: .now() + .milliseconds(Self.hostRetryDelaysMs[attempt])) { [weak self] in
        guard let self, self.session === current else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        self.restartHost(current, host, attempt: attempt + 1)
      }
    }
  }

  // MARK: Socket

  private func receive(_ current: Session, _ socket: URLSessionWebSocketTask) {
    socket.receive { [weak self] result in
      guard let self else { return }
      self.queue.async {
        guard self.session === current, !current.closed else { return }
        switch result {
        case .failure(let error):
          if current.open {
            self.emit(["type": "error", "message": "Voice Mode lost its connection."])
          } else {
            self.emit(["type": "error", "message": "Voice Mode couldn't connect: \(error.localizedDescription)"])
          }
          self.stopLocked(reason: "error")
        case .success(.string(let text)):
          if let data = text.data(using: .utf8),
            let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
          {
            self.onServerMessage(current, message)
          }
          self.receive(current, socket)
        case .success(.data(let data)):
          self.onReplyAudio(current, data)
          self.receive(current, socket)
        case .success:
          self.receive(current, socket)
        }
      }
    }
  }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?
  ) {
    queue.async {
      guard let current = self.session, current.socket === webSocketTask, !current.closed else { return }
      current.open = true
      var start: [String: Any] = ["type": "start", "mode": current.options.mode, "apps": [String]()]
      start["activeThreadId"] = current.options.activeThreadId ?? NSNull()
      webSocketTask.send(.string(self.json(start))) { _ in }
      for frame in current.pendingMic { webSocketTask.send(.data(frame)) { _ in } }
      current.pendingMic.removeAll()
      self.setStatus(current, "listening")
      self.pingLoop(current, webSocketTask)
    }
  }

  /// Latency trace: the socket's round trip every 5 s, so a turn's network share can be told
  /// apart from the clocks' offset. The server answers WebSocket pings itself.
  private func pingLoop(_ current: Session, _ socket: URLSessionWebSocketTask) {
    guard session === current, !current.closed else { return }
    let sentAt = Clock.epochMs()
    socket.sendPing { [weak self] error in
      guard let self, error == nil else { return }
      self.trace("socket-rtt", String(format: "%.0f ms", Clock.epochMs() - sentAt))
    }
    queue.asyncAfter(deadline: .now() + 5) { [weak self] in self?.pingLoop(current, socket) }
  }

  func urlSession(
    _ session: URLSession, webSocketTask: URLSessionWebSocketTask,
    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?
  ) {
    queue.async {
      guard let current = self.session, current.socket === webSocketTask else { return }
      self.stopLocked(reason: "closed")
    }
  }

  private func sendServer(_ message: [String: Any]) {
    guard let current = session, current.open, let socket = current.socket else { return }
    socket.send(.string(json(message))) { _ in }
  }

  private func json(_ message: [String: Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: message) else { return "{}" }
    return String(decoding: data, as: UTF8.self)
  }

  private func onServerMessage(_ current: Session, _ message: [String: Any]) {
    let type = message["type"] as? String ?? ""
    switch type {
    case "ready":
      let at = (message["at"] as? NSNumber)?.doubleValue ?? Clock.epochMs()
      current.connectMs = at - current.requestedAt
      emit([
        "type": "session", "micReadyMs": current.micReadyMs ?? NSNull(),
        "connectMs": current.connectMs ?? NSNull(), "model": message["model"] ?? NSNull(),
      ])
    case "transcript":
      let kind = message["kind"] as? String ?? ""
      let serverAt = (message["at"] as? NSNumber)?.doubleValue ?? 0
      if kind == "final" || !current.tracedInterim {
        trace(
          "transcript-\(kind.isEmpty ? "interim" : kind)",
          String(format: "server_at=%.0f words=%d", serverAt, (message["text"] as? String ?? "").split(separator: " ").count))
      }
      if kind == "final" {
        current.tracedInterim = false
        current.tracedReply = false
      } else {
        current.tracedInterim = true
      }
      emit([
        "type": "transcript", "text": message["text"] as? String ?? "",
        "final": (message["kind"] as? String) == "final",
      ])
    case "turn":
      let state = message["state"] as? String
      if state == "thinking" { setStatus(current, "thinking") }
      // `done` is a turn that ended without audio (a native action, a line it chose not to say).
      // A stale one must not flip a later turn's reply, still playing, to listening.
      if (state == "cancelled" || state == "done") && current.awaitingEnd.isEmpty {
        setStatus(current, "listening")
      }
    case "reply":
      if !current.tracedReply {
        current.tracedReply = true
        trace("reply-text")
      }
      emit(["type": "reply", "text": message["text"] as? String ?? "", "turnId": message["turnId"] ?? NSNull()])
    case "action":
      // Mac actions (open an app, media keys) have no phone counterpart; say so, never hang.
      if let id = message["id"] as? String {
        sendServer(["type": "action-result", "id": id, "ok": false, "summary": "That works only on the Mac."])
      }
    case "confirm":
      emit([
        "type": "confirm", "text": message["text"] as? String ?? "",
        "deadlineAt": message["deadlineAt"] ?? 0, "outcome": message["outcome"] ?? NSNull(),
      ])
    case "end-of-turn-audio":
      if let turn = turnId(message) { endOfTurn(current, turn) }
    case "flush":
      if let turn = turnId(message) { flush(current, turn) }
    case "barge-in-result":
      if (message["outcome"] as? String) == "interrupt" {
        emit(["type": "interrupted"])
      } else {
        current.playback.targetGain.store(1)
      }
    case "metrics":
      trace("server-metrics", json(message))
      emitLatency(current, message)
    case "error":
      let fatal = message["fatal"] as? Bool == true
      emit(["type": "error", "message": message["message"] as? String ?? "Voice Mode stopped."])
      if fatal { stopLocked(reason: "error") }
    default:
      return
    }
  }

  private func emitLatency(_ current: Session, _ message: [String: Any]) {
    func ms(_ key: String) -> Double? { (message[key] as? NSNumber)?.doubleValue }
    guard let turnValue = ms("turnId") else { return }
    let turn = UInt32(max(0, turnValue))
    // The VAD reports silence 300 ms after the last voiced frame, often after the final
    // transcript, so the turn's speech end is the latest one before its end of turn.
    let endOfTurn = ms("endOfTurnAt")
    let end = endOfTurn.flatMap { eot in current.speechEnds.last(where: { $0 <= eot }) }
    let audible = current.audibleAt[turn]
    func diff(_ a: Double?, _ b: Double?) -> Any { (a != nil && b != nil) ? a! - b! : NSNull() }
    emit([
      "type": "latency",
      "turn": [
        "turnId": Int(turn), "route": message["route"] ?? "", "model": message["model"] ?? NSNull(),
        "speculative": message["speculative"] ?? false,
        "endpointMs": diff(endOfTurn, end),
        "firstTokenMs": diff(ms("firstTokenAt"), ms("llmStartAt")),
        "ttsFirstAudioMs": diff(ms("ttsFirstAudioAt"), ms("firstPhraseAt")),
        "endToAudibleMs": diff(audible, end),
        "costUsd": message["costUsd"] ?? NSNull(),
      ],
    ])
  }

  private func turnId(_ message: [String: Any]) -> UInt32? {
    guard let value = (message["turnId"] as? NSNumber)?.int64Value, value >= 0, value <= Int64(UInt32.max) else {
      return nil
    }
    return UInt32(value)
  }

  // MARK: Playback (the desktop helper's Controller)

  private func onReplyAudio(_ current: Session, _ payload: Data) {
    guard payload.count >= 4 else { return }
    let turn = payload.withUnsafeBytes { UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self)) }
    if current.finishedTurns.contains(turn) { return }
    let playback = current.playback
    if current.currentTurn != turn {
      // Audio of a new turn replaces whatever is still playing.
      for old in current.awaitingEnd where old != turn { flush(current, old) }
      current.currentTurn = turn
      current.awaitingEnd.insert(turn)
      current.overflowReported = false
      playback.targetGain.store(1)
      playback.send(PlaybackCommand(kind: .start, turn: turn, index: playback.writePosition))
    }
    let dropped = payload.withUnsafeBytes { raw in
      playback.append(pcm: UnsafeRawBufferPointer(rebasing: raw[4...]))
    }
    if dropped > 0 && !current.overflowReported {
      current.overflowReported = true
      NSLog("matter-voice: reply audio overflowed the playback buffer; dropped %d samples", dropped)
    }
  }

  private func flush(_ current: Session, _ turn: UInt32) {
    if current.currentTurn == turn { current.currentTurn = nil }
    markFinished(current, turn)
    if current.awaitingEnd.contains(turn) {
      if current.flushRequested.insert(turn).inserted {
        let index = current.endIndexByTurn[turn] ?? current.playback.writePosition
        current.playback.send(PlaybackCommand(kind: .flush, turn: turn, index: index))
      }
      return
    }
    sendPlayback(turn, "flushed", at: Clock.epochMs(), playedFrames: 0)
  }

  private func endOfTurn(_ current: Session, _ turn: UInt32) {
    if current.currentTurn == turn {
      current.currentTurn = nil
      markFinished(current, turn)
      current.endIndexByTurn[turn] = current.playback.writePosition
      current.playback.send(PlaybackCommand(kind: .end, turn: turn, index: current.playback.writePosition))
      return
    }
    if current.finishedTurns.contains(turn) { return }
    markFinished(current, turn)
    sendPlayback(turn, "drained", at: Clock.epochMs(), playedFrames: 0)
    // A turn that never played: nothing will drain it, so listening starts here.
    if current.currentTurn == nil { setStatus(current, "listening") }
  }

  private func markFinished(_ current: Session, _ turn: UInt32) {
    if current.finishedTurns.contains(turn) { return }
    current.finishedTurns.append(turn)
    if current.finishedTurns.count > 64 { current.finishedTurns.removeFirst(current.finishedTurns.count - 64) }
  }

  private func startEventThread(_ current: Session) {
    current.playback.eventsPosted = { [wake = current.eventsWake] in wake.signal() }
    let thread = Thread { [weak self, current] in
      while true {
        current.eventsWake.wait()
        if current.eventsStop.load(ordering: .relaxed) { return }
        self?.queue.async { self?.drainPlaybackEvents(current) }
      }
    }
    thread.name = "matter-voice.playback-events"
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  private func drainPlaybackEvents(_ current: Session) {
    guard session === current else { return }
    while let event = current.playback.events.pop() {
      switch event.kind {
      case .started:
        trace("reply-audio-started", String(format: "at=%.0f output_latency=%.0f", event.at, VoiceAudioHost.outputLatencyMs))
        current.audibleAt[event.turn] = event.at + VoiceAudioHost.outputLatencyMs
        sendPlayback(event.turn, "started", at: event.at, playedFrames: event.playedFrames)
        setStatus(current, "speaking")
      case .stalled:
        sendPlayback(event.turn, "stalled", at: event.at, playedFrames: event.playedFrames)
      case .drained, .flushed:
        guard current.awaitingEnd.remove(event.turn) != nil else { continue }
        current.flushRequested.remove(event.turn)
        current.endIndexByTurn.removeValue(forKey: event.turn)
        if current.currentTurn == event.turn { current.currentTurn = nil }
        markFinished(current, event.turn)
        sendPlayback(event.turn, event.kind == .drained ? "drained" : "flushed", at: event.at, playedFrames: event.playedFrames)
        if event.kind == .drained || current.awaitingEnd.isEmpty { setStatus(current, "listening") }
      }
    }
  }

  private func sendPlayback(_ turn: UInt32, _ name: String, at: Double, playedFrames: Int) {
    sendServer([
      "type": "playback", "turnId": Int(turn), "event": name, "at": at,
      "playedMs": Double(playedFrames) * PlaybackCore.msPerFrame,
    ])
  }

  private func startLevelTimer(_ current: Session) {
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: .nanoseconds(66_666_667), leeway: .milliseconds(5))
    timer.setEventHandler { [weak current] in
      guard let current else { return }
      VoiceLevelBus.shared.input.store(current.sink.inputLevel.exchange(0))
      VoiceLevelBus.shared.output.store(current.playback.outputLevel.exchange(0))
    }
    current.levelTimer = timer
    timer.resume()
  }

  // MARK: VoiceCaptureOutput (capture thread)

  func captureFrame(_ samples: UnsafePointer<Int16>, count: Int, capturedAt: Double) {
    let frame = Data(bytes: samples, count: count * 2)
    queue.async {
      guard let current = self.session, !current.closed else { return }
      if current.open, let socket = current.socket {
        socket.send(.data(frame)) { _ in }
      } else if current.pendingMic.count < 250 {
        current.pendingMic.append(frame)
      }
    }
  }

  func captureReady(requestedAt: Double, engineStartedAt: Double, firstFrameAt: Double, source: String) {
    queue.async {
      guard let current = self.session else { return }
      current.micReadyMs = firstFrameAt - requestedAt
      self.emit([
        "type": "session", "micReadyMs": current.micReadyMs ?? NSNull(),
        "connectMs": current.connectMs ?? NSNull(), "model": NSNull(),
      ])
    }
  }

  func captureVad(speech: Bool, at: Double) {
    queue.async {
      guard let current = self.session else { return }
      self.trace(speech ? "vad-start" : "vad-end", String(format: "at=%.0f", at))
      if speech {
        self.sendServer(["type": "speech-start", "at": at])
        self.emit(["type": "vad", "speech": true])
      } else {
        current.speechEnds.append(at)
        if current.speechEnds.count > 16 { current.speechEnds.removeFirst() }
        self.emit(["type": "vad", "speech": false])
      }
    }
  }

  func captureBargeIn(at: Double, playedMs: Double) {
    queue.async { self.sendServer(["type": "barge-in", "at": at, "playedMs": playedMs]) }
  }

  /// One line per pipeline step, epoch ms on this phone's clock (server `at` values are the Mac's),
  /// so a console capture shows where a turn's time goes.
  private func trace(_ step: String, _ detail: String = "") {
    NSLog("matter-voice-trace: %.0f %@ %@", Clock.epochMs(), step, detail)
  }

  func captureError(_ message: String) {
    NSLog("matter-voice: %@", message)
  }
}
