import AVFoundation
import Foundation

/// The phone's side of Voice Mode's audio: one AVAudioEngine for the whole session, with voice
/// processing on the mic input (echo cancellation, using the reply on the same engine as its
/// reference) and the reply's source node. Built on start, torn down on stop, and rebuilt when
/// the route or format changes (AirPods in or out, a call ends).
final class VoiceAudioHost {
  let epoch: Int
  private let playback: PlaybackCore
  private let sink: CaptureSink
  private let onConfigurationChange: (Int) -> Void
  private var engine: AVAudioEngine?
  private var observer: NSObjectProtocol?
  private(set) var mic: MicCapture?
  private var sinkNode: AVAudioSinkNode?
  private var tapped = false
  /// Set once a sink node heard nothing: from then on this session reads the mic through a tap.
  private(set) var usingTap = false
  private var withMic = false
  /// Whether hardware voice processing is actually enabled on the active input node.
  private(set) var voiceProcessing = false

  init(
    epoch: Int,
    playback: PlaybackCore,
    sink: CaptureSink,
    onConfigurationChange: @escaping (Int) -> Void
  ) {
    self.epoch = epoch
    self.playback = playback
    self.sink = sink
    self.onConfigurationChange = onConfigurationChange
  }

  var isRunning: Bool { engine?.isRunning == true }

  /// True only when the running engine's input node actually has hardware voice processing active.
  var isVoiceProcessingActive: Bool {
    guard withMic, let engine else { return false }
    return voiceProcessing && engine.inputNode.isVoiceProcessingEnabled
  }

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
          voiceProcessing = input.isVoiceProcessingEnabled
          // Voice processing ducks other audio by default; keep that to a minimum.
          input.voiceProcessingOtherAudioDuckingConfiguration =
            AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
              enableAdvancedDucking: false, duckingLevel: .min)
        } catch {
          voiceProcessing = false
          sink.output?.captureError("voice processing unavailable: \(error.localizedDescription)", epoch: epoch)
        }
      }
      capture = try attachMic(engine)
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
    if withMic {
      voiceProcessing = wantsVoiceProcessing && engine.inputNode.isVoiceProcessingEnabled
    }
    let startedAt = Clock.epochMs()
    self.engine = engine
    let capturedEpoch = epoch
    observer = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
    ) { [weak self] _ in
      self?.onConfigurationChange(capturedEpoch)
    }
    if let capture {
      mic = capture
      capture.start(requestedAt: requestedAt, engineStartedAt: startedAt)
    }
    return startedAt
  }

  /// After a configuration change stopped it: the same engine again, the mic on the input's new
  /// format. A new engine would enable voice processing again, and that change stops it in turn:
  /// on the Duo that rebuilt the engine every 0.7 s and no frame ever reached the server.
  @discardableResult
  func restart(requestedAt: Double, wantsVoiceProcessing: Bool = true) throws -> Double {
    guard let engine else { throw VoiceRuntimeError("the audio engine is gone") }
    engine.stop()
    detachMic(engine)
    if withMic && wantsVoiceProcessing && !engine.inputNode.isVoiceProcessingEnabled {
      try? engine.inputNode.setVoiceProcessingEnabled(true)
    }
    let capture = withMic ? try attachMic(engine) : nil
    engine.prepare()
    try engine.start()
    if withMic {
      voiceProcessing = engine.inputNode.isVoiceProcessingEnabled
    }
    let startedAt = Clock.epochMs()
    if let capture {
      mic = capture
      capture.start(requestedAt: requestedAt, engineStartedAt: startedAt)
    }
    return startedAt
  }

  /// When the sink node delivered nothing: the same engine again, reading the mic through a tap.
  @discardableResult
  func fallBackToTap(requestedAt: Double) throws -> Double {
    usingTap = true
    return try restart(requestedAt: requestedAt, wantsVoiceProcessing: voiceProcessing)
  }

  private func attachMic(_ engine: AVAudioEngine) throws -> MicCapture {
    usingTap ? try tapMic(engine) : try sinkMic(engine)
  }

  private func detachMic(_ engine: AVAudioEngine) {
    mic?.stop()
    mic = nil
    if tapped { engine.inputNode.removeTap(onBus: 0) }
    tapped = false
    if let sinkNode {
      engine.disconnectNodeInput(sinkNode)
      engine.detach(sinkNode)
    }
    sinkNode = nil
  }

  /// A sink node gets each I/O buffer (about 10 ms) as it arrives; a tap hands them over in
  /// 100 ms chunks, which every word and end of turn waited on.
  private func sinkMic(_ engine: AVAudioEngine) throws -> MicCapture {
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      throw VoiceRuntimeError("the microphone reports no audio format")
    }
    let micCapture = MicCapture(inputRate: format.sampleRate, sink: sink)
    let firstChunk = FirstChunk()
    let node = AVAudioSinkNode { timestamp, frameCount, list in
      if firstChunk.pending {
        firstChunk.pending = false
        NSLog("matter-voice: sink buffers of %d frames (%.0f ms)", frameCount, Double(frameCount) * 1000 / format.sampleRate)
      }
      let ts = timestamp.pointee
      micCapture.receive(
        list, frames: Int(frameCount),
        hostTime: ts.mFlags.contains(.hostTimeValid) ? ts.mHostTime : mach_absolute_time())
      return noErr
    }
    engine.attach(node)
    engine.connect(input, to: node, format: format)
    sinkNode = node
    NSLog(
      "matter-voice: mic %.0f Hz, %d ch, voice processing %@, sink node", format.sampleRate, format.channelCount,
      voiceProcessing ? "on" : "off")
    return micCapture
  }

  /// The fallback, as dictation reads the mic.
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
      "matter-voice: mic %.0f Hz, %d ch, voice processing %@, tap", format.sampleRate, format.channelCount,
      voiceProcessing ? "on" : "off")
    return micCapture
  }

  func teardown() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    engine?.stop()
    if let engine { detachMic(engine) }
    mic?.stop()
    mic = nil
    engine = nil
    voiceProcessing = false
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

/// Logs the first buffer's size once; only the audio thread touches it.
private final class FirstChunk: @unchecked Sendable {
  var pending = true
}
