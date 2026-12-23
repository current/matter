import AVFoundation
import Darwin
import Foundation
import Synchronization

/// Energy VAD over 20 ms frames with an adaptive noise floor.
struct Vad {
  static let frameMs = 20.0
  /// -45 dBFS.
  static let minimumThreshold: Float = 0.005_623
  static let onsetFrames = 3
  static let hangoverMs = 300.0

  private(set) var speaking = false
  private var floor: Float = 0.001
  private var voicedRun = 0
  private var runStartedAt = 0.0
  private var quietMs = 0.0
  private var lastVoicedAt = 0.0
  private var speechMs = 0.0

  /// Returns a transition: `true` with the onset frame's time, or `false` with the last voiced frame's time.
  mutating func process(rms: Float, at: Double) -> (speech: Bool, at: Double)? {
    let voiced = rms > max(floor * 3, Vad.minimumThreshold)
    if speaking {
      speechMs += Vad.frameMs
      // Speech itself must not lift the floor (it would end utterances early), but a noise that
      // starts and never stops would hold "speech" forever: past 8 s, let the floor follow it.
      if speechMs > 8_000 && rms > floor { floor += (rms - floor) * 0.005 }
      if voiced {
        quietMs = 0
        lastVoicedAt = at
        return nil
      }
      quietMs += Vad.frameMs
      if quietMs >= Vad.hangoverMs {
        speaking = false
        voicedRun = 0
        return (false, lastVoicedAt)
      }
      return nil
    }
    if voiced {
      if voicedRun == 0 { runStartedAt = at }
      voicedRun += 1
      if voicedRun >= Vad.onsetFrames {
        speaking = true
        quietMs = 0
        speechMs = 0
        lastVoicedAt = at
        return (true, runStartedAt)
      }
      return nil
    }
    voicedRun = 0
    // Falls fast to a quieter room, rises over about 2 s to a louder one.
    floor += (rms - floor) * (rms < floor ? 0.2 : 0.01)
    floor = max(floor, 0.000_01)
    return nil
  }
}

/// Where 16 kHz frames land, whatever their source: levels, the mic frame to main, VAD and barge-in.
/// One capture source feeds it at a time, from one thread.
final class CaptureSink: @unchecked Sendable {
  static let frameSamples = 320
  static let sampleRate = 16_000.0
  static let bargeInGain: Float = 0.15

  let writer: Writer
  let playback: PlaybackCore
  let processingActive = Atomic<Bool>(false)
  let allowOverlap = Atomic<Bool>(true)
  let inputLevel = AtomicFloat(0)
  private var vad = Vad()
  private var firstFrame = true
  private var ready: (requestedAt: Double, engineStartedAt: Double, source: String) = (0, 0, "mic")

  init(writer: Writer, playback: PlaybackCore) {
    self.writer = writer
    self.playback = playback
  }

  func begin(requestedAt: Double, engineStartedAt: Double, source: String) {
    vad = Vad()
    firstFrame = true
    ready = (requestedAt, engineStartedAt, source)
  }

  func handle(_ frame: UnsafePointer<Int16>, capturedAt: Double) {
    var energy: Float = 0
    for i in 0..<CaptureSink.frameSamples {
      let s = Float(frame[i]) / 32768
      energy += s * s
    }
    let rms = (energy / Float(CaptureSink.frameSamples)).squareRoot()
    inputLevel.raise(to: rms)
    if firstFrame {
      firstFrame = false
      writer.send([
        "type": "mic-ready", "requestedAt": ready.requestedAt, "engineStartedAt": ready.engineStartedAt,
        "firstFrameAt": capturedAt, "source": ready.source,
        "processingActive": ready.source == "inject" || processingActive.load(ordering: .relaxed),
      ])
    }
    writer.sendMic(frame, count: CaptureSink.frameSamples, capturedAt: capturedAt)
    guard let change = vad.process(rms: rms, at: capturedAt) else { return }
    if allowOverlap.load(ordering: .relaxed) && (ready.source == "inject" || processingActive.load(ordering: .relaxed))
      && change.speech && playback.playingTurn.load(ordering: .relaxed) >= 0 {
      // Duck in this frame; main decides between flush (interruption) and unduck (backchannel).
      playback.targetGain.store(CaptureSink.bargeInGain)
      writer.send(["type": "vad", "state": "speech", "at": change.at])
      writer.send(["type": "barge-in", "at": change.at, "playedMs": playback.playedMs])
      return
    }
    writer.send(["type": "vad", "state": change.speech ? "speech" : "silence", "at": change.at])
  }
}

