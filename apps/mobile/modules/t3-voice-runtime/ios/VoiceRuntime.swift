import AVFoundation
import Foundation
import Synchronization

/// Voice Mode's runtime on the phone: what the desktop's `matter-voice` helper and Electron main's
/// bridge (matter/voice-assistant/runtimeBridge.ts) do together, in one place. The mic streams
/// straight to the server's runtime socket and reply audio straight into the player, so no audio
/// crosses into JavaScript; JS gets epoch-stamped events matching the v2 session contract plus
/// `system` (interruptions), `route`, `reconnecting` and `work` events.
final class VoiceRuntime: NSObject, VoiceCaptureOutput, URLSessionWebSocketDelegate, @unchecked Sendable {
  typealias Emit = @Sendable ([String: Any]) -> Void

  struct StartOptions {
    let url: URL
    let mode: String
    let voiceMode: String
    let endpointPreset: String
    let bargeIn: Bool
    let activeThreadId: String?
    let expectedBotId: String?
    /// The session starts muted (you muted while it connected, or before a call paused it).
    let muted: Bool
    /// Monotonic client session epoch supplied by JS; every callback and event is bound to it.
    let epoch: Int
    let sessionId: String?
    /// Development only: a 16 kHz mono WAV read in place of the mic.
    let inject: String?
    /// Development only: replies play at zero volume.
    let silentOutput: Bool
  }

  /// A reply waits for this much audio before it starts, to ride over network jitter (desktop's).
  static let prebufferMs = 80.0
  /// Server's barge-in word window is 900 ms; restore gain locally if no resolution arrives by 1.5 s.
  static let bargeWatchdogMs = 1_500
  /// Matches server `VoiceLeases` 30 s detached lease window.
  static let reconnectLeaseMs = 30_000.0
  /// Maximum route-validation engine rebuild attempts per route change.
  static let maxRouteRebuilds = 2

  private let queue = DispatchQueue(label: "matter-voice.runtime", qos: .userInteractive)
  private let emit: Emit

  private var session: Session?
  private var observers: [NSObjectProtocol] = []
  /// Mute as last asked, kept across the gap before a session exists (a ticket fetch, the
  /// microphone prompt), so a session never opens the mic you muted.
  private var muted = false
  /// Bumped by every start and stop, so a microphone prompt answered after End starts nothing.
  private var generation = 0
  /// Epoch of a session paused by a system interruption, so `.ended` stamps the matching epoch.
  private var interruptedEpoch: Int?
  private var interruptedLease: (sessionId: String, deadline: Double, resume: VoiceResumeState)?

  private final class Session {
    let options: StartOptions
    let epoch: Int
    let playback: PlaybackCore
    let sink: CaptureSink
    var host: VoiceAudioHost?
    var injector: LiveInjector?
    var urlSession: URLSession?
    var socket: URLSessionWebSocketTask?
    var socketOpen = false
    var audioPrepared = false
    var captureVerified = false
    var startSent = false
    var readyReceived = false
    var closed = false
    var fatalErrorReceived = false
    var protocolVersion = 1
    var resumeState: VoiceResumeState?
    var seqGate = VoiceServerSequenceGate()
    var unackedMic = UnackedMicBuffer()
    var effectiveMode: String
    var processingActive = false
    var routeClass = "speaker"
    var handshakePolicy: VoicePolicySnapshot?
    var serverEffectiveMode: String?
    var reconnecting = false
    var reconnectAttempt = 0
    var reconnectDeadlineMs = 0.0
    var reconnectTimer: DispatchSourceTimer?
    var pendingPttEnds = PendingPttReleaseQueue()
    var activeBargeCandidate: BargeCandidateState?
    var bargeWatchdogTimer: DispatchSourceTimer?
    var engineRoute: [String] = []
    var isRecoveringRoute = false
    var routeRecoveryGen = 0
    var routeRebuildCount = 0
    var highestServerTurnId: UInt32 = 0
    var pendingPlayedSamples = 0
    var confirmedPlayedSamples = 0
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
    var statusTracker = VoiceStatusTracker()

    init(options: StartOptions, requestedAt: Double) {
      self.options = options
      self.epoch = options.epoch
      self.requestedAt = requestedAt
      self.effectiveMode = options.voiceMode == "takeTurns" || !options.bargeIn ? "takeTurns" : "live"
      self.playback = PlaybackCore(epoch: options.epoch)
      self.sink = CaptureSink(playback: playback, epoch: options.epoch)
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
        [weak self] note in
        let rawReason = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
        let reason = rawReason.flatMap(AVAudioSession.RouteChangeReason.init) ?? .unknown
        self?.queue.async { self?.handleRouteChange(reason: reason) }
      })
    observers.append(
      center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: nil, queue: nil) {
        [weak self] _ in
        self?.queue.async {
          guard let current = self?.session else { return }
          self?.emitEpoch(
            current.epoch,
            ["type": "error", "message": "The audio system restarted. Start Voice Mode again.", "fatal": true])
          self?.stopLocked(reason: "error", sendEndCall: false)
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
      self.interruptedEpoch = nil
      self.muted = options.muted
      self.startLocked(options, generation: self.generation)
    }
  }

  func reconnect(url: URL, epoch: Int) {
    queue.async {
      guard let current = self.session, current.epoch == epoch, !current.closed, current.reconnecting else {
        return
      }
      if Clock.epochMs() >= current.reconnectDeadlineMs {
        self.stopLocked(reason: "expired", sendEndCall: false)
        return
      }
      self.openSocket(current, url: url)
    }
  }

  func stop() {
    queue.async {
      self.generation += 1
      self.interruptedEpoch = nil
      self.interruptedLease = nil
      if self.session == nil {
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
        VoiceActivityLink.dismiss()
        return
      }
      self.stopLocked(reason: "request", sendEndCall: true)
    }
  }

  func setMuted(_ muted: Bool) {
    queue.async {
      self.muted = muted
      guard let current = self.session, !current.closed else { return }
      current.sink.muted.store(muted, ordering: .relaxed)
      if muted {
        VoiceLevelBus.shared.input.store(0)
        // Discard uncommitted mic frames immediately; never transmit buffered audio while muted.
        if current.readyReceived && current.socketOpen && !current.reconnecting {
          current.unackedMic.discardAll()
        } else {
          current.unackedMic.discardAll(resetNextSeqTo: current.unackedMic.ackedSeq)
        }
        current.pendingPttEnds.clear()
        self.clearBargeWatchdog(current, restoreGain: true)
      }
      if current.socketOpen && current.startSent && current.protocolVersion >= 2 {
        self.sendServer(current, ["type": "mute", "muted": muted])
      }
    }
  }

  func stopSpeech() {
    queue.async {
      guard let current = self.session, !current.closed else { return }
      self.clearBargeWatchdog(current, restoreGain: true)
      if let active = current.currentTurn {
        self.flush(current, active)
      }
      for turn in Array(current.awaitingEnd) {
        self.flush(current, turn)
      }
      self.sendServer(current, ["type": "stop-speech"])
    }
  }

