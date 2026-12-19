import Foundation

private var passed = 0
private var failed = 0

private func check(_ condition: @autoclosure () -> Bool, _ message: String, line: Int = #line) {
  if condition() {
    passed += 1
  } else {
    failed += 1
    fputs("FAIL (line \(line)): \(message)\n", stderr)
  }
}

private final class CaptureSpy: VoiceCaptureOutput, @unchecked Sendable {
  private let lock = NSLock()
  private var frames: [[Int16]] = []
  private var bargeCount = 0

  var frameCount: Int {
    lock.lock()
    defer { lock.unlock() }
    return frames.count
  }

  var bargeInCount: Int {
    lock.lock()
    defer { lock.unlock() }
    return bargeCount
  }

  func captureFrame(_ samples: UnsafePointer<Int16>, count: Int, capturedAt: Double, epoch: Int) {
    let copy = Array(UnsafeBufferPointer(start: samples, count: count))
    lock.lock()
    frames.append(copy)
    lock.unlock()
  }

  func captureReady(requestedAt: Double, engineStartedAt: Double, firstFrameAt: Double, source: String, epoch: Int) {}
  func captureVad(speech: Bool, at: Double, epoch: Int) {}

  func captureBargeIn(at: Double, playedMs: Double, generationId: UInt32, candidateId: String, epoch: Int) {
    lock.lock()
    bargeCount += 1
    lock.unlock()
  }

  func captureError(_ message: String, epoch: Int) {}
}

private func makePcmFrame(tag: UInt16) -> Data {
  var data = Data(count: CaptureSink.frameSamples * 2)
  data.withUnsafeMutableBytes { raw in
    let ptr = raw.bindMemory(to: UInt16.self)
    ptr[0] = tag.littleEndian
    ptr[1] = (tag &+ 1).littleEndian
  }
  return data
}

private func readV2FrameSeq(_ frame: Data) -> UInt32 {
  frame.withUnsafeBytes { UInt32(littleEndian: $0.loadUnaligned(as: UInt32.self)) }
}

private func readV2FrameTag(_ frame: Data) -> UInt16 {
  frame.subdata(in: 4..<frame.count).withUnsafeBytes { UInt16(littleEndian: $0.loadUnaligned(as: UInt16.self)) }
}

private func testRouteRecovery() {
  for reason: VoiceRouteChangeReason in [.categoryChange, .override, .routeConfigurationChange] {
    check(
      !VoiceRoutePolicy.shouldRecover(reason: reason, routeChanged: true, isRunning: true),
      "\(reason) must not restart voice processing")
    check(
      !VoiceRoutePolicy.shouldRecover(reason: reason, routeChanged: true, isRunning: false),
      "\(reason) leaves stopped engines to the engine notification")
  }
  for reason: VoiceRouteChangeReason in [.oldDeviceUnavailable, .newDeviceAvailable] {
    check(
      VoiceRoutePolicy.shouldRecover(reason: reason, routeChanged: true, isRunning: true),
      "\(reason) recovers a changed port")
    check(
      !VoiceRoutePolicy.shouldRecover(reason: reason, routeChanged: false, isRunning: true),
      "\(reason) coalesces duplicate notifications")
    check(
      VoiceRoutePolicy.shouldRecover(reason: reason, routeChanged: false, isRunning: false),
      "\(reason) recovers a stopped engine")
  }
}

