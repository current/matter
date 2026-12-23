import AVFoundation
import CoreAudio
import Foundation

/// Owns the live AVAudioEngine and keeps it matching what is needed: a mic, a reply, or neither.
/// An idle helper holds no audio device and runs no IO thread. Everything runs on `queue`.
///
/// One rule covers starts, device changes and failures: `settle` compares the running engine with
/// what is needed on the current default devices, and builds a new one when they differ.
///
/// Playback is a source node on the same engine as the voice-processing input, so VPIO hears
/// the reply as its echo reference. The input node is touched only while the mic is wanted:
/// once accessed, AVAudioEngine runs input IO on every start, so turning the mic on or off
/// rebuilds the engine (the reply keeps its place in the PlaybackCore ring across the rebuild).
final class AudioHost {
  private struct Route: Equatable {
    var input: AudioDeviceID?
    var output: AudioDeviceID
  }

  /// Waits before each build on one route. A device that is just arriving (AirPods) reports no
  /// format for a moment. The last build goes without voice processing, which some devices refuse.
  private static let retryDelaysMs = [0, 150, 400, 900, 1_500]
  /// An engine that ran this long was fine; one that stops sooner uses up a retry.
  private static let steadyMs = 5_000.0
  /// AirPods take over a second to switch to their microphone.
  private static let silentMicMs = 2_500
  /// A torn-down engine costs a restart on the next turn; keep it briefly so back-to-back
  /// replies and the device's output latency tail are not cut.
  private static let lingerMs = 1_000
  /// A flushed reply fades out within one IO cycle, so a session's end needs no second engine.
  private static let fadeOutMs = 50

  private let playback: PlaybackCore
  private let sink: CaptureSink
  private let queue: DispatchQueue
  private let onStarted: () -> Void
  private let onFailed: (String) -> Void
  private var engine: AVAudioEngine?
  private var mic: MicCapture?
  private var observer: NSObjectProtocol?
  private var route: Route?
  private var startedAt = 0.0
  private var attempt = 0
  /// Bumped with every scheduled step, so only the newest one runs.
  private var generation = 0
  private var micRequestedAt: Double?
  private var playing = false
  /// Test runs keep the whole playback path (timing, `audibleAt`) but send silence to the device.
  var silentOutput = false {
    didSet { engine?.mainMixerNode.outputVolume = silentOutput ? 0 : 1 }
  }

  init(
    playback: PlaybackCore, sink: CaptureSink, queue: DispatchQueue, onStarted: @escaping () -> Void,
    onFailed: @escaping (String) -> Void
  ) {
    self.playback = playback
    self.sink = sink
    self.queue = queue
    self.onStarted = onStarted
    self.onFailed = onFailed
    // An engine stays on the devices it started with, so follow the defaults ourselves.
    SystemInfo.onDefaultDeviceChange(queue: queue) { [weak self] in self?.devicesChanged() }
  }

  /// `micRequestedAt` identifies one capture: a new value opens the mic again, nil closes it.
  func need(micRequestedAt: Double?, playing: Bool) {
    let closesMic = mic != nil && micRequestedAt == nil
    if micRequestedAt != self.micRequestedAt {
      mic?.stop()
      mic = nil
      route = nil
      attempt = 0
    }
    self.micRequestedAt = micRequestedAt
    self.playing = playing
    if closesMic {
      schedule(afterMs: playing ? AudioHost.fadeOutMs : 0)
    } else {
      schedule(afterMs: micRequestedAt != nil || playing || route == nil ? 0 : AudioHost.lingerMs)
    }
  }

  func teardown() {
    generation += 1
    if let observer { NotificationCenter.default.removeObserver(observer) }
    observer = nil
    mic?.stop()
    mic = nil
    engine?.stop()
    engine = nil
    route = nil
  }

  private func devicesChanged() {
    // The input and the output change one after the other; take both at once.
    if engine != nil { schedule(afterMs: 100) }
  }