/// Raises the calling thread to a Mach time-constraint (real-time) thread.
func makeCurrentThreadRealtime(periodMs: Double, computationMs: Double, constraintMs: Double) {
  var policy = thread_time_constraint_policy_data_t(
    period: UInt32(Clock.msToTicks(periodMs)), computation: UInt32(Clock.msToTicks(computationMs)),
    constraint: UInt32(Clock.msToTicks(constraintMs)), preemptible: 1)
  let count = mach_msg_type_number_t(
    MemoryLayout<thread_time_constraint_policy_data_t>.size / MemoryLayout<integer_t>.size)
  _ = withUnsafeMutablePointer(to: &policy) {
    $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
      thread_policy_set(
        pthread_mach_thread_np(pthread_self()), thread_policy_flavor_t(THREAD_TIME_CONSTRAINT_POLICY), $0, count)
    }
  }
}

/// A WAV split into 20 ms frames (the last one zero-padded).
struct InjectClip {
  let frames: [[Int16]]

  init(path: String) throws {
    let clip = try Wav.read(path: path, sampleRate: Int(CaptureSink.sampleRate))
    let size = CaptureSink.frameSamples
    frames = stride(from: 0, to: clip.samples.count, by: size).map { start in
      var frame = Array(clip.samples[start..<min(start + size, clip.samples.count)])
      if frame.count < size { frame += [Int16](repeating: 0, count: size - frame.count) }
      return frame
    }
  }
}

/// Streams an injected clip in real time: frame N at start + N × 20 ms on absolute deadlines
/// (no drift), from a time-constraint thread. Never touches the microphone.
final class LiveInjector: @unchecked Sendable {
  private let clip: InjectClip
  private let sink: CaptureSink
  private let stopRequested = Atomic<Bool>(false)
  private let exited = WakeSignal()
  private let onEnd: (LiveInjector) -> Void

  init(clip: InjectClip, sink: CaptureSink, onEnd: @escaping (LiveInjector) -> Void) {
    self.clip = clip
    self.sink = sink
    self.onEnd = onEnd
  }

  func start(requestedAt: Double) {
    let thread = Thread { [self] in run(requestedAt: requestedAt) }
    thread.name = "matter-voice.inject"
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  /// Returns once the thread has stopped sending frames.
  func stop() {
    stopRequested.store(true, ordering: .relaxed)
    _ = exited.wait(timeoutMs: 200)
  }

  private func run(requestedAt: Double) {
    makeCurrentThreadRealtime(periodMs: 20, computationMs: 2, constraintMs: 5)
    let startTicks = mach_absolute_time()
    let startMs = Clock.epochMs(hostTime: startTicks)
    let frameTicks = Clock.msToTicks(Vad.frameMs)
    sink.begin(requestedAt: requestedAt, engineStartedAt: startMs, source: "inject")
    var finished = true
    let trace = ProcessInfo.processInfo.environment["MATTER_VOICE_TRACE"] != nil
    var wakeLateMs: [Double] = []
    for (index, frame) in clip.frames.enumerated() {
      let deadline = startTicks + UInt64(index) * frameTicks
      mach_wait_until(deadline)
      if trace { wakeLateMs.append(Clock.ticksToMs(Int64(bitPattern: mach_absolute_time() &- deadline))) }
      if stopRequested.load(ordering: .relaxed) {
        finished = false
        break
      }
      frame.withUnsafeBufferPointer { sink.handle($0.baseAddress!, capturedAt: startMs + Double(index) * Vad.frameMs) }
    }
    if stopRequested.load(ordering: .relaxed) { finished = false }
    if trace && !wakeLateMs.isEmpty {
      let sorted = wakeLateMs.sorted()
      let pick = { (p: Double) in String(format: "%.3f", sorted[min(sorted.count - 1, Int(p * Double(sorted.count)))]) }
      FileHandle.standardError.write(
        "matter-voice: inject wake lateness P50 \(pick(0.5)) P95 \(pick(0.95)) P99 \(pick(0.99)) max \(pick(1)) ms\n"
          .data(using: .utf8)!)
    }
    sink.writer.reportTrace()
    exited.signal()
    if finished { onEnd(self) }
  }
}

/// The same stream on the offline renderer's virtual clock.
final class VirtualInjector {
  private let clip: InjectClip
  private let sink: CaptureSink
  private let startMs: Double
  private var next = 0

  init(clip: InjectClip, sink: CaptureSink, requestedAt: Double, startMs: Double) {
    self.clip = clip
    self.sink = sink
    self.startMs = startMs
    sink.begin(requestedAt: requestedAt, engineStartedAt: startMs, source: "inject")
  }

  /// Sends every frame due by `now`; returns true once the clip has ended.
  func pump(now: Double) -> Bool {
    while next < clip.frames.count && startMs + Double(next) * Vad.frameMs <= now {
      clip.frames[next].withUnsafeBufferPointer {
        sink.handle($0.baseAddress!, capturedAt: startMs + Double(next) * Vad.frameMs)
      }
      next += 1
    }
    return next >= clip.frames.count
  }
}

/// Mic path: the engine's sink node copies channel 0 off the real-time thread through a ring;
/// a worker resamples to 16 kHz Int16, cuts 20 ms frames and hands them to the sink.
final class MicCapture: @unchecked Sendable {
  private struct Chunk {
    var hostTime: UInt64
    /// Absolute index of the first sample, so audio the queue could not announce is skipped.
    var start: Int
    var frames: Int
  }