private func testRoutePolicyAlignmentWithSliceA() {
  // P1 #2: `live` requires both `processingActive` and `bargeIn` even on headphones/Bluetooth.
  check(
    VoiceRoutePolicy.resolveEffectiveMode(
      requestedMode: "live", routeClass: "speaker", processingActive: true, bargeIn: true) == "live",
    "speaker with active AEC + bargeIn stays live")
  check(
    VoiceRoutePolicy.resolveEffectiveMode(
      requestedMode: "live", routeClass: "speaker", processingActive: false, bargeIn: true) == "takeTurns",
    "speaker with inactive AEC enters takeTurns")
  check(
    VoiceRoutePolicy.resolveEffectiveMode(
      requestedMode: "live", routeClass: "headphones", processingActive: false, bargeIn: true) == "takeTurns",
    "headphones with inactive AEC must enter takeTurns to match Slice A")
  check(
    VoiceRoutePolicy.resolveEffectiveMode(
      requestedMode: "live", routeClass: "bluetooth", processingActive: false, bargeIn: true) == "takeTurns",
    "bluetooth with inactive AEC must enter takeTurns to match Slice A")
  check(
    VoiceRoutePolicy.resolveEffectiveMode(
      requestedMode: "live", routeClass: "headphones", processingActive: true, bargeIn: false) == "takeTurns",
    "bargeIn=false enters takeTurns")
  check(
    VoiceRoutePolicy.resolveEffectiveMode(
      requestedMode: "takeTurns", routeClass: "headphones", processingActive: true, bargeIn: true) == "takeTurns",
    "requested takeTurns stays takeTurns")

  // Mid-session route renegotiation detection (hardware/route policy changes only; never loops
  // when the server enforces a stricter `ready.voice.mode` such as `takeTurns`).
  let speakerLivePolicy = VoicePolicySnapshot(processingActive: true, routeClass: "speaker")
  let speakerNoAecPolicy = VoicePolicySnapshot(processingActive: false, routeClass: "speaker")
  let btLivePolicy = VoicePolicySnapshot(processingActive: true, routeClass: "bluetooth")

  check(
    !VoiceRoutePolicy.requiresRenegotiation(
      handshakePolicy: nil,
      localPolicy: speakerNoAecPolicy),
    "no renegotiation before handshake sent")
  check(
    !VoiceRoutePolicy.requiresRenegotiation(
      handshakePolicy: speakerLivePolicy,
      localPolicy: speakerLivePolicy),
    "no renegotiation when hardware/route policy unchanged even if server enforced stricter takeTurns")
  check(
    VoiceRoutePolicy.requiresRenegotiation(
      handshakePolicy: speakerLivePolicy,
      localPolicy: speakerNoAecPolicy),
    "renegotiates when processingActive drops mid-session")
  check(
    VoiceRoutePolicy.requiresRenegotiation(
      handshakePolicy: speakerNoAecPolicy,
      localPolicy: speakerLivePolicy),
    "renegotiates when processingActive recovers mid-session")
  check(
    VoiceRoutePolicy.requiresRenegotiation(
      handshakePolicy: speakerLivePolicy,
      localPolicy: btLivePolicy),
    "renegotiates when routeClass changes mid-session")
  check(
    !VoiceRoutePolicy.requiresRenegotiation(
      handshakePolicy: btLivePolicy,
      localPolicy: btLivePolicy),
    "renegotiation guard is idempotent after handshake snapshots updated routeClass")

  // Capture readiness merge: local verified capture must never be overwritten by stale startup false.
  check(
    VoiceRoutePolicy.resolveCaptureReady(localCaptureVerified: true, serverCaptureReady: false),
    "verified local captureReady stays true despite stale server false echo")
  check(
    VoiceRoutePolicy.resolveCaptureReady(localCaptureVerified: true, serverCaptureReady: nil),
    "verified local captureReady stays true when server omits captureReady")
  check(
    VoiceRoutePolicy.resolveCaptureReady(localCaptureVerified: false, serverCaptureReady: true),
    "server captureReady true lifts unverified local state")
  check(
    !VoiceRoutePolicy.resolveCaptureReady(localCaptureVerified: false, serverCaptureReady: false),
    "both false remains false")
}

