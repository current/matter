import AVFoundation
import Foundation

/// The phone's side of Voice Mode's audio: one AVAudioEngine for the whole session, with voice
/// processing on the mic input (echo cancellation, using the reply on the same engine as its
/// reference) and the reply's source node. Built on start, torn down on stop, and rebuilt when
/// the route or format changes (AirPods in or out, a call ends).
final class VoiceAudioHost {
  private let playback: PlaybackCore
  private let sink: CaptureSink
  private let onConfigurationChange: () -> Void
  private var engine: AVAudioEngine?
  private var observer: NSObjectProtocol?
  private(set) var mic: MicCapture?
  private var tapped = false
  private var withMic = false
  /// Whether voice processing came up; the simulator and some routes refuse it.
  private(set) var voiceProcessing = false

  init(playback: PlaybackCore, sink: CaptureSink, onConfigurationChange: @escaping () -> Void) {
    self.playback = playback
    self.sink = sink
    self.onConfigurationChange = onConfigurationChange
  }

  var isRunning: Bool { engine?.isRunning == true }

  /// Starts the engine; with `withMic`, also the mic, delivering frames from the returned time.
  @discardableResult
  func start(withMic: Bool, requestedAt: Double, silentOutput: Bool, voiceProcessing wantsVoiceProcessing: Bool = true)
    throws -> Double
  {
    teardown()
    let engine = AVAudioEngine()
    var capture: MicCapture?
    voiceProcessing = false
    self.withMic = withMic
    if withMic {
      let input = engine.inputNode
      if wantsVoiceProcessing {
        do {
          try input.setVoiceProcessingEnabled(true)
          voiceProcessing = true
          // Voice processing ducks other audio by default; keep that to a minimum.
          input.voiceProcessingOtherAudioDuckingConfiguration =
            AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
              enableAdvancedDucking: false, duckingLevel: .min)
        } catch {
          sink.output?.captureError("voice processing unavailable: \(error.localizedDescription)")
        }
      }
      capture = try tapMic(engine)
    }
    let playback = self.playback
    let sourceFormat = AVAudioFormat(standardFormatWithSampleRate: PlaybackCore.sampleRate, channels: 1)!
    let source = AVAudioSourceNode(format: sourceFormat) { _, timestamp, frameCount, list in
      let buffers = UnsafeMutableAudioBufferListPointer(list)
      guard let data = buffers[0].mData else { return noErr }
      let ts = timestamp.pointee
      playback.render(
        data.assumingMemoryBound(to: Float.self), frames: Int(frameCount),
        hostTime: ts.mFlags.contains(.hostTimeValid) ? ts.mHostTime : nil)
      return noErr
    }
    engine.attach(source)
    engine.connect(source, to: engine.mainMixerNode, format: sourceFormat)
    engine.mainMixerNode.outputVolume = silentOutput ? 0 : 1
    engine.prepare()
    try engine.start()
    let startedAt = Clock.epochMs()
    self.engine = engine
    observer = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
    ) { [weak self] _ in
      self?.onConfigurationChange()
    }
    if let capture {
      mic = capture
      capture.start(requestedAt: requestedAt, engineStartedAt: startedAt)
    }
    return startedAt
  }

  /// After a configuration change stopped it: the same engine again, the tap on the input's new
  /// format. A new engine would enable voice processing again, and that change stops it in turn:
  /// on the Duo that rebuilt the engine every 0.7 s and no frame ever reached the server.
  @discardableResult
  func restart(requestedAt: Double) throws -> Double {
    guard let engine else { throw VoiceRuntimeError("the audio engine is gone") }
    mic?.stop()
    mic = nil
    if tapped { engine.inputNode.removeTap(onBus: 0) }
    tapped = false
    let capture = withMic ? try tapMic(engine) : nil
    engine.prepare()
    try engine.start()
    let startedAt = Clock.epochMs()
    if let capture {
      mic = capture
      capture.start(requestedAt: requestedAt, engineStartedAt: startedAt)
    }
    return startedAt
  }

  /// A tap, as dictation reads the mic: on the Duo a sink node on the voice-processed input
  /// started without error and never heard a word.
  private func tapMic(_ engine: AVAudioEngine) throws -> MicCapture {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      throw VoiceRuntimeError("the microphone reports no audio format")
    }
    let micCapture = MicCapture(inputRate: format.sampleRate, sink: sink)
    let firstChunk = FirstChunk()
    input.installTap(onBus: 0, bufferSize: 480, format: format) { buffer, when in
      if firstChunk.pending {
        firstChunk.pending = false
        NSLog("matter-voice: tap chunks of %d frames (%.0f ms)", buffer.frameLength, Double(buffer.frameLength) * 1000 / format.sampleRate)
      }
      micCapture.receive(
        buffer.audioBufferList, frames: Int(buffer.frameLength),
        hostTime: when.isHostTimeValid ? when.hostTime : mach_absolute_time())
    }
    tapped = true
    NSLog(
      "matter-voice: mic %.0f Hz, %d ch, voice processing %@", format.sampleRate, format.channelCount,
      voiceProcessing ? "on" : "off")
    return micCapture
  }

  func teardown() {
    mic?.stop()
    mic = nil
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    if tapped { engine?.inputNode.removeTap(onBus: 0) }
    tapped = false
    engine?.stop()
    engine = nil
  }

  /// Output latency of the current route (speaker, AirPods), for the reply's audible time.
  static var outputLatencyMs: Double {
    let session = AVAudioSession.sharedInstance()
    return (session.outputLatency + session.ioBufferDuration) * 1000
  }
}

struct VoiceRuntimeError: Error, CustomStringConvertible, LocalizedError {
  let description: String
  init(_ description: String) { self.description = description }
  var errorDescription: String? { description }
}

/// Logs the tap's chunk size once; only the tap's own thread touches it.
private final class FirstChunk: @unchecked Sendable {
  var pending = true
}
