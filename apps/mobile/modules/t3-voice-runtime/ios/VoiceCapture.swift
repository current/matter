import AVFoundation
import Darwin
import Foundation
import Synchronization

// Capture, ported from the desktop helper (matter/voice-native/Capture.swift): the same VAD,
// frame size and barge-in ducking, so both runtimes hand the server the same signal.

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

/// What the capture side reports. Mic frames come from the capture worker's thread; keep them cheap.
protocol VoiceCaptureOutput: AnyObject, Sendable {
  func captureFrame(_ samples: UnsafePointer<Int16>, count: Int, capturedAt: Double, epoch: Int)
  func captureReady(requestedAt: Double, engineStartedAt: Double, firstFrameAt: Double, source: String, epoch: Int)
  /// The local VAD on the echo-cancelled signal; `at` is the onset, or the last voiced frame.
  func captureVad(speech: Bool, at: Double, epoch: Int)
  /// Speech began while a reply played; playback is already ducked.
  func captureBargeIn(at: Double, playedMs: Double, generationId: UInt32, candidateId: String, epoch: Int)
  func captureError(_ message: String, epoch: Int)
}

/// Where 16 kHz frames land, whatever their source: levels, the frame to the socket, VAD and
/// barge-in. One capture source feeds it at a time, from one thread.
final class CaptureSink: @unchecked Sendable {
  static let frameSamples = 320
  static let sampleRate = 16_000.0
  static let bargeInGain: Float = 0.15
  /// Echo tail gated after playback ends when running in take-turns mode.
  static let echoTailMs: Int64 = 600

  let epoch: Int
  weak var output: VoiceCaptureOutput?
  let playback: PlaybackCore
  let inputLevel = AtomicFloat(0)
  /// Muted: capture halts transmission completely (zero mic frames emitted) with no VAD.
  let muted = Atomic<Bool>(false)
  /// Take-turns mode: capture is gated during playback + echo tail and barge-in is disabled.
  let takeTurns = Atomic<Bool>(false)
  let bargeInEnabled = Atomic<Bool>(true)
  private var vad = Vad()
  private var firstFrame = true
  private var ready: (requestedAt: Double, engineStartedAt: Double, source: String) = (0, 0, "mic")
  private var checkedFrames = 0
  private var checkedPeak: Float = 0
  private var bargeSeq = 0

  init(playback: PlaybackCore, epoch: Int = 0) {
    self.playback = playback
    self.epoch = epoch
  }

  func begin(requestedAt: Double, engineStartedAt: Double, source: String) {
    vad = Vad()
    firstFrame = true
    checkedFrames = 0
    checkedPeak = 0
    ready = (requestedAt, engineStartedAt, source)
  }