  func cancelWork(_ taskId: String) {
    queue.async {
      guard let current = self.session, !current.closed, !taskId.isEmpty else { return }
      self.sendServer(current, ["type": "cancel-work", "taskId": taskId])
    }
  }

  func cancel() {
    queue.async {
      guard let current = self.session, !current.closed else { return }
      self.clearBargeWatchdog(current, restoreGain: true)
      self.sendServer(current, ["type": "cancel"])
    }
  }

  func cancelLaunch() {
    queue.async {
      guard let current = self.session, !current.closed else { return }
      self.sendServer(current, ["type": "cancel-launch"])
    }
  }

  func pttEnd() {
    queue.async {
      guard let current = self.session, !current.closed, !self.muted else { return }
      let at = Clock.epochMs()
      let seq = current.unackedMic.nextSeq
      if current.readyReceived && current.socketOpen && !current.reconnecting {
        var msg: [String: Any] = ["type": "ptt-end", "at": at]
        if current.protocolVersion >= 2 {
          msg["throughMicSeq"] = Int(seq)
        }
        self.sendServer(current, msg)
      } else {
        // Queue ordered release boundary until `ready` flushes mic frames up to `seq` (F3 delayed-start PTT).
        current.pendingPttEnds.enqueue(throughMicSeq: seq, at: at)
      }
    }
  }

  var isActive: Bool { queue.sync { session != nil } }

  // MARK: Session

  private func startLocked(_ options: StartOptions, generation: Int) {
    guard generation == self.generation else { return }
    if session != nil { stopLocked(reason: "restart", sendEndCall: false) }
    if options.inject == nil {
      switch AVAudioApplication.shared.recordPermission {
      case .granted:
        emitEpoch(options.epoch, ["type": "mic-permission", "permission": "granted"])
      case .undetermined:
        AVAudioApplication.requestRecordPermission { [weak self] granted in
          self?.queue.async {
            guard let self, generation == self.generation else { return }
            if granted {
              self.startLocked(options, generation: generation)
            } else {
              self.emitEpoch(options.epoch, ["type": "mic-permission", "permission": "denied"])
            }
          }
        }
        return
      default:
        emitEpoch(options.epoch, ["type": "mic-permission", "permission": "denied"])
        return
      }
    }
    let current = Session(options: options, requestedAt: Clock.epochMs())
    if let lease = interruptedLease, lease.sessionId == options.sessionId,
      current.requestedAt < lease.deadline
    {
      current.protocolVersion = 2
      current.reconnecting = true
      current.reconnectDeadlineMs = lease.deadline
      armReconnectDeadlineTimer(current)
      current.resumeState = lease.resume
      current.unackedMic.discardAll(resetNextSeqTo: UInt32(lease.resume.micSeq))
      _ = current.seqGate.accept(epoch: lease.resume.epoch, eventSeq: lease.resume.eventSeq)
      current.confirmedPlayedSamples = lease.resume.playedSamples
      current.pendingPlayedSamples = lease.resume.playedSamples
    }
    interruptedLease = nil
    session = current
    current.sink.muted.store(muted, ordering: .relaxed)
    current.sink.takeTurns.store(current.effectiveMode == "takeTurns", ordering: .relaxed)
    current.sink.bargeInEnabled.store(options.bargeIn && current.effectiveMode != "takeTurns", ordering: .relaxed)
    current.playback.prebufferFrames.store(Int(VoiceRuntime.prebufferMs * 24), ordering: .relaxed)
    current.sink.output = self
    setStatus(current, "connecting")

    openSocket(current, url: options.url)
    do {
      try configureAudioSession()
    } catch {
      fail(current, "Voice Mode couldn't use the microphone: \(error.localizedDescription)")
      return
    }
    current.routeClass = currentRouteClass()
    let host = VoiceAudioHost(epoch: current.epoch, playback: current.playback, sink: current.sink) { [weak self] epoch in
      self?.queue.async { self?.engineConfigurationChanged(epoch: epoch) }
    }
    current.host = host
    startHost(current, host, requestedAt: current.requestedAt, failure: "Voice Mode couldn't start audio") {
      [weak self] in
      self?.audioStarted(current)
    }
  }

  private func openSocket(_ current: Session, url: URL) {
    current.socket?.cancel(with: .goingAway, reason: nil)
    current.urlSession?.finishTasksAndInvalidate()
    // Ephemeral: the socket keeps no cookies or cache, and Expo's dev launcher only hooks
    // `.default`, adding a logging URLProtocol that fails WebSocket tasks after the upgrade.
    let configuration = URLSessionConfiguration.ephemeral
    configuration.waitsForConnectivity = false
    configuration.timeoutIntervalForRequest = 15
    let urlSession = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    let socket = urlSession.webSocketTask(with: url)
    socket.maximumMessageSize = 4 * 1024 * 1024
    current.urlSession = urlSession
    current.socket = socket
    current.socketOpen = false
    current.startSent = false
    current.readyReceived = false
    socket.resume()
    receive(current, socket)
  }

  /// Right after the session activates, or while a route change settles (Bluetooth or AirPods
  /// taking over, a call ending), the input can report a 0 Hz format for a moment, so a failed
  /// start re-activates the session and retries before it gives up.
  private static let hostRetryDelaysMs = [100, 200, 400, 800, 1500]

  private func startHost(
    _ current: Session, _ host: VoiceAudioHost, requestedAt: Double, failure: String, attempt: Int = 0,
    started: @escaping () -> Void
  ) {
    guard session === current, current.host === host, !current.closed else { return }
    let renderTicksBefore = current.playback.renderTicks.load(ordering: .relaxed)
    let micFramesBefore = host.mic?.frameCount.load(ordering: .relaxed) ?? 0
    do {
      // The last attempt goes without voice processing, which some routes refuse with no format;
      // on speakerphone (not headphones) we automatically enter explicit takeTurns mode below.
      let lastAttempt = attempt == Self.hostRetryDelaysMs.count
      try host.start(
        withMic: current.options.inject == nil, requestedAt: requestedAt,
        silentOutput: current.options.silentOutput, voiceProcessing: !lastAttempt)
      if lastAttempt {
        captureError("started without voice processing after the route gave no format", epoch: current.epoch)
      }
      current.engineRoute = currentRoutePorts()
      refreshRoutePolicy(current, host: host)
      validateRouteHealth(
        current, host: host, epoch: current.epoch, renderTicksBefore: renderTicksBefore,
        micFramesBefore: micFramesBefore)
      started()
    } catch {
      guard attempt < Self.hostRetryDelaysMs.count else {
        fail(current, "\(failure): \(error.localizedDescription)")
        return
      }
      host.teardown()
      let epoch = current.epoch
      queue.asyncAfter(deadline: .now() + .milliseconds(Self.hostRetryDelaysMs[attempt])) { [weak self] in
        guard let self, self.session === current, current.epoch == epoch, !current.closed else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        self.startHost(
          current, host, requestedAt: Clock.epochMs(), failure: failure, attempt: attempt + 1, started: started)
      }
    }
  }

