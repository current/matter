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
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else {
        throw VoiceRuntimeError("the microphone reports no audio format")
      }
      let micCapture = MicCapture(inputRate: format.sampleRate, sink: sink)
      let sinkNode = AVAudioSinkNode { timestamp, frameCount, list in
        let ts = timestamp.pointee
        let hostTime = ts.mFlags.contains(.hostTimeValid) ? ts.mHostTime : mach_absolute_time()
        micCapture.receive(list, frames: Int(frameCount), hostTime: hostTime)
        return noErr
      }
      engine.attach(sinkNode)
      engine.connect(input, to: sinkNode, format: format)
      capture = micCapture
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

  func teardown() {
    mic?.stop()
    mic = nil
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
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