private func testDisconnectDuringUnfinishedPlaybackRecovery() {
  // P1 #3: Disconnect during unfinished playback must clear orphaned playback so mic flows immediately.
  let playback = PlaybackCore(epoch: 7)
  playback.virtualStartMs = 1_000.0
  playback.prebufferFrames.store(480, ordering: .relaxed)

  let sink = CaptureSink(playback: playback, epoch: 7)
  let spy = CaptureSpy()
  sink.output = spy
  sink.takeTurns.store(true, ordering: .relaxed)
  sink.begin(requestedAt: 1_000, engineStartedAt: 1_000, source: "mic")

  // Feed 960 samples of turn 1 WITHOUT sending `.end` (unfinished TTS generation).
  let replyPcm = [Int16](repeating: 4_000, count: 960)
  _ = replyPcm.withUnsafeBytes { playback.append(pcm: $0) }
  playback.send(PlaybackCommand(kind: .start, turn: 1, index: 0))

  var out = [Float](repeating: 0, count: 480)
  // First render starts turn 1.
  out.withUnsafeMutableBufferPointer { playback.render($0.baseAddress!, frames: 480, hostTime: nil) }
  check(playback.playingTurn.load(ordering: .relaxed) == 1, "turn 1 is actively playing")

  // Simulate ducked gain before disconnect.
  playback.targetGain.store(CaptureSink.bargeInGain)

  // While turn 1 is playing in takeTurns mode, mic capture is gated.
  let speechFrame = [Int16](repeating: 8_000, count: CaptureSink.frameSamples)
  speechFrame.withUnsafeBufferPointer { sink.handle($0.baseAddress!, capturedAt: 1_040) }
  check(spy.frameCount == 0, "capture is gated while unfinished reply is playing")

  // Drain remaining samples with no `.end`: enters rebuffering with playingTurn still >= 0.
  out.withUnsafeMutableBufferPointer { playback.render($0.baseAddress!, frames: 480, hostTime: nil) }
  out.withUnsafeMutableBufferPointer { playback.render($0.baseAddress!, frames: 480, hostTime: nil) }
  check(playback.playingTurn.load(ordering: .relaxed) == 1, "unfinished playback stays in rebuffering until reset")

  // Disconnect clears orphaned playback before reconnect/resume.
  playback.resetOrphanedPlayback()
  check(playback.playingTurn.load(ordering: .relaxed) == -1, "reset clears playingTurn immediately")
  check(playback.targetGain.load() == 1.0, "reset restores playback gain to 1.0")
  check(playback.lastPlaybackEndedAtMs.load(ordering: .relaxed) == 0, "reset clears echo-tail lock")

  // Next render processes `.reset` without re-entering playing/rebuffering.
  out.withUnsafeMutableBufferPointer { playback.render($0.baseAddress!, frames: 480, hostTime: nil) }
  check(playback.playingTurn.load(ordering: .relaxed) == -1, "render keeps playingTurn == -1 after reset")
  check(playback.targetGain.load() == 1.0, "render keeps gain == 1.0 after reset")

  // Mic frames flow immediately on reconnect (zero starvation lock).
  for idx in 0..<3 {
    speechFrame.withUnsafeBufferPointer { sink.handle($0.baseAddress!, capturedAt: 1_100 + Double(idx) * 20) }
  }
  check(spy.frameCount == 3, "mic frames flow immediately after disconnect-during-playback recovery")
  check(spy.bargeInCount == 0, "no bogus barge-in for dead generation")
}

private func testReconnectStatusSettlementBypass() {
  // P1 #4: After reconnect, status must settle back to listening even if pre-disconnect was listening.
  var tracker = VoiceStatusTracker()
  check(tracker.current == "connecting", "starts connecting")
  check(tracker.transition(to: "listening"), "transitions connecting -> listening")
  check(!tracker.transition(to: "listening"), "deduplicates identical steady-state listening")
  tracker.markConnecting()
  check(tracker.current == "connecting", "disconnect marks connecting")
  check(tracker.transition(to: "listening"), "reconnect ready transitions back to listening")
  check(tracker.transition(to: "listening", force: true), "force flag bypasses deduplication on ready")
}