  private func schedule(afterMs: Int) {
    generation += 1
    if afterMs == 0 { return settle() }
    let scheduled = generation
    queue.asyncAfter(deadline: .now() + .milliseconds(afterMs)) { [weak self] in
      guard let self, scheduled == generation else { return }
      settle()
    }
  }

  private func settle() {
    guard micRequestedAt != nil || playing else { return teardown() }
    let wanted = Route(
      input: micRequestedAt == nil ? nil : SystemInfo.defaultDevice(input: true),
      output: SystemInfo.defaultDevice(input: false))
    if let engine {
      if engine.isRunning && route == wanted { return }
      let stoppedEarly = route == wanted && Clock.epochMs() - startedAt < AudioHost.steadyMs
      teardown()
      if stoppedEarly {
        sink.writer.log("the audio engine stopped by itself")
        return retry()
      }
      attempt = 0
    }
    build(wanted)
  }

  private func build(_ wanted: Route) {
    let voiceProcessing = attempt < AudioHost.retryDelaysMs.count - 1
    do {
      if wanted.input == 0 || wanted.output == 0 { throw HelperError("no \(wanted.input == 0 ? "input" : "output") device") }
      try start(mic: wanted.input != nil, voiceProcessing: voiceProcessing)
      route = wanted
      onStarted()
      if let mic { watchForSilence(mic) }
    } catch {
      sink.writer.log("audio start \(attempt + 1) failed: \(error)")
      teardown()
      retry()
    }
  }

  private func retry() {
    attempt += 1
    guard attempt < AudioHost.retryDelaysMs.count else {
      attempt = 0
      let hadMic = micRequestedAt != nil
      micRequestedAt = nil
      playing = false
      onFailed(
        !hadMic
          ? "Matter can't play sound. Check the output in Sound settings."
          : SystemInfo.defaultDevice(input: true) == 0
            ? "No microphone is connected."
            : "The microphone isn't responding. Check the input in Sound settings.")
      return
    }
    schedule(afterMs: AudioHost.retryDelaysMs[attempt])
  }

  /// Voice processing can start and still deliver nothing; then the plain microphone is next.
  private func watchForSilence(_ watched: MicCapture) {
    queue.asyncAfter(deadline: .now() + .milliseconds(AudioHost.silentMicMs)) { [weak self] in
      guard let self, mic === watched, !watched.heard.load(ordering: .relaxed) else { return }
      sink.writer.log("the microphone delivered nothing (attempt \(attempt + 1))")
      teardown()
      attempt = max(attempt, AudioHost.retryDelaysMs.count - 2)
      retry()
    }
  }

  private func start(mic withMic: Bool, voiceProcessing: Bool) throws {
    let engine = AVAudioEngine()
    var capture: MicCapture?
    if withMic {
      let input = engine.inputNode
      if voiceProcessing { try input.setVoiceProcessingEnabled(true) }
      sink.processingActive.store(input.isVoiceProcessingEnabled, ordering: .relaxed)
      if input.isVoiceProcessingEnabled {
        // VPIO ducks every other app's audio by default; keep that to a minimum.
        input.voiceProcessingOtherAudioDuckingConfiguration = AVAudioVoiceProcessingOtherAudioDuckingConfiguration(
          enableAdvancedDucking: false, duckingLevel: .min)
      }
      let format = input.outputFormat(forBus: 0)
      guard format.sampleRate > 0, format.channelCount > 0 else {
        throw HelperError("the input device reports no format")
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
    startedAt = Clock.epochMs()
    self.engine = engine
    observer = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
    ) { [weak self] _ in
      self?.queue.async { self?.devicesChanged() }
    }
    if let capture, let micRequestedAt {
      mic = capture
      capture.start(requestedAt: micRequestedAt, engineStartedAt: startedAt)
    }
  }
}

struct HelperError: Error, CustomStringConvertible {
  let description: String
  init(_ description: String) { self.description = description }
}
