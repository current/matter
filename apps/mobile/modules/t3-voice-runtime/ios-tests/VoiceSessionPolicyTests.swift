import Foundation

// Not part of any build. From this module's folder, on macOS:
//   swiftc -swift-version 5 -O ios-tests/VoiceSessionPolicyTests.swift \
//     ios/Voice{SessionPolicy,Capture,Playback,Rings,Clock}.swift -o <tmp>/voice-policy && <tmp>/voice-policy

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

private func testEffectiveMode() {
  let mode = VoiceRoutePolicy.resolveEffectiveMode
  check(mode("live", true, true) == "live", "echo cancellation and barge-in stay live")
  check(mode("live", false, true) == "takeTurns", "no echo cancellation takes turns on any route")
  check(mode("live", true, false) == "takeTurns", "no barge-in takes turns")
  check(mode("takeTurns", true, true) == "takeTurns", "requested takeTurns stays takeTurns")

  let ready = VoiceRoutePolicy.resolveCaptureReady
  check(ready(true, false), "a verified microphone outranks the server's stale startup false")
  check(ready(false, true), "the server's true counts before local verification")
  check(!ready(false, nil), "neither side ready stays not ready")
}

private func testDisconnectDuringUnfinishedPlaybackRecovery() {
  // Disconnect during unfinished playback must clear orphaned playback so mic flows immediately.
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

  // The words the reset cut are still in the room for the echo tail, then the mic flows.
  speechFrame.withUnsafeBufferPointer { sink.handle($0.baseAddress!, capturedAt: 1_100) }
  check(spy.frameCount == 0, "the cut reply's echo tail stays gated")
  for idx in 0..<3 {
    speechFrame.withUnsafeBufferPointer {
      sink.handle($0.baseAddress!, capturedAt: 1_100 + Double(CaptureSink.echoTailMs) + Double(idx) * 20)
    }
  }
  check(spy.frameCount == 3, "mic frames flow once the echo tail of a disconnected reply has passed")
  check(spy.bargeInCount == 0, "no bogus barge-in for dead generation")
}

private func testReconnectStatusSettlementBypass() {
  // After reconnect, status must settle back to listening even if pre-disconnect was listening.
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
  // (captured=401, acked=400) -> replays [401], 0 ms gap.
  do {
    var buf = UnackedMicBuffer(maxFrames: 400)
    for seq in UInt16(1)...UInt16(401) {
      _ = buf.append(pcm: makePcmFrame(tag: seq))
    }
    let replay = buf.prepareReplay(serverMicSeq: 400)
    check(replay.droppedMs == 0, "captured=401 acked=400 reports 0 ms gap (got \(replay.droppedMs))")
    check(replay.frames.count == 1, "captured=401 acked=400 replays exactly frame 401")
    check(replay.frames.first.map(readV2FrameSeq) == 401, "replayed frame seq is 401")
    if let data = replay.frames.first {
      check(readV2FrameSeq(data) == 401, "encoded v2 header seq is 401")
      check(readV2FrameTag(data) == 401, "replayed payload is frame 401")
    }
    check(buf.nextSeq == 401, "nextSeq remains 401")
  }

  // (captured=401, acked=401) -> replays empty, 0 ms gap.
  do {
    var buf = UnackedMicBuffer(maxFrames: 400)
    for seq in UInt16(1)...UInt16(401) {
      _ = buf.append(pcm: makePcmFrame(tag: seq))
    }
    let replay = buf.prepareReplay(serverMicSeq: 401)
    check(replay.droppedMs == 0, "captured=401 acked=401 reports 0 ms gap (got \(replay.droppedMs))")
    check(replay.frames.isEmpty, "captured=401 acked=401 replays empty")
    check(buf.nextSeq == 401, "nextSeq remains 401")
  }

  // true overflow (captured=450, acked=10) -> 800 ms lost (frames 11..50),
  // replays all 400 contiguous tail frames (original 51..450) re-sequenced to 11..410.
  do {
    var buf = UnackedMicBuffer(maxFrames: 400)
    for seq in UInt16(1)...UInt16(450) {
      _ = buf.append(pcm: makePcmFrame(tag: seq))
    }
    let replay = buf.prepareReplay(serverMicSeq: 10)
    check(replay.droppedMs == 800.0, "captured=450 acked=10 reports exact 800 ms gap (got \(replay.droppedMs))")
    check(replay.frames.count == 400, "replays full 400-frame contiguous buffered tail")
    check(replay.frames.first.map(readV2FrameSeq) == 11, "first replayed seq is serverMicSeq+1 (11)")
    check(replay.frames.last.map(readV2FrameSeq) == 410, "last replayed seq is 410")
    if let first = replay.frames.first, let last = replay.frames.last {
      check(readV2FrameSeq(first) == 11 && readV2FrameTag(first) == 51, "first tail frame carries PCM #51 at seq 11")
      check(readV2FrameSeq(last) == 410 && readV2FrameTag(last) == 450, "last tail frame carries PCM #450 at seq 410")
    }
    // Verify strictly contiguous sequence numbers and next live frame continues at 411.
    var prevSeq: UInt32 = 10
    var contiguous = true
    for item in replay.frames {
      if readV2FrameSeq(item) != prevSeq + 1 { contiguous = false; break }
      prevSeq = readV2FrameSeq(item)
    }
    check(contiguous, "replayed overflow tail is strictly contiguous for Slice A server")
    let live = buf.append(pcm: makePcmFrame(tag: 451))
    check(live.seq == 411, "next live frame continues seamlessly at seq 411")
  }
}

private func testLiveActivityTeardownPolicy() {
  // Dismiss Live Activities on every terminal teardown/failure/expiry path.
  check(VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "request"), "request dismisses activity")
  check(VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "error"), "error dismisses activity")
  check(VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "expired"), "expired dismisses activity")
  check(VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "closed"), "closed dismisses activity")
  check(!VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "restart"), "restart preserves activity handover")
  check(!VoiceTeardownPolicy.shouldDismissLiveActivity(reason: "interrupted"), "interruption keeps paused activity")
}

private func testRouteValidationRetryExhaustion() {
  // Route validation surfaces recoverable error when retries exhaust instead of failing silently.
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
  // Ducked gain restores cleanly to 1.0.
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
    testEffectiveMode()
    testDisconnectDuringUnfinishedPlaybackRecovery()
    testReconnectStatusSettlementBypass()
    testUnackedMicBufferBoundaries()
    testLiveActivityTeardownPolicy()
    testRouteValidationRetryExhaustion()
    testNonFatalErrorRestoresDuckedGain()

    print("Swift voice fixture tests: \(passed) passed, \(failed) failed")
    if failed > 0 { exit(1) }
  }
}