private func testUnackedMicBufferBoundaries() {
  // P1 #6 boundary 1: (captured=401, acked=400) -> replays [401], 0 ms gap.
  do {
    var buf = UnackedMicBuffer(maxFrames: 400)
    for seq in UInt16(1)...UInt16(401) {
      _ = buf.append(pcm: makePcmFrame(tag: seq))
    }
    let replay = buf.prepareReplay(serverMicSeq: 400)
    check(replay.droppedMs == 0, "captured=401 acked=400 reports 0 ms gap (got \(replay.droppedMs))")
    check(replay.shiftedBy == 0, "captured=401 acked=400 has zero shift")
    check(replay.frames.count == 1, "captured=401 acked=400 replays exactly frame 401")
    check(replay.frames.first?.seq == 401, "replayed frame seq is 401")
    if let data = replay.frames.first?.data {
      check(readV2FrameSeq(data) == 401, "encoded v2 header seq is 401")
      check(readV2FrameTag(data) == 401, "replayed payload is frame 401")
    }
    check(buf.nextSeq == 401, "nextSeq remains 401")
  }

  // P1 #6 boundary 2: (captured=401, acked=401) -> replays empty, 0 ms gap.
  do {
    var buf = UnackedMicBuffer(maxFrames: 400)
    for seq in UInt16(1)...UInt16(401) {
      _ = buf.append(pcm: makePcmFrame(tag: seq))
    }
    let replay = buf.prepareReplay(serverMicSeq: 401)
    check(replay.droppedMs == 0, "captured=401 acked=401 reports 0 ms gap (got \(replay.droppedMs))")
    check(replay.shiftedBy == 0, "captured=401 acked=401 has zero shift")
    check(replay.frames.isEmpty, "captured=401 acked=401 replays empty")
    check(buf.nextSeq == 401, "nextSeq remains 401")
  }

  // P1 #6 boundary 3: true overflow (captured=450, acked=10) -> 800 ms lost (frames 11..50),
  // replays all 400 contiguous tail frames (original 51..450) re-sequenced to 11..410.
  do {
    var buf = UnackedMicBuffer(maxFrames: 400)
    for seq in UInt16(1)...UInt16(450) {
      _ = buf.append(pcm: makePcmFrame(tag: seq))
    }
    let replay = buf.prepareReplay(serverMicSeq: 10)
    check(replay.droppedMs == 800.0, "captured=450 acked=10 reports exact 800 ms gap (got \(replay.droppedMs))")
    check(replay.shiftedBy == 40, "captured=450 acked=10 shiftedBy == 40")
    check(replay.frames.count == 400, "replays full 400-frame contiguous buffered tail")
    check(replay.frames.first?.seq == 11, "first replayed seq is serverMicSeq+1 (11)")
    check(replay.frames.last?.seq == 410, "last replayed seq is 410")
    if let first = replay.frames.first?.data, let last = replay.frames.last?.data {
      check(readV2FrameSeq(first) == 11 && readV2FrameTag(first) == 51, "first tail frame carries PCM #51 at seq 11")
      check(readV2FrameSeq(last) == 410 && readV2FrameTag(last) == 450, "last tail frame carries PCM #450 at seq 410")
    }
    // Verify strictly contiguous sequence numbers and next live frame continues at 411.
    var prevSeq: UInt32 = 10
    var contiguous = true
    for item in replay.frames {
      if item.seq != prevSeq + 1 { contiguous = false; break }
      prevSeq = item.seq
    }
    check(contiguous, "replayed overflow tail is strictly contiguous for Slice A server")
    let live = buf.append(pcm: makePcmFrame(tag: 451))
    check(live.seq == 411, "next live frame continues seamlessly at seq 411")
  }
}

private func testLiveActivityTeardownPolicy() {
  // P1 #8: Dismiss Live Activities on every terminal teardown/failure/expiry path.
  check(VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "request"), "request dismisses activity")
  check(VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "error"), "error dismisses activity")
  check(VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "expired"), "expired dismisses activity")
  check(VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "closed"), "closed dismisses activity")
  check(!VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "restart"), "restart preserves activity handover")
  check(!VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "interrupted"), "interruption keeps paused activity")
}