  /// Evaluates true hardware AEC state + route class and applies the Slice A echo policy
  /// immediately (`live` requires `processingActive && bargeIn`, otherwise `takeTurns`).
  /// When a mid-session route change alters hardware processing or route class relative to
  /// the last handshake, triggers a clean v2 session resume/renegotiation.
  private func refreshRoutePolicy(_ current: Session, host: VoiceAudioHost, allowRenegotiate: Bool = false) {
    let rawRoute = currentRouteClass()
    let normalizedRoute = rawRoute.isEmpty ? "speaker" : rawRoute
    current.routeClass = normalizedRoute
    current.processingActive = current.options.inject != nil ? true : host.isVoiceProcessingActive
    let resolved = VoiceRoutePolicy.resolveEffectiveMode(
      requestedMode: current.options.voiceMode,
      routeClass: normalizedRoute,
      processingActive: current.processingActive,
      bargeIn: current.options.bargeIn)
    // While the server's authoritative mode is stricter ("takeTurns"), never relax locally to
    // "live" until a subsequent `ready` handshake confirms "live".
    let effective =
      (current.readyReceived && current.serverEffectiveMode == "takeTurns") ? "takeTurns" : resolved
    current.effectiveMode = effective
    let isTakeTurns = effective == "takeTurns"
    current.sink.takeTurns.store(isTakeTurns, ordering: .relaxed)
    current.sink.bargeInEnabled.store(current.options.bargeIn && !isTakeTurns, ordering: .relaxed)
    if isTakeTurns {
      clearBargeWatchdog(current, restoreGain: true)
    }
    let localPolicy = VoicePolicySnapshot(
      processingActive: current.processingActive,
      routeClass: normalizedRoute)
    if allowRenegotiate,
      VoiceRoutePolicy.requiresRenegotiation(
        handshakePolicy: current.handshakePolicy,
        localPolicy: localPolicy)
    {
      renegotiateSession(current, reason: "route-policy-changed")
    }
  }

  /// Validates BOTH fresh input frame arrival AND playback render clock advancement after start
  /// or route recovery. Falls back to tap if a sink node stays silent, rebuilds if wedged, and
  /// surfaces a recoverable error when rebuild retries are exhausted.
  private func validateRouteHealth(
    _ current: Session, host: VoiceAudioHost, epoch: Int, renderTicksBefore: Int, micFramesBefore: Int
  ) {
    current.routeRecoveryGen += 1
    let validationGen = current.routeRecoveryGen
    queue.asyncAfter(deadline: .now() + 1) { [weak self] in
      guard let self, self.session === current, current.epoch == epoch, current.host === host,
        !current.closed, current.routeRecoveryGen == validationGen
      else { return }
      let playbackClockAlive = current.playback.renderTicks.load(ordering: .relaxed) > renderTicksBefore
      let micRequired = current.options.inject == nil && host.mic != nil
      let inputFrameArrived = !micRequired || (host.mic?.frameCount.load(ordering: .relaxed) ?? 0) > micFramesBefore

      let decision = VoiceRouteValidator.evaluate(
        inputFrameArrived: inputFrameArrived,
        playbackClockAlive: playbackClockAlive,
        usingTap: host.usingTap,
        hasMic: host.mic != nil,
        rebuildCount: current.routeRebuildCount,
        maxRebuilds: Self.maxRouteRebuilds)

      switch decision {
      case .healthy:
        current.routeRebuildCount = 0
        if !current.captureVerified {
          current.captureVerified = true
          self.emitRoute(current)
        }
      case .fallbackToTap:
        NSLog("matter-voice: sink node heard nothing in 1 s, reading the mic through a tap")
        let ticksBefore = current.playback.renderTicks.load(ordering: .relaxed)
        do {
          try host.fallBackToTap(requestedAt: Clock.epochMs())
          current.engineRoute = self.currentRoutePorts()
          self.refreshRoutePolicy(current, host: host, allowRenegotiate: true)
          self.emitRoute(current)
          self.validateRouteHealth(
            current, host: host, epoch: epoch, renderTicksBefore: ticksBefore,
            micFramesBefore: host.mic?.frameCount.load(ordering: .relaxed) ?? 0)
        } catch {
          self.recoverAudioRoute(current, epoch: epoch, reason: "tap-fallback-failed")
        }
      case .rebuild(let attempt):
        current.routeRebuildCount = attempt
        NSLog(
          "matter-voice: route validation failed (input=%@, clock=%@); recovering (%d/%d)",
          inputFrameArrived ? "ok" : "stalled", playbackClockAlive ? "ok" : "stalled",
          attempt, Self.maxRouteRebuilds)
        self.recoverAudioRoute(current, epoch: epoch, reason: "validation-stalled")
      case .exhausted(let message):
        NSLog(
          "matter-voice: route validation exhausted (%d/%d, input=%@, clock=%@)",
          current.routeRebuildCount, Self.maxRouteRebuilds,
          inputFrameArrived ? "ok" : "stalled", playbackClockAlive ? "ok" : "stalled")
        self.fail(current, message)
      }
    }
  }

  private func audioStarted(_ current: Session) {
    guard session === current, !current.closed else { return }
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
    current.audioPrepared = true
    startEventThread(current)
    startLevelTimer(current)
    emitRoute(current)
    maybeSendStart(current)
    let epoch = current.epoch
    queue.asyncAfter(deadline: .now() + 3) { [weak self] in
      guard let self, self.session === current, current.epoch == epoch, current.micReadyMs == nil else { return }
      NSLog("matter-voice: no mic frames 3 s after start")
    }
  }

  private func stopLocked(reason: String, sendEndCall: Bool) {
    guard let current = session else { return }
    session = nil
    current.closed = true
    current.reconnecting = false
    current.reconnectTimer?.cancel()
    current.reconnectTimer = nil
    clearBargeWatchdog(current, restoreGain: true)
    current.playback.resetOrphanedPlayback()
    current.unackedMic.discardAll()
    current.pendingPttEnds.clear()
    if sendEndCall, current.socketOpen, let socket = current.socket {
      let type = current.protocolVersion >= 2 ? "end-call" : "stop"
      socket.send(.string(json(["type": type]))) { _ in }
    }
    current.socket?.cancel(with: .normalClosure, reason: nil)
    current.urlSession?.finishTasksAndInvalidate()
    current.injector?.stop()
    current.host?.teardown()
    current.levelTimer?.cancel()
    current.eventsStop.store(true, ordering: .relaxed)
    current.eventsWake.signal()
    VoiceLevelBus.shared.reset()
    // Other apps' audio (a podcast Voice Mode paused) comes back, and the mic indicator clears.
    try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    if VoiceTeardownPolicy.shouldDismissLiveActivity(reason: reason) {
      VoiceActivityLink.dismiss()
    }
    emitEpoch(current.epoch, ["type": "status", "status": "idle", "mode": NSNull(), "reason": reason])
  }