  let inputRate: Double
  private let sink: CaptureSink
  private let ring = SampleRing(capacity: 1 << 17)
  private let chunks = SPSCRing<Chunk>(capacity: 512, empty: Chunk(hostTime: 0, start: 0, frames: 0))
  private let wake = WakeSignal()
  private let exited = WakeSignal()
  private let stopRequested = Atomic<Bool>(false)
  private let overflowed = Atomic<Bool>(false)
  /// Whether the device has delivered any audio.
  let heard = Atomic<Bool>(false)

  init(inputRate: Double, sink: CaptureSink) {
    self.inputRate = inputRate
    self.sink = sink
  }

  /// Real-time thread: called from the AVAudioSinkNode block.
  func receive(_ list: UnsafePointer<AudioBufferList>, frames: Int, hostTime: UInt64) {
    let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: list))
    guard frames > 0, let first = buffers.first, let data = first.mData else { return }
    heard.store(true, ordering: .relaxed)
    let channels = Int(max(1, first.mNumberChannels))
    let source = data.assumingMemoryBound(to: Float.self)
    guard ring.free() >= frames else {
      overflowed.store(true, ordering: .relaxed)
      return
    }
    // The samples go in before the chunk that announces them: the worker may already be draining.
    let start = ring.writeIndex.load(ordering: .relaxed)
    for i in 0..<frames { ring.set(start + i, source[i * channels]) }
    ring.writeIndex.store(start + frames, ordering: .releasing)
    if !chunks.push(Chunk(hostTime: hostTime, start: start, frames: frames)) {
      overflowed.store(true, ordering: .relaxed)
    }
    wake.signal()
  }

  func start(requestedAt: Double, engineStartedAt: Double) {
    sink.begin(requestedAt: requestedAt, engineStartedAt: engineStartedAt, source: "mic")
    let thread = Thread { [self] in run() }
    thread.name = "matter-voice.mic"
    thread.qualityOfService = .userInteractive
    thread.start()
  }

  func stop() {
    stopRequested.store(true, ordering: .relaxed)
    wake.signal()
    _ = exited.wait(timeoutMs: 200)
  }

  private func run() {
    defer { exited.signal() }
    guard
      let inputFormat = AVAudioFormat(
        commonFormat: .pcmFormatFloat32, sampleRate: inputRate, channels: 1, interleaved: false),
      let outputFormat = AVAudioFormat(
        commonFormat: .pcmFormatInt16, sampleRate: CaptureSink.sampleRate, channels: 1, interleaved: false),
      let converter = AVAudioConverter(from: inputFormat, to: outputFormat)
    else {
      sink.writer.sendError("cannot convert \(inputRate) Hz mic audio to 16 kHz")
      return
    }
    converter.primeMethod = .none
    let frameSize = CaptureSink.frameSamples
    var frame = [Int16](repeating: 0, count: frameSize)
    var filled = 0
    var frameStartMs = 0.0
    while true {
      wake.wait()
      if stopRequested.load(ordering: .relaxed) { return }
      if overflowed.exchange(false, ordering: .relaxed) {
        sink.writer.log("mic capture fell behind; dropped audio")
      }
      while let chunk = chunks.pop() {
        guard let input = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: AVAudioFrameCount(chunk.frames))
        else { continue }
        let dst = input.floatChannelData![0]
        for i in 0..<chunk.frames { dst[i] = ring.at(chunk.start + i) }
        ring.readIndex.store(chunk.start + chunk.frames, ordering: .releasing)
        input.frameLength = AVAudioFrameCount(chunk.frames)

        let capacity = AVAudioFrameCount(Double(chunk.frames) * CaptureSink.sampleRate / inputRate) + 64
        guard let output = AVAudioPCMBuffer(pcmFormat: outputFormat, frameCapacity: capacity) else { continue }
        var supplied = false
        var error: NSError?
        converter.convert(to: output, error: &error) { _, status in
          if supplied {
            status.pointee = .noDataNow
            return nil
          }
          supplied = true
          status.pointee = .haveData
          return input
        }
        if let error {
          sink.writer.log("mic conversion failed: \(error.localizedDescription)")
          continue
        }
        let chunkMs = Clock.epochMs(hostTime: chunk.hostTime)
        let samples = output.int16ChannelData![0]
        for i in 0..<Int(output.frameLength) {
          if filled == 0 { frameStartMs = chunkMs + Double(i) * 1000 / CaptureSink.sampleRate }
          frame[filled] = samples[i]
          filled += 1
          if filled == frameSize {
            frame.withUnsafeBufferPointer { sink.handle($0.baseAddress!, capturedAt: frameStartMs) }
            filled = 0
          }
        }
      }
    }
  }
}
