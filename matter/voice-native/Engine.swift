import AVFoundation
import Foundation

/// Owns the live AVAudioEngine. It exists only while there is something to capture or play,
/// so an idle helper holds no audio device and runs no IO thread.
///
/// Playback is a source node on the same engine as the voice-processing input, so VPIO hears
/// the reply as its echo reference. The input node is touched only while the mic is wanted:
/// once accessed, AVAudioEngine runs input IO on every start, so turning the mic on or off
/// rebuilds the engine (the reply keeps its place in the PlaybackCore ring across the rebuild).
final class AudioHost {
  private let playback: PlaybackCore
  private let sink: CaptureSink
  private let writer: Writer
  private let onConfigurationChange: () -> Void
  private var engine: AVAudioEngine?
  private var observer: NSObjectProtocol?
  private(set) var mic: MicCapture?
  /// Test runs keep the whole playback path (timing, `audibleAt`) but send silence to the device.
  var silentOutput = false {
    didSet { engine?.mainMixerNode.outputVolume = silentOutput ? 0 : 1 }
  }

  init(playback: PlaybackCore, sink: CaptureSink, writer: Writer, onConfigurationChange: @escaping () -> Void) {
    self.playback = playback
    self.sink = sink
    self.writer = writer
    self.onConfigurationChange = onConfigurationChange
  }

  var isRunning: Bool { engine != nil }

  /// Keeps an engine running while a reply plays or the mic is on, and none otherwise.
  func update(playing: Bool) throws {
    if !playing && mic == nil {
      teardown()
      return
    }
    if engine == nil { _ = try build(withMic: false, micRequestedAt: nil) }
  }

  /// Opens the mic (voice processing on) and starts delivering frames; returns when the engine started.
  @discardableResult
  func startMic(requestedAt: Double) throws -> Double {
    stopMicWorker()
    teardown()
    return try build(withMic: true, micRequestedAt: requestedAt)
  }

  /// Stops delivering mic frames and drops the input (rebuilding output-only if a reply is playing).
  func stopMic(playing: Bool) {
    stopMicWorker()
    teardown()
    if playing {
      do { _ = try build(withMic: false, micRequestedAt: nil) } catch {
        writer.sendError("audio engine restart failed: \(error.localizedDescription)")
      }
    }
  }

  /// After a device or format change the engine has stopped; build it again with the same needs.
  /// Returns false when the mic was on and could not be reopened.
  func rebuild(playing: Bool) -> Bool {
    // The notification also fires for changes the engine rode through; only a stopped engine needs it.
    if let engine, engine.isRunning { return true }
    let hadMic = mic != nil
    stopMicWorker()
    teardown()
    guard playing || hadMic else { return true }
    do {
      _ = try build(withMic: hadMic, micRequestedAt: hadMic ? Clock.epochMs() : nil)
      return true
    } catch {
      writer.sendError("audio engine restart after a device change failed: \(error.localizedDescription)")
      return !hadMic
    }
  }

  func teardown() {
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    engine?.stop()
    engine = nil
  }

  private func stopMicWorker() {
    mic?.stop()
    mic = nil
  }

  private func build(withMic: Bool, micRequestedAt: Double?) throws -> Double {
    let engine = AVAudioEngine()
    var capture: MicCapture?
    if withMic {
      let input = engine.inputNode
      try? input.setVoiceProcessingEnabled(true)
      sink.processingActive.store(input.isVoiceProcessingEnabled, ordering: .relaxed)
      if input.isVoiceProcessingEnabled {
        // VPIO ducks every other app's audio by default; keep that to a minimum.
        input.voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
          enableAdvancedDucking: false, duckingLevel: .min)
      }
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0 else { throw HelperError("the input device reports no format") }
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
    if let capture, let micRequestedAt {
      mic = capture
      capture.start(requestedAt: micRequestedAt, engineStartedAt: startedAt)
    }
    return startedAt
  }
}

struct HelperError: Error, CustomStringConvertible {
  let description: String
  init(_ description: String) { self.description = description }
}