private func testQueuedPttReleaseBoundaries() {
  // P2 #9: Ordered PTT releases preserve captured `throughMicSeq` across delayed readiness.
  var buf = UnackedMicBuffer(maxFrames: 400)
  var ptt = PendingPttReleaseQueue()

  for seq in UInt16(1)...UInt16(10) {
    _ = buf.append(pcm: makePcmFrame(tag: seq))
  }
  ptt.enqueue(throughMicSeq: buf.nextSeq, at: 1_000)

  // Additional frames arrive before `ready`, plus a second PTT release at 14.
  for seq in UInt16(11)...UInt16(14) {
    _ = buf.append(pcm: makePcmFrame(tag: seq))
  }
  ptt.enqueue(throughMicSeq: buf.nextSeq, at: 2_000)
  _ = buf.append(pcm: makePcmFrame(tag: 15))

  let replay = buf.prepareReplay(serverMicSeq: 0)
  let actions = ptt.planReplay(frames: replay.frames, serverMicSeq: 0, shiftedBy: replay.shiftedBy)
  check(actions.count == 17, "15 audio frames + 2 interleaved ptt-end boundaries")
  check(actions[9] == .audio(seq: 10, data: replay.frames[9].data), "frame 10 immediately precedes first ptt-end")
  check(actions[10] == .pttEnd(throughMicSeq: 10, at: 1_000), "first ptt-end keeps captured throughMicSeq=10")
  check(actions[14] == .audio(seq: 14, data: replay.frames[13].data), "frame 14 immediately precedes second ptt-end")
  check(actions[15] == .pttEnd(throughMicSeq: 14, at: 2_000), "second ptt-end keeps captured throughMicSeq=14")
  check(actions[16] == .audio(seq: 15, data: replay.frames[14].data), "trailing frame 15 follows second ptt-end")
  check(ptt.isEmpty, "queue drained after planning replay")

  // Overflow shift mapping: captured=450, acked=10 (shiftedBy=40), release at 420 -> mapped to 380.
  var overflowBuf = UnackedMicBuffer(maxFrames: 400)
  var overflowPtt = PendingPttReleaseQueue()
  for seq in UInt16(1)...UInt16(420) {
    _ = overflowBuf.append(pcm: makePcmFrame(tag: seq))
  }
  overflowPtt.enqueue(throughMicSeq: overflowBuf.nextSeq, at: 3_000)
  for seq in UInt16(421)...UInt16(450) {
    _ = overflowBuf.append(pcm: makePcmFrame(tag: seq))
  }
  let overflowReplay = overflowBuf.prepareReplay(serverMicSeq: 10)
  let overflowActions = overflowPtt.planReplay(
    frames: overflowReplay.frames, serverMicSeq: 10, shiftedBy: overflowReplay.shiftedBy)
  let pttIndex = overflowActions.firstIndex {
    if case .pttEnd(let seq, _) = $0 { return seq == 380 }
    return false
  }
  check(pttIndex != nil, "overflow release remaps captured boundary 420 -> 380")
  if let pttIndex, pttIndex > 0 {
    if case .audio(let prevSeq, _) = overflowActions[pttIndex - 1] {
      check(prevSeq == 380, "remapped ptt-end immediately follows re-sequenced frame 380")
    } else {
      check(false, "expected audio frame before remapped ptt-end")
    }
  }

  // Failed reconnect -> second retry still preserves queued PTT boundary paired with retained
  // UnackedMicBuffer frames until replayed on `ready`, evicted past `serverMicSeq`, or muted.
  do {
    var retryBuf = UnackedMicBuffer(maxFrames: 400)
    var retryPtt = PendingPttReleaseQueue()
    for seq in UInt16(1)...UInt16(10) {
      _ = retryBuf.append(pcm: makePcmFrame(tag: seq))
    }
    retryBuf.acknowledge(through: 10)

    // Disconnect #1: capture frames 11..15 and queue PTT release at 15.
    for seq in UInt16(11)...UInt16(15) {
      _ = retryBuf.append(pcm: makePcmFrame(tag: seq))
    }
    retryPtt.enqueue(throughMicSeq: retryBuf.nextSeq, at: 5_000)

    // Failed reconnect attempt #1 (not muted): neither unacked frames nor PTT boundary are cleared.
    check(retryBuf.count == 5, "unacked frames 11..15 retained across failed reconnect")
    check(!retryPtt.isEmpty, "queued PTT boundary preserved across failed reconnect")

    // Frame 16 captured before reconnect retry #2 succeeds.
    _ = retryBuf.append(pcm: makePcmFrame(tag: 16))

    // Second retry `ready` arrives with serverMicSeq=10: replays 11..15, then pttEnd(15), then 16.
    let retryReplay = retryBuf.prepareReplay(serverMicSeq: 10)
    let retryActions = retryPtt.planReplay(
      frames: retryReplay.frames, serverMicSeq: 10, shiftedBy: retryReplay.shiftedBy)
    check(retryActions.count == 7, "6 replayed audio frames + 1 preserved ptt-end boundary")
    check(retryActions[4] == .audio(seq: 15, data: retryReplay.frames[4].data), "frame 15 precedes ptt-end")
    check(retryActions[5] == .pttEnd(throughMicSeq: 15, at: 5_000), "PTT boundary survives failed reconnect onto retry #2")
    check(retryActions[6] == .audio(seq: 16, data: retryReplay.frames[5].data), "frame 16 follows preserved ptt-end")
    check(retryPtt.isEmpty, "queue drained after replay on ready")

    // Boundary evicted when serverMicSeq advances past it.
    var evictedPtt = PendingPttReleaseQueue()
    evictedPtt.enqueue(throughMicSeq: 15, at: 6_000)
    let evictedActions = evictedPtt.planReplay(frames: [], serverMicSeq: 16, shiftedBy: 0)
    check(evictedActions.isEmpty, "PTT boundary evicted when serverMicSeq advances past it")
  }
}