  func handle(_ frame: UnsafePointer<Int16>, capturedAt: Double) {
    if firstFrame {
      firstFrame = false
      output?.captureReady(
        requestedAt: ready.requestedAt, engineStartedAt: ready.engineStartedAt, firstFrameAt: capturedAt,
        source: ready.source, epoch: epoch)
    }
    if muted.load(ordering: .relaxed) {
      if vad.speaking { vad = Vad() }
      inputLevel.store(0)
      return
    }
    let isTakeTurns = takeTurns.load(ordering: .relaxed)
    if isTakeTurns {
      let playing = playback.playingTurn.load(ordering: .relaxed) >= 0
      let endedAt = playback.lastPlaybackEndedAtMs.load(ordering: .relaxed)
      let inEchoTail = endedAt > 0 && (Int64(capturedAt) - endedAt) < CaptureSink.echoTailMs
      if playing || inEchoTail {
        if vad.speaking { vad = Vad() }
        inputLevel.store(0)
        return
      }
    }
    var energy: Float = 0
    for i in 0..<CaptureSink.frameSamples {
      let s = Float(frame[i]) / 32768
      energy += s * s
    }
    let rms = (energy / Float(CaptureSink.frameSamples)).squareRoot()
    inputLevel.raise(to: rms)
    if checkedFrames < 150 {
      checkedFrames += 1
      checkedPeak = max(checkedPeak, rms)
      if checkedFrames == 150 { NSLog("matter-voice: first 3 s of mic, peak level %.4f", checkedPeak) }
    }
    output?.captureFrame(frame, count: CaptureSink.frameSamples, capturedAt: capturedAt, epoch: epoch)
    guard let change = vad.process(rms: rms, at: capturedAt) else { return }
    let playing = playback.playingTurn.load(ordering: .relaxed)
    if change.speech && playing >= 0 && !isTakeTurns && bargeInEnabled.load(ordering: .relaxed) {
      // Duck in this frame; the server decides between interruption and backchannel.
      playback.targetGain.store(CaptureSink.bargeInGain)
      bargeSeq += 1
      let candidateId = "\(epoch)-\(playing)-\(bargeSeq)"
      output?.captureVad(speech: true, at: change.at, epoch: epoch)
      output?.captureBargeIn(
        at: change.at, playedMs: playback.playedMs, generationId: UInt32(playing),
        candidateId: candidateId, epoch: epoch)
      return
    }
    output?.captureVad(speech: change.speech, at: change.at, epoch: epoch)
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

/// Streams a 16 kHz WAV in real time in place of the mic (development and the simulator only):
/// frame N at start + N × 20 ms on absolute deadlines, from a time-constraint thread.
final class LiveInjector: @unchecked Sendable {
  private let clip: InjectClip
  private let sink: CaptureSink
  private let stopRequested = Atomic<Bool>(false)
  private let exited = WakeSignal()
  private let onEnd: @Sendable () -> Void

  init(clip: InjectClip, sink: CaptureSink, onEnd: @escaping @Sendable () -> Void) {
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
    var index = 0
    // After the clip, silence keeps flowing so the session behaves as an open mic would.
    let silence = [Int16](repeating: 0, count: CaptureSink.frameSamples)
    var ended = false
    while !stopRequested.load(ordering: .relaxed) {
      mach_wait_until(startTicks + UInt64(index) * frameTicks)
      if stopRequested.load(ordering: .relaxed) { break }
      let frame = index < clip.frames.count ? clip.frames[index] : silence
      if index == clip.frames.count && !ended {
        ended = true
        onEnd()
      }
      frame.withUnsafeBufferPointer { sink.handle($0.baseAddress!, capturedAt: startMs + Double(index) * Vad.frameMs) }
      index += 1
    }
    exited.signal()
  }
}

/// Mic path: the input tap copies channel 0 through a ring;
/// a worker resamples to 16 kHz Int16, cuts 20 ms frames and hands them to the sink.
final class MicCapture: @unchecked Sendable {
  private struct Chunk {
    var hostTime: UInt64
    var frames: Int
  }

  let inputRate: Double
  private let sink: CaptureSink
  private let ring = SampleRing(capacity: 1 << 17)
  private let chunks = SPSCRing<Chunk>(capacity: 512, empty: Chunk(hostTime: 0, frames: 0))
  private let wake = WakeSignal()
  private let exited = WakeSignal()
  private let stopRequested = Atomic<Bool>(false)
  private let overflowed = Atomic<Bool>(false)
  /// Whether any buffer has arrived, for the sink node's fallback to a tap.
  let heard = Atomic<Bool>(false)
  /// Count of input buffers delivered on the audio thread, for post-route fresh-frame verification.
  let frameCount = Atomic<Int>(0)

  init(inputRate: Double, sink: CaptureSink) {
    self.inputRate = inputRate
    self.sink = sink
  }

  /// Called on the audio thread with each input buffer.
  func receive(_ list: UnsafePointer<AudioBufferList>, frames: Int, hostTime: UInt64) {
    let buffers = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: list))
    guard frames > 0, let first = buffers.first, let data = first.mData else { return }
    heard.store(true, ordering: .relaxed)
    let count = frameCount.load(ordering: .relaxed)
    frameCount.store(count &+ 1, ordering: .relaxed)
    let channels = Int(max(1, first.mNumberChannels))
    let source = data.assumingMemoryBound(to: Float.self)
    if ring.free() < frames || !chunks.push(Chunk(hostTime: hostTime, frames: frames)) {
      overflowed.store(true, ordering: .relaxed)
      return
    }
    if channels == 1 {
      _ = ring.write(source, count: frames)
    } else {
      // Interleaved: take channel 0.
      let w = ring.writeIndex.load(ordering: .relaxed)
      for i in 0..<frames { ring.set(w + i, source[i * channels]) }
      ring.writeIndex.store(w + frames, ordering: .releasing)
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
      sink.output?.captureError("cannot convert \(inputRate) Hz mic audio to 16 kHz", epoch: sink.epoch)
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
        sink.output?.captureError("mic capture fell behind; dropped audio", epoch: sink.epoch)
      }
      while let chunk = chunks.pop() {
        guard let input = AVAudioPCMBuffer(pcmFormat: inputFormat, frameCapacity: AVAudioFrameCount(chunk.frames))
        else { continue }
        let r = ring.readIndex.load(ordering: .relaxed)
        let dst = input.floatChannelData![0]
        for i in 0..<chunk.frames { dst[i] = ring.at(r + i) }
        ring.readIndex.store(r + chunk.frames, ordering: .releasing)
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
          sink.output?.captureError("mic conversion failed: \(error.localizedDescription)", epoch: sink.epoch)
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

enum Wav {
  struct Clip {
    let sampleRate: Int
    let samples: [Int16]
  }

  enum Failure: Error, CustomStringConvertible {
    case unreadable(String), notWav, unsupported(String)
    var description: String {
      switch self {
      case .unreadable(let path): return "cannot read \(path)"
      case .notWav: return "not a RIFF/WAVE file"
      case .unsupported(let what): return "unsupported WAV: \(what)"
      }
    }
  }

  /// Walks the RIFF chunks; accepts PCM mono 16-bit at `sampleRate`.
  static func read(path: String, sampleRate: Int) throws -> Clip {
    guard let data = FileManager.default.contents(atPath: path) else { throw Failure.unreadable(path) }
    return try data.withUnsafeBytes { raw -> Clip in
      func u32(_ at: Int) -> Int { Int(UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: at, as: UInt32.self))) }
      func u16(_ at: Int) -> Int { Int(UInt16(littleEndian: raw.loadUnaligned(fromByteOffset: at, as: UInt16.self))) }
      func tag(_ at: Int) -> String { String(decoding: raw[at..<(at + 4)], as: UTF8.self) }
      guard raw.count >= 12, tag(0) == "RIFF", tag(8) == "WAVE" else { throw Failure.notWav }
      var offset = 12
      var format: (code: Int, channels: Int, rate: Int, bits: Int)?
      while offset + 8 <= raw.count {
        let id = tag(offset)
        let size = u32(offset + 4)
        let body = offset + 8
        if id == "fmt " && size >= 16 && body + 16 <= raw.count {
          format = (u16(body), u16(body + 2), u32(body + 4), u16(body + 14))
        } else if id == "data" {
          guard let format else { throw Failure.unsupported("data before fmt") }
          guard format.code == 1 || format.code == 0xFFFE, format.channels == 1, format.bits == 16,
            format.rate == sampleRate
          else {
            throw Failure.unsupported(
              "\(format.rate) Hz, \(format.channels) ch, \(format.bits)-bit (want \(sampleRate) Hz mono 16-bit)")
          }
          let bytes = min(size, raw.count - body)
          var samples = [Int16](repeating: 0, count: bytes / 2)
          for i in 0..<samples.count {
            samples[i] = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: body + i * 2, as: Int16.self))
          }
          return Clip(sampleRate: sampleRate, samples: samples)
        }
        offset = body + size + (size & 1)
      }
      throw Failure.unsupported("no data chunk")
    }
  }
}
