import AVFoundation
import Foundation

/// Test-only playback renderer: AVAudioEngine in offline manual rendering mode, so nothing
/// reaches the speakers. A script of protocol commands (plus generated reply tones) plays on a
/// virtual clock through the same Controller and PlaybackCore as the live helper; events go to
/// stdout as usual and the rendered audio to a 48 kHz mono WAV.
///
/// Script: { "t0": epochMs?, "durationMs": n, "quantum": frames?, "events": [
///   { "atMs": n, "cmd": { …VoiceHelperCommand… } },
///   { "atMs": n, "audio": { "turnId": n, "ms": n, "freq": hz?, "amp": 0–1? } } ] }
final class OfflineRenderer {
  static let outputRate = 48_000.0

  private let writer: Writer
  private let playback: PlaybackCore
  private let sink: CaptureSink

  init(writer: Writer, playback: PlaybackCore, sink: CaptureSink) {
    self.writer = writer
    self.playback = playback
    self.sink = sink
  }

  func run(scriptPath: String, outputPath: String) throws {
    guard let data = FileManager.default.contents(atPath: scriptPath),
      let script = try JSONSerialization.jsonObject(with: data) as? [String: Any]
    else { throw HelperError("cannot read script \(scriptPath)") }
    let t0 = (script["t0"] as? NSNumber)?.doubleValue ?? Clock.epochMs()
    let durationMs = (script["durationMs"] as? NSNumber)?.doubleValue ?? 1000
    let quantum = AVAudioFrameCount((script["quantum"] as? NSNumber)?.intValue ?? 512)
    let events = ((script["events"] as? [[String: Any]]) ?? []).enumerated().sorted {
      let a = ($0.element["atMs"] as? NSNumber)?.doubleValue ?? 0
      let b = ($1.element["atMs"] as? NSNumber)?.doubleValue ?? 0
      return a == b ? $0.offset < $1.offset : a < b
    }.map(\.element)

    var virtualNow = t0
    let controller = Controller(writer: writer, playback: playback, sink: sink, offline: true)
    controller.now = { virtualNow }
    // Nothing reaches a device here, but `audibleAt` still adds the default output's latency,
    // so the offline run reports what the live one would.
    controller.measureLatencies()
    playback.virtualStartMs = t0

    let engine = AVAudioEngine()
    let outputFormat = AVAudioFormat(standardFormatWithSampleRate: OfflineRenderer.outputRate, channels: 1)!
    try engine.enableManualRenderingMode(.offline, format: outputFormat, maximumFrameCount: 4096)
    let sourceFormat = AVAudioFormat(standardFormatWithSampleRate: PlaybackCore.sampleRate, channels: 1)!
    let playback = self.playback
    let source = AVAudioSourceNode(format: sourceFormat) { _, _, frameCount, list in
      let buffers = UnsafeMutableAudioBufferListPointer(list)
      guard let out = buffers[0].mData else { return noErr }
      playback.render(out.assumingMemoryBound(to: Float.self), frames: Int(frameCount), hostTime: nil)
      return noErr
    }
    engine.attach(source)
    engine.connect(source, to: engine.mainMixerNode, format: sourceFormat)
    try engine.start()
    guard let buffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: quantum) else {
      throw HelperError("cannot allocate the render buffer")
    }

    var rendered: [Float] = []
    var frames = 0
    var next = 0
    var nextLevelMs = 0.0
    var phases: [Int: Double] = [:]
    while Double(frames) * 1000 / OfflineRenderer.outputRate < durationMs {
      let elapsedMs = Double(frames) * 1000 / OfflineRenderer.outputRate
      virtualNow = t0 + elapsedMs
      while next < events.count, (events[next]["atMs"] as? NSNumber)?.doubleValue ?? 0 <= elapsedMs {
        let event = events[next]
        next += 1
        if let command = event["cmd"] as? [String: Any] {
          if command["type"] as? String == "quit" { break }
          controller.handle(json: command)
        } else if let audio = event["audio"] as? [String: Any] {
          controller.handle(playbackFrame: tone(audio, phases: &phases))
        }
      }
      controller.pumpVirtualCapture()
      if elapsedMs >= nextLevelMs {
        nextLevelMs += 1000.0 / 15
        if controller.isActive { controller.tickLevels() }
      }
      let status = try engine.renderOffline(quantum, to: buffer)
      guard status == .success else { throw HelperError("offline render returned \(status.rawValue)") }
      let channel = buffer.floatChannelData![0]
      rendered.append(contentsOf: UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength)))
      frames += Int(buffer.frameLength)
      controller.drainPlaybackEvents()
    }
    engine.stop()
    try Wav.write(path: outputPath, sampleRate: Int(OfflineRenderer.outputRate), samples: rendered)
  }

  /// A kind-3 payload: u32 turnId + 24 kHz Int16 sine, phase-continuous per turn.
  private func tone(_ audio: [String: Any], phases: inout [Int: Double]) -> Data {
    let turn = (audio["turnId"] as? NSNumber)?.intValue ?? 1
    let count = Int(((audio["ms"] as? NSNumber)?.doubleValue ?? 20) * PlaybackCore.sampleRate / 1000)
    let frequency = (audio["freq"] as? NSNumber)?.doubleValue ?? 1000
    let amplitude = (audio["amp"] as? NSNumber)?.doubleValue ?? 0.5
    var payload = Data(count: 4 + count * 2)
    var phase = phases[turn] ?? 0
    payload.withUnsafeMutableBytes { raw in
      raw.storeBytes(of: UInt32(turn).littleEndian, toByteOffset: 0, as: UInt32.self)
      for i in 0..<count {
        let value = Int16((sin(phase) * amplitude * 32767).rounded())
        raw.storeBytes(of: value.littleEndian, toByteOffset: 4 + i * 2, as: Int16.self)
        phase += 2 * .pi * frequency / PlaybackCore.sampleRate
      }
    }
    phases[turn] = phase.truncatingRemainder(dividingBy: 2 * .pi)
    return payload
  }
}