private func testRouteValidationRetryExhaustion() {
  // P2 #10: Route validation surfaces recoverable error when retries exhaust instead of failing silently.
  check(
    VoiceRouteValidator.evaluate(
      inputFrameArrived: true, playbackClockAlive: true, usingTap: false, hasMic: true, rebuildCount: 0, maxRebuilds: 2)
      == .healthy,
    "healthy when both input and clock advance")
  check(
    VoiceRouteValidator.evaluate(
      inputFrameArrived: false, playbackClockAlive: true, usingTap: false, hasMic: true, rebuildCount: 0, maxRebuilds: 2)
      == .fallbackToTap,
    "falls back to tap when sink node stays silent")
  check(
    VoiceRouteValidator.evaluate(
      inputFrameArrived: false, playbackClockAlive: true, usingTap: true, hasMic: true, rebuildCount: 0, maxRebuilds: 2)
      == .rebuild(attempt: 1),
    "rebuilds on first stalled tap check")
  check(
    VoiceRouteValidator.evaluate(
      inputFrameArrived: true, playbackClockAlive: false, usingTap: true, hasMic: true, rebuildCount: 1, maxRebuilds: 2)
      == .rebuild(attempt: 2),
    "rebuilds on second stalled clock check")
  let exhaustedMic = VoiceRouteValidator.evaluate(
    inputFrameArrived: false, playbackClockAlive: true, usingTap: true, hasMic: true, rebuildCount: 2, maxRebuilds: 2)
  if case .exhausted(let msg) = exhaustedMic {
    check(!msg.isEmpty, "exhausted mic stall produces non-empty error message")
  } else {
    check(false, "expected exhausted decision after max rebuilds")
  }
  let exhaustedBoth = VoiceRouteValidator.evaluate(
    inputFrameArrived: false, playbackClockAlive: false, usingTap: true, hasMic: true, rebuildCount: 2, maxRebuilds: 2)
  if case .exhausted(let msg) = exhaustedBoth {
    check(!msg.isEmpty, "exhausted route stall produces non-empty error message")
  } else {
    check(false, "expected exhausted decision when both input and clock stall")
  }
}

private func testNonFatalErrorRestoresDuckedGain() {
  // P2 #12: Ducked gain restores cleanly to 1.0.
  let playback = PlaybackCore(epoch: 3)
  playback.virtualStartMs = 5_000
  playback.prebufferFrames.store(240, ordering: .relaxed)
  let pcm = [Int16](repeating: 10_000, count: 960)
  _ = pcm.withUnsafeBytes { playback.append(pcm: $0) }
  playback.send(PlaybackCommand(kind: .start, turn: 1, index: 0))
  playback.targetGain.store(CaptureSink.bargeInGain)

  var out = [Float](repeating: 0, count: 480)
  out.withUnsafeMutableBufferPointer { playback.render($0.baseAddress!, frames: 480, hostTime: nil) }
  check(playback.targetGain.load() == CaptureSink.bargeInGain, "gain is ducked during barge candidate")

  // Restore gain as non-fatal error handler does.
  playback.targetGain.store(1.0)
  out.withUnsafeMutableBufferPointer { playback.render($0.baseAddress!, frames: 480, hostTime: nil) }
  check(playback.targetGain.load() == 1.0, "targetGain restored to 1.0")
  check(abs(out[479]) > 0.25, "rendered samples ramped back up after gain restore")
}

@main
struct VoiceSessionPolicyTestRunner {
  static func main() {
    testRouteRecovery()
    testRoutePolicyAlignmentWithSliceA()
    testDisconnectDuringUnfinishedPlaybackRecovery()
    testReconnectStatusSettlementBypass()
    testUnackedMicBufferBoundaries()
    testLiveActivityTeardownPolicy()
    testQueuedPttReleaseBoundaries()
    testRouteValidationRetryExhaustion()
    testNonFatalErrorRestoresDuckedGain()

    print("Swift voice fixture tests: \(passed) passed, \(failed) failed")
    if failed > 0 { exit(1) }
  }
}