  private func fail(_ current: Session, _ message: String) {
    emitEpoch(current.epoch, ["type": "error", "message": message, "fatal": true])
    if session === current { stopLocked(reason: "error", sendEndCall: false) }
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

  private func setStatus(_ current: Session, _ status: String, force: Bool = false) {
    guard session === current, !current.closed, current.statusTracker.transition(to: status, force: force) else {
      return
    }
    emitEpoch(current.epoch, ["type": "status", "status": status, "mode": current.options.mode])
  }

  private func currentRouteClass() -> String {
    let output = AVAudioSession.sharedInstance().currentRoute.outputs.first
    return output.map { routeKind($0.portType) } ?? "speaker"
  }

  private func emitRoute(_ current: Session) {
    guard session === current, !current.closed else { return }
    let output = AVAudioSession.sharedInstance().currentRoute.outputs.first
    let kind = output.map { routeKind($0.portType) } ?? "speaker"
    current.routeClass = kind
    emitEpoch(
      current.epoch,
      [
        "type": "route",
        "output": output?.portName ?? "",
        "kind": kind,
        "processingActive": current.processingActive,
        "effectiveMode": current.effectiveMode,
        "captureReady": current.captureVerified,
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

  private func currentRoutePorts() -> [String] {
    let route = AVAudioSession.sharedInstance().currentRoute
    return route.inputs.map(\.uid) + route.outputs.map(\.uid)
  }

  private func handleRouteChange(reason: AVAudioSession.RouteChangeReason) {
    guard let current = session, current.audioPrepared, !current.closed, !current.isRecoveringRoute,
      let host = current.host
    else { return }
    let running = host.isRunning
    if VoiceRoutePolicy.shouldRecover(
      reason: reason, routeChanged: current.engineRoute != currentRoutePorts(), isRunning: running)
    {
      recoverAudioRoute(current, epoch: current.epoch, reason: "route-change-\(reason.rawValue)")
    } else if running {
      refreshRoutePolicy(current, host: host, allowRenegotiate: false)
      emitRoute(current)
    }
  }

  private func interruption(type: AVAudioSession.InterruptionType?, shouldResume: Bool) {
    switch type {
    case .began:
      // A call or Siri took the audio; stop cleanly and release AVAudioSession immediately.
      guard let current = session else { return }
      let epoch = current.epoch
      interruptedEpoch = epoch
      if let id = current.options.sessionId, var resume = current.resumeState {
        resume.micSeq = Int(current.unackedMic.ackedSeq)
        resume.eventSeq = current.seqGate.lastEventSeq
        resume.playedSamples = current.confirmedPlayedSamples
        let deadline = current.reconnecting
          ? current.reconnectDeadlineMs : Clock.epochMs() + Self.reconnectLeaseMs
        interruptedLease = (id, deadline, resume)
      }
      stopLocked(reason: "interrupted", sendEndCall: false)
      emitEpoch(epoch, ["type": "system", "kind": "interrupted"])
    case .ended:
      guard let epoch = interruptedEpoch else { return }
      interruptedEpoch = nil
      emitEpoch(epoch, ["type": "system", "kind": shouldResume ? "resumable" : "ended"])
    default:
      return
    }
  }

  private func engineConfigurationChanged(epoch: Int) {
    guard let current = session, current.epoch == epoch, current.audioPrepared, !current.closed,
      !current.isRecoveringRoute, let host = current.host
    else { return }
    NSLog(
      "matter-voice: audio configuration changed (engine %@, hardware %.0f Hz)",
      host.isRunning ? "running" : "stopped", AVAudioSession.sharedInstance().sampleRate)
    guard !host.isRunning else {
      refreshRoutePolicy(current, host: host, allowRenegotiate: true)
      emitRoute(current)
      return
    }
    recoverAudioRoute(current, epoch: epoch, reason: "engine-config-change")
  }

  private func recoverAudioRoute(_ current: Session, epoch: Int, reason: String) {
    guard session === current, current.epoch == epoch, !current.closed, !current.isRecoveringRoute,
      let host = current.host
    else { return }
    current.isRecoveringRoute = true
    current.routeRecoveryGen += 1
    NSLog("matter-voice: recovering audio route (%@)", reason)
    current.captureVerified = false
    current.playback.paused.store(true, ordering: .relaxed)
    clearBargeWatchdog(current, restoreGain: true)
    current.sink.muted.store(muted, ordering: .relaxed)
    restartHost(current, host, epoch: epoch, attempt: 0)
  }

  private func restartHost(_ current: Session, _ host: VoiceAudioHost, epoch: Int, attempt: Int) {
    guard session === current, current.epoch == epoch, current.host === host, !current.closed else { return }
    let renderTicksBefore = current.playback.renderTicks.load(ordering: .relaxed)
    do {
      try host.restart(requestedAt: Clock.epochMs(), wantsVoiceProcessing: true)
      current.engineRoute = currentRoutePorts()
      current.isRecoveringRoute = false
      current.sink.muted.store(muted, ordering: .relaxed)
      refreshRoutePolicy(current, host: host, allowRenegotiate: true)
      current.playback.paused.store(false, ordering: .relaxed)
      emitRoute(current)
      validateRouteHealth(
        current, host: host, epoch: epoch, renderTicksBefore: renderTicksBefore,
        micFramesBefore: host.mic?.frameCount.load(ordering: .relaxed) ?? 0)
    } catch {
      guard attempt < Self.hostRetryDelaysMs.count else {
        // Last resort: rebuild engine without voice processing (Slice A policy enters takeTurns).
        host.teardown()
        startHost(
          current, host, requestedAt: Clock.epochMs(), failure: "Voice Mode lost the audio route",
          attempt: Self.hostRetryDelaysMs.count
        ) { [weak self] in
          guard let self, self.session === current, current.epoch == epoch else { return }
          current.isRecoveringRoute = false
          current.sink.muted.store(self.muted, ordering: .relaxed)
          self.refreshRoutePolicy(current, host: host, allowRenegotiate: true)
          current.playback.paused.store(false, ordering: .relaxed)
          self.emitRoute(current)
        }
        return
      }
      queue.asyncAfter(deadline: .now() + .milliseconds(Self.hostRetryDelaysMs[attempt])) { [weak self] in
        guard let self, self.session === current, current.epoch == epoch, !current.closed else { return }
        try? AVAudioSession.sharedInstance().setActive(true)
        self.restartHost(current, host, epoch: epoch, attempt: attempt + 1)
      }
    }
  }

  // MARK: Barge-in watchdog

  private func armBargeWatchdog(_ current: Session, candidate: BargeCandidateState) {
    current.bargeWatchdogTimer?.cancel()
    current.activeBargeCandidate = candidate
    let epoch = current.epoch
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now() + .milliseconds(Self.bargeWatchdogMs))
    timer.setEventHandler { [weak self] in
      guard let self, self.session === current, current.epoch == epoch,
        current.activeBargeCandidate?.candidateId == candidate.candidateId
      else { return }
      NSLog("matter-voice: barge-in watchdog restored gain for candidate %@", candidate.candidateId)
      self.clearBargeWatchdog(current, restoreGain: true)
    }
    current.bargeWatchdogTimer = timer
    timer.resume()
  }

  private func clearBargeWatchdog(_ current: Session, restoreGain: Bool) {
    current.bargeWatchdogTimer?.cancel()
    current.bargeWatchdogTimer = nil
    current.activeBargeCandidate = nil
    if restoreGain {
      current.playback.targetGain.store(1)
    }
  }

  // MARK: Socket & v2 Reconnect

  private func maybeSendStart(_ current: Session) {
    guard session === current, !current.closed, current.socketOpen, current.audioPrepared, !current.startSent,
      let socket = current.socket
    else { return }
    current.startSent = true
    if let host = current.host {
      refreshRoutePolicy(current, host: host)
    }
    let normalizedRoute = current.routeClass.isEmpty ? "speaker" : current.routeClass
    current.routeClass = normalizedRoute
    current.handshakePolicy = VoicePolicySnapshot(
      processingActive: current.processingActive,
      routeClass: normalizedRoute)
    current.serverEffectiveMode = nil
    var voice: [String: Any] = [
      "version": 2,
      "mode": current.effectiveMode,
      "endpointPreset": current.options.endpointPreset,
      "bargeIn": current.options.bargeIn && current.effectiveMode != "takeTurns",
      "routeClass": normalizedRoute,
      "processingActive": current.processingActive,
      "inputFormat": "pcm16_16000",
      "captureReady": current.captureVerified,
      "language": "en",
    ]
    if let botId = current.options.expectedBotId, !botId.isEmpty {
      voice["expectedBotId"] = botId
    }
    if var resume = current.resumeState {
      resume.micSeq = Int(current.unackedMic.ackedSeq)
      resume.eventSeq = current.seqGate.lastEventSeq
      resume.playedSamples = current.confirmedPlayedSamples
      voice["resume"] = resume.toDictionary()
    }
    var start: [String: Any] = [
      "type": "start",
      "mode": current.options.mode,
      "apps": [String](),
      "voice": voice,
    ]
    start["activeThreadId"] = current.options.activeThreadId ?? NSNull()
    socket.send(.string(json(start))) { _ in }
    pingLoop(current, socket)
  }

  /// Flushes/clears any orphaned playback generation on disconnect or reconnect before resuming
  /// capture, so `playingTurn >= 0` never stays stuck in rebuffering after the server closes TTS.
  private func clearOrphanedPlayback(_ current: Session) {
    clearBargeWatchdog(current, restoreGain: true)
    for turn in current.awaitingEnd {
      markFinished(current, turn)
    }
    if let turn = current.currentTurn {
      markFinished(current, turn)
    }
    current.currentTurn = nil
    current.awaitingEnd.removeAll()
    current.flushRequested.removeAll()
    current.endIndexByTurn.removeAll()
    current.overflowReported = false
    current.playback.resetOrphanedPlayback()
  }

  /// Detaches the current v2 socket cleanly without `end-call` so the server updates its echo /
  /// processing policy on resume while preserving the active 30 s lease.
  private func renegotiateSession(_ current: Session, reason: String) {
    guard session === current, !current.closed, !current.reconnecting, !current.fatalErrorReceived,
      current.protocolVersion >= 2, current.resumeState != nil
    else { return }
    let now = Clock.epochMs()
    current.reconnecting = true
    current.reconnectAttempt = 1
    current.reconnectDeadlineMs = now + Self.reconnectLeaseMs
    armReconnectDeadlineTimer(current)
    clearOrphanedPlayback(current)

    current.socket?.cancel(with: .goingAway, reason: nil)
    current.urlSession?.finishTasksAndInvalidate()
    current.socket = nil
    current.urlSession = nil
    current.socketOpen = false
    current.startSent = false
    current.readyReceived = false
    current.handshakePolicy = nil
    current.serverEffectiveMode = nil
    current.statusTracker.markConnecting()
    if muted {
      current.unackedMic.discardAll(resetNextSeqTo: current.unackedMic.ackedSeq)
      current.pendingPttEnds.clear()
    }
    emitEpoch(
      current.epoch,
      [
        "type": "reconnecting",
        "attempt": current.reconnectAttempt,
        "deadlineAt": current.reconnectDeadlineMs,
        "reason": reason,
      ])
  }

  private func handleSocketDisconnect(_ current: Session, _ socket: URLSessionWebSocketTask, error: Error?) {
    guard session === current, current.socket === socket, !current.closed else { return }
    clearOrphanedPlayback(current)
    let canReconnect = current.protocolVersion >= 2 && current.resumeState != nil && !current.fatalErrorReceived
    guard canReconnect else {
      if let error {
        if current.socketOpen {
          emitEpoch(current.epoch, ["type": "error", "message": "Voice Mode lost its connection.", "fatal": true])
        } else {
          emitEpoch(
            current.epoch,
            ["type": "error", "message": "Voice Mode couldn't connect: \(error.localizedDescription)", "fatal": true])
        }
        stopLocked(reason: "error", sendEndCall: false)
      } else {
        stopLocked(reason: "closed", sendEndCall: false)
      }
      return
    }

    let now = Clock.epochMs()
    if !current.reconnecting {
      current.reconnecting = true
      current.reconnectAttempt = 1
      current.reconnectDeadlineMs = now + Self.reconnectLeaseMs
      armReconnectDeadlineTimer(current)
    } else {
      if now >= current.reconnectDeadlineMs {
        stopLocked(reason: "expired", sendEndCall: false)
        return
      }
      current.reconnectAttempt += 1
    }

    // Close dead socket without sending `end-call` so the server's 30 s lease stays detached.
    current.socket?.cancel(with: .goingAway, reason: nil)
    current.urlSession?.finishTasksAndInvalidate()
    current.socket = nil
    current.urlSession = nil
    current.socketOpen = false
    current.startSent = false
    current.readyReceived = false
    current.handshakePolicy = nil
    current.serverEffectiveMode = nil
    current.statusTracker.markConnecting()
    // Keep queued PTT release boundaries paired with retained unacked mic frames across
    // failed reconnects; discard both together only when muted (or torn down on end).
    if muted {
      current.unackedMic.discardAll(resetNextSeqTo: current.unackedMic.ackedSeq)
      current.pendingPttEnds.clear()
    }
    emitEpoch(
      current.epoch,
      [
        "type": "reconnecting",
        "attempt": current.reconnectAttempt,
        "deadlineAt": current.reconnectDeadlineMs,
        "reason": error?.localizedDescription ?? "closed",
      ])
  }

  private func armReconnectDeadlineTimer(_ current: Session) {
    current.reconnectTimer?.cancel()
    let epoch = current.epoch
    let timer = DispatchSource.makeTimerSource(queue: queue)
    let remaining = max(0, current.reconnectDeadlineMs - Clock.epochMs())
    timer.schedule(deadline: .now() + .milliseconds(Int(remaining)))
    timer.setEventHandler { [weak self] in
      guard let self, self.session === current, current.epoch == epoch, current.reconnecting else { return }
      self.stopLocked(reason: "expired", sendEndCall: false)
    }
    current.reconnectTimer = timer
    timer.resume()
  }

  private func receive(_ current: Session, _ socket: URLSessionWebSocketTask) {
    socket.receive { [weak self] result in
      guard let self else { return }
      self.queue.async {
        guard self.session === current, current.socket === socket, !current.closed else { return }
        switch result {
        case .failure(let error):
          self.handleSocketDisconnect(current, socket, error: error)
        case .success(.string(let text)):
          if let data = text.data(using: .utf8),
            let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
          {
            self.onServerMessage(current, message)
          }
          if self.session === current, current.socket === socket, !current.closed {
            self.receive(current, socket)
          }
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
      current.socketOpen = true
      self.maybeSendStart(current)
    }
  }

  /// Latency trace: the socket's round trip every 5 s, so a turn's network share can be told
  /// apart from the clocks' offset. The server answers WebSocket pings itself.
  private func pingLoop(_ current: Session, _ socket: URLSessionWebSocketTask) {
    guard session === current, current.socket === socket, !current.closed else { return }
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
      guard let current = self.session, current.socket === webSocketTask, !current.closed else { return }
      self.handleSocketDisconnect(current, webSocketTask, error: nil)
    }
  }

  private func sendServer(_ current: Session, _ message: [String: Any]) {
    guard session === current, current.socketOpen, !current.closed, let socket = current.socket else { return }
    socket.send(.string(json(message))) { _ in }
  }

  private func emitEpoch(_ epoch: Int, _ payload: [String: Any]) {
    var stamped = payload
    stamped["epoch"] = epoch
    emit(stamped)
  }

  private func json(_ message: [String: Any]) -> String {
    guard let data = try? JSONSerialization.data(withJSONObject: message) else { return "{}" }
    return String(decoding: data, as: UTF8.self)
  }

  private func onServerMessage(_ current: Session, _ message: [String: Any]) {
    let serverEpoch = (message["epoch"] as? NSNumber)?.intValue
    let eventSeq = (message["eventSeq"] as? NSNumber)?.intValue
    guard current.seqGate.accept(epoch: serverEpoch, eventSeq: eventSeq) else {
      return
    }
    if current.pendingPlayedSamples > current.confirmedPlayedSamples {
      current.confirmedPlayedSamples = current.pendingPlayedSamples
    }

    let type = message["type"] as? String ?? ""
    switch type {
    case "ready":
      handleReady(current, message)
    case "ping":
      if let micSeq = (message["micSeq"] as? NSNumber)?.uint32Value {
        current.unackedMic.acknowledge(through: micSeq)
      }
      sendServer(current, ["type": "pong"])
    case "mic-ack":
      if let micSeq = (message["micSeq"] as? NSNumber)?.uint32Value {
        current.unackedMic.acknowledge(through: micSeq)
      }
    case "idle-warning":
      if let micSeq = (message["micSeq"] as? NSNumber)?.uint32Value {
        current.unackedMic.acknowledge(through: micSeq)
      }
      emitEpoch(current.epoch, ["type": "idle-warning"])
    case "work":
      handleWork(current, message)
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
      emitEpoch(
        current.epoch,
        [
          "type": "transcript",
          "text": message["text"] as? String ?? "",
          "final": kind == "final",
        ])
    case "turn":
      let state = message["state"] as? String ?? ""
      let turn = turnId(message)
      if let turn, turn > current.highestServerTurnId {
        current.highestServerTurnId = turn
        current.pendingPlayedSamples = 0
        current.confirmedPlayedSamples = 0
      }
      if let turn {
        var payload: [String: Any] = [
          "type": "turn",
          "turnId": Int(turn),
          "state": state,
        ]
        if let genId = (message["generationId"] as? NSNumber)?.intValue {
          payload["generationId"] = genId
        }
        if let outcome = message["outcome"] as? String {
          payload["outcome"] = outcome
        }
        emitEpoch(current.epoch, payload)
      }
      if state == "thinking" { setStatus(current, "thinking") }
      // `done` is a turn that ended without audio (a native action, a line it chose not to say).
      // A stale one must not flip a later turn's reply, still playing, to listening.
      if state == "cancelled" || state == "done" {
        clearBargeWatchdog(current, restoreGain: true)
        if current.awaitingEnd.isEmpty {
          setStatus(current, "listening")
        }
      }
    case "reply":
      if !current.tracedReply {
        current.tracedReply = true
        trace("reply-text")
      }
      emitEpoch(
        current.epoch,
        ["type": "reply", "text": message["text"] as? String ?? "", "turnId": message["turnId"] ?? NSNull()])
    case "action":
      // Mac actions (open an app, media keys) have no phone counterpart; say so, never hang.
      if let id = message["id"] as? String {
        sendServer(current, ["type": "action-result", "id": id, "ok": false, "summary": "That works only on the Mac."])
      }
    case "confirm":
      var payload: [String: Any] = [
        "type": "confirm",
        "text": message["text"] as? String ?? "",
        "deadlineAt": message["deadlineAt"] ?? 0,
        "outcome": message["outcome"] ?? NSNull(),
      ]
      if let id = message["id"] as? String { payload["id"] = id }
      if let turn = turnId(message) { payload["turnId"] = Int(turn) }
      emitEpoch(current.epoch, payload)
    case "end-of-turn-audio":
      if let turn = turnId(message) { endOfTurn(current, turn) }
    case "flush":
      if let turn = turnId(message) { flush(current, turn) }
    case "barge-in-result":
      let outcome = message["outcome"] as? String ?? "noise"
      let candidateId = message["candidateId"] as? String
      if candidateId == nil || current.activeBargeCandidate?.candidateId == candidateId {
        clearBargeWatchdog(current, restoreGain: outcome != "interrupt")
      } else if outcome != "interrupt" {
        current.playback.targetGain.store(1)
      }
      if outcome == "interrupt" {
        emitEpoch(current.epoch, ["type": "interrupted"])
      } else {
        current.playback.targetGain.store(1)
      }
    case "metrics":
      trace("server-metrics", json(message))
      emitLatency(current, message)
    case "error":
      let fatal = message["fatal"] as? Bool == true
      if fatal {
        current.fatalErrorReceived = true
      } else {
        clearBargeWatchdog(current, restoreGain: true)
      }
      emitEpoch(
        current.epoch,
        [
          "type": "error",
          "message": message["message"] as? String ?? "Voice Mode stopped.",
          "fatal": fatal,
        ])
      if fatal { stopLocked(reason: "error", sendEndCall: false) }
    default:
      return
    }
  }

  private func handleReady(_ current: Session, _ message: [String: Any]) {
    let wasReconnecting = current.reconnecting
    current.readyReceived = true
    current.reconnecting = false
    current.reconnectAttempt = 0
    current.reconnectTimer?.cancel()
    current.reconnectTimer = nil

    // Reconcile orphaned playback before resuming capture so no dead generation gates the mic.
    if wasReconnecting || current.currentTurn != nil || !current.awaitingEnd.isEmpty
      || current.playback.playingTurn.load(ordering: .relaxed) >= 0
    {
      clearOrphanedPlayback(current)
    }

    let at = (message["at"] as? NSNumber)?.doubleValue ?? Clock.epochMs()
    if current.connectMs == nil { current.connectMs = at - current.requestedAt }

    var negotiatedMode = current.effectiveMode
    var captureReady = current.captureVerified
    var recognitionReady = true
    var playbackReady = true
    var serverMuted = muted
    var serverEpoch: Int?

    if let voice = message["voice"] as? [String: Any],
      (voice["version"] as? NSNumber)?.intValue == 2,
      let envId = voice["environmentId"] as? String,
      let ownerId = voice["ownerId"] as? String,
      let sessionId = voice["sessionId"] as? String,
      let resumeHandle = voice["resumeHandle"] as? String
    {
      current.protocolVersion = 2
      let vEpoch = (voice["epoch"] as? NSNumber)?.intValue ?? 1
      let vMicSeq = (voice["micSeq"] as? NSNumber)?.intValue ?? 0
      let vEventSeq = (voice["eventSeq"] as? NSNumber)?.intValue ?? current.seqGate.lastEventSeq
      let vPlayedSamples = (voice["playedSamples"] as? NSNumber)?.intValue ?? 0
      serverEpoch = vEpoch
      current.resumeState = VoiceResumeState(
        environmentId: envId,
        ownerId: ownerId,
        sessionId: sessionId,
        epoch: vEpoch,
        resumeHandle: resumeHandle,
        micSeq: vMicSeq,
        eventSeq: vEventSeq,
        playedSamples: vPlayedSamples)
      current.confirmedPlayedSamples = vPlayedSamples
      current.pendingPlayedSamples = vPlayedSamples
      captureReady = VoiceRoutePolicy.resolveCaptureReady(
        localCaptureVerified: current.captureVerified,
        serverCaptureReady: voice["captureReady"] as? Bool)
      recognitionReady = (voice["recognitionReady"] as? Bool) ?? true
      playbackReady = (voice["playbackReady"] as? Bool) ?? true
      serverMuted = (voice["muted"] as? Bool) ?? false
      // Adopt the server's authoritative `ready.voice.mode` so client and server never disagree.
      if let mode = voice["mode"] as? String, mode == "takeTurns" || mode == "live" {
        negotiatedMode = mode
      }
      current.effectiveMode = negotiatedMode
      current.serverEffectiveMode = negotiatedMode
      let isTakeTurns = negotiatedMode == "takeTurns"
      current.sink.takeTurns.store(isTakeTurns, ordering: .relaxed)
      current.sink.bargeInEnabled.store(current.options.bargeIn && !isTakeTurns, ordering: .relaxed)

      // Sync mute before sending any mic frames so muted reconnects never leak a frame.
      if muted != serverMuted {
        sendServer(current, ["type": "mute", "muted": muted])
      }
      let serverSeq = UInt32(max(0, vMicSeq))
      if muted {
        current.unackedMic.discardAll(resetNextSeqTo: serverSeq)
        current.pendingPttEnds.clear()
      } else if let socket = current.socket {
        let replay = current.unackedMic.prepareReplay(serverMicSeq: serverSeq)
        if replay.droppedMs > 0 {
          emitEpoch(current.epoch, ["type": "audio-gap", "droppedMs": replay.droppedMs])
        }
        let actions = current.pendingPttEnds.planReplay(
          frames: replay.frames,
          serverMicSeq: serverSeq,
          shiftedBy: replay.shiftedBy)
        for action in actions {
          switch action {
          case .audio(_, let data):
            socket.send(.data(data)) { _ in }
          case .pttEnd(let throughMicSeq, let pttAt):
            sendServer(current, ["type": "ptt-end", "at": pttAt, "throughMicSeq": Int(throughMicSeq)])
          }
        }
      }
    } else {
      // Legacy v1 server: raw PCM frames, no resume handle.
      current.protocolVersion = 1
      if muted {
        current.unackedMic.discardAll()
        current.pendingPttEnds.clear()
      } else if let socket = current.socket {
        for pcm in current.unackedMic.drainRawPcm() {
          socket.send(.data(pcm)) { _ in }
        }
        for release in current.pendingPttEnds.drainRawReleases() {
          sendServer(current, ["type": "ptt-end", "at": release.at])
        }
      }
    }

    var readyEvent: [String: Any] = [
      "type": "ready",
      "version": current.protocolVersion,
      "mode": negotiatedMode,
      "processingActive": current.processingActive,
      "routeClass": current.routeClass,
      "captureReady": captureReady,
      "recognitionReady": recognitionReady,
      "playbackReady": playbackReady,
      "muted": muted,
    ]
    if let serverEpoch { readyEvent["serverEpoch"] = serverEpoch }
    emitEpoch(current.epoch, readyEvent)
    if wasReconnecting {
      emitEpoch(current.epoch, ["type": "reconnected"])
    }
    emitEpoch(
      current.epoch,
      [
        "type": "session",
        "micReadyMs": current.micReadyMs ?? NSNull(),
        "connectMs": current.connectMs ?? NSNull(),
        "model": message["model"] ?? NSNull(),
      ])
    // Explicitly settle listening status on `ready` (bypassing deduplication after reconnect).
    setStatus(current, "listening", force: true)

    // If hardware/route policy shifted while `start` was in flight, renegotiate once.
    // Never renegotiate merely because the server enforced a stricter `ready.voice.mode`.
    let localPolicy = VoicePolicySnapshot(
      processingActive: current.processingActive,
      routeClass: current.routeClass.isEmpty ? "speaker" : current.routeClass)
    if VoiceRoutePolicy.requiresRenegotiation(
      handshakePolicy: current.handshakePolicy,
      localPolicy: localPolicy)
    {
      let localDesired = VoiceRoutePolicy.resolveEffectiveMode(
        requestedMode: current.options.voiceMode,
        routeClass: localPolicy.routeClass,
        processingActive: localPolicy.processingActive,
        bargeIn: current.options.bargeIn)
      if localDesired == "takeTurns" {
        current.effectiveMode = "takeTurns"
        current.sink.takeTurns.store(true, ordering: .relaxed)
        current.sink.bargeInEnabled.store(false, ordering: .relaxed)
      }
      renegotiateSession(current, reason: "route-policy-changed")
    }
  }

  private func handleWork(_ current: Session, _ message: [String: Any]) {
    guard
      let taskId = message["taskId"] as? String,
      let environmentId = message["environmentId"] as? String,
      let threadId = message["threadId"] as? String,
      let runId = message["runId"] as? String,
      let status = message["status"] as? String
    else { return }
    var work: [String: Any] = [
      "taskId": taskId,
      "turnId": (message["turnId"] as? NSNumber)?.intValue ?? 0,
      "environmentId": environmentId,
      "threadId": threadId,
      "runId": runId,
      "revision": (message["revision"] as? NSNumber)?.intValue ?? 1,
      "status": status,
      "summary": message["summary"] as? String ?? "",
    ]
    if let requestId = message["requestId"] as? String, !requestId.isEmpty {
      work["requestId"] = requestId
    }
    emitEpoch(current.epoch, ["type": "work", "work": work])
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
    emitEpoch(
      current.epoch,
      [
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
      clearBargeWatchdog(current, restoreGain: true)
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
    clearBargeWatchdog(current, restoreGain: true)
    if current.currentTurn == turn { current.currentTurn = nil }
    markFinished(current, turn)
    if current.awaitingEnd.contains(turn) {
      if current.flushRequested.insert(turn).inserted {
        let index = current.endIndexByTurn[turn] ?? current.playback.writePosition
        current.playback.send(PlaybackCommand(kind: .flush, turn: turn, index: index))
      }
      return
    }
    sendPlayback(current, turn, "flushed", at: Clock.epochMs(), playedFrames: 0)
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
    sendPlayback(current, turn, "drained", at: Clock.epochMs(), playedFrames: 0)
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
    guard session === current, !current.closed else { return }
    while let event = current.playback.events.pop() {
      guard event.epoch == current.epoch else { continue }
      switch event.kind {
      case .started:
        trace("reply-audio-started", String(format: "at=%.0f output_latency=%.0f", event.at, VoiceAudioHost.outputLatencyMs))
        current.audibleAt[event.turn] = event.at + VoiceAudioHost.outputLatencyMs
        sendPlayback(current, event.turn, "started", at: event.at, playedFrames: event.playedFrames)
        if !current.reconnecting { setStatus(current, "speaking") }
      case .stalled:
        sendPlayback(current, event.turn, "stalled", at: event.at, playedFrames: event.playedFrames)
      case .drained, .flushed:
        guard current.awaitingEnd.remove(event.turn) != nil else { continue }
        current.flushRequested.remove(event.turn)
        current.endIndexByTurn.removeValue(forKey: event.turn)
        if current.currentTurn == event.turn { current.currentTurn = nil }
        markFinished(current, event.turn)
        clearBargeWatchdog(current, restoreGain: true)
        sendPlayback(
          current, event.turn, event.kind == .drained ? "drained" : "flushed",
          at: event.at, playedFrames: event.playedFrames)
        if !current.reconnecting && (event.kind == .drained || current.awaitingEnd.isEmpty) {
          setStatus(current, "listening")
        }
      }
    }
  }

  private func sendPlayback(_ current: Session, _ turn: UInt32, _ name: String, at: Double, playedFrames: Int) {
    var payload: [String: Any] = [
      "type": "playback",
      "turnId": Int(turn),
      "generationId": Int(turn),
      "event": name,
      "at": at,
      "playedMs": Double(playedFrames) * PlaybackCore.msPerFrame,
      "playedSamples": playedFrames,
    ]
    if current.protocolVersion < 2 {
      payload.removeValue(forKey: "generationId")
      payload.removeValue(forKey: "playedSamples")
    } else if current.socketOpen && current.readyReceived && turn >= current.highestServerTurnId {
      current.pendingPlayedSamples = max(current.pendingPlayedSamples, playedFrames)
    }
    sendServer(current, payload)
  }

  private func startLevelTimer(_ current: Session) {
    let timer = DispatchSource.makeTimerSource(queue: queue)
    timer.schedule(deadline: .now(), repeating: .nanoseconds(66_666_667), leeway: .milliseconds(5))
    timer.setEventHandler { [weak current] in
      guard let current, !current.closed else { return }
      VoiceLevelBus.shared.input.store(current.sink.inputLevel.exchange(0))
      VoiceLevelBus.shared.output.store(current.playback.outputLevel.exchange(0))
    }
    current.levelTimer = timer
    timer.resume()
  }

  // MARK: VoiceCaptureOutput (capture thread)

  func captureFrame(_ samples: UnsafePointer<Int16>, count: Int, capturedAt: Double, epoch: Int) {
    let pcm = Data(bytes: samples, count: count * 2)
    queue.async {
      guard let current = self.session, current.epoch == epoch, !current.closed, !self.muted else { return }
      let appended = current.unackedMic.append(pcm: pcm)
      if current.readyReceived && current.socketOpen && !current.reconnecting, let socket = current.socket {
        let frame = current.protocolVersion >= 2 ? appended.v2Frame : pcm
        socket.send(.data(frame)) { _ in }
        if current.protocolVersion < 2 {
          current.unackedMic.acknowledge(through: appended.seq)
        }
      }
    }
  }

  func captureReady(requestedAt: Double, engineStartedAt: Double, firstFrameAt: Double, source: String, epoch: Int) {
    queue.async {
      guard let current = self.session, current.epoch == epoch, !current.closed else { return }
      current.micReadyMs = firstFrameAt - requestedAt
      if !current.captureVerified {
        current.captureVerified = true
        self.emitRoute(current)
      }
      self.emitEpoch(
        current.epoch,
        [
          "type": "session",
          "micReadyMs": current.micReadyMs ?? NSNull(),
          "connectMs": current.connectMs ?? NSNull(),
          "model": NSNull(),
        ])
    }
  }

  func captureVad(speech: Bool, at: Double, epoch: Int) {
    queue.async {
      guard let current = self.session, current.epoch == epoch, !current.closed, !self.muted else { return }
      self.trace(speech ? "vad-start" : "vad-end", String(format: "at=%.0f", at))
      if speech {
        self.sendServer(current, ["type": "speech-start", "at": at])
        self.emitEpoch(current.epoch, ["type": "vad", "speech": true])
      } else {
        current.speechEnds.append(at)
        if current.speechEnds.count > 16 { current.speechEnds.removeFirst() }
        self.emitEpoch(current.epoch, ["type": "vad", "speech": false])
      }
    }
  }

  func captureBargeIn(at: Double, playedMs: Double, generationId: UInt32, candidateId: String, epoch: Int) {
    queue.async {
      guard let current = self.session, current.epoch == epoch, !current.closed, !self.muted else {
        self.session?.playback.targetGain.store(1)
        return
      }
      if current.effectiveMode == "takeTurns" || !current.options.bargeIn {
        current.playback.targetGain.store(1)
        return
      }
      self.armBargeWatchdog(
        current,
        candidate: BargeCandidateState(candidateId: candidateId, generationId: generationId, startedAtMs: at))
      var payload: [String: Any] = ["type": "barge-in", "at": at, "playedMs": playedMs]
      if current.protocolVersion >= 2 {
        payload["candidateId"] = candidateId
        payload["generationId"] = Int(generationId)
      }
      self.sendServer(current, payload)
    }
  }

  /// One line per pipeline step, epoch ms on this phone's clock (server `at` values are the Mac's),
  /// so a console capture of a development build shows where a turn's time goes.
  private func trace(_ step: String, _ detail: String = "") {
    #if DEBUG
      NSLog("matter-voice-trace: %.0f %@ %@", Clock.epochMs(), step, detail)
    #endif
  }

  func captureError(_ message: String, epoch: Int) {
    NSLog("matter-voice[epoch=%d]: %@", epoch, message)
  }
}
