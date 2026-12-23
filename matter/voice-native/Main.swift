import Foundation

/// matter-voice: Matter's resident Voice Mode helper. Electron main spawns it and talks over
/// stdin/stdout with the framing in matter/voice-assistant/runtimeProtocol.ts.
///
/// Hidden test flags:
///   --offline-render <out.wav> --script <script.json>  render playback offline (no device)
///   --force-poll                                         use the modifier poll, not the event tap
@main
struct MatterVoice {
  static func main() {
    signal(SIGPIPE, SIG_IGN)
    let arguments = CommandLine.arguments
    func value(_ flag: String) -> String? {
      guard let index = arguments.firstIndex(of: flag), index + 1 < arguments.count else { return nil }
      return arguments[index + 1]
    }
    let writer = Writer()
    let playback = PlaybackCore()
    let sink = CaptureSink(writer: writer, playback: playback)

    if let output = value("--offline-render") {
      guard let script = value("--script") else {
        FileHandle.standardError.write("--offline-render needs --script <script.json>\n".data(using: .utf8)!)
        exit(2)
      }
      do {
        try OfflineRenderer(writer: writer, playback: playback, sink: sink).run(scriptPath: script, outputPath: output)
        writer.flush()
        exit(0)
      } catch {
        writer.sendError("offline render failed: \(error)")
        writer.flush()
        exit(1)
      }
    }

    let launchedAt = Clock.epochMs()
    let controller = Controller(writer: writer, playback: playback, sink: sink, offline: false)
    let catalog = AppCatalog.scan()
    let scannedAt = Clock.epochMs()
    let hotkey = Hotkey(forcePoll: arguments.contains("--force-poll")) { kind, at in
      writer.send(["type": "hotkey", "kind": kind, "at": at])
    }
    controller.hotkey = hotkey
    controller.sendHello(catalog: catalog)
    if ProcessInfo.processInfo.environment["MATTER_VOICE_TRACE"] != nil {
      FileHandle.standardError.write(
        "matter-voice: apps \(Int(scannedAt - launchedAt)) ms, hello \(Int(Clock.epochMs() - launchedAt)) ms after main\n".data(using: .utf8)!)
    }

    let actions = Actions(writer: writer, catalog: { catalog })
    actions.prepare()
    controller.actions = actions

    // Render events wake this thread through a Mach semaphore (real-time safe to signal).
    let wake = WakeSignal()
    playback.eventsPosted = { wake.signal() }
    let eventThread = Thread {
      while true {
        wake.wait()
        controller.queue.async { controller.drainPlaybackEvents() }
      }
    }
    eventThread.name = "matter-voice.playback-events"
    eventThread.qualityOfService = .userInteractive
    eventThread.start()

    controller.audio = AudioHost(
      playback: playback, sink: sink, queue: controller.queue, onStarted: { controller.measureLatencies() },
      onFailed: { controller.audioFailed($0) })

    FrameReader(
      onFrame: { kind, payload in
        switch kind {
        case FrameKind.json:
          guard let message = (try? JSONSerialization.jsonObject(with: payload)) as? [String: Any] else {
            return writer.sendError("bad JSON command")
          }
          controller.queue.async { controller.handle(json: message) }
        case FrameKind.playback:
          controller.queue.async { controller.handle(playbackFrame: payload) }
        default:
          writer.sendError("unexpected frame kind \(kind)")
        }
      },
      onClose: {
        // Main is gone. Stop cleanly, but never outlive it because an audio call hangs.
        DispatchQueue.global().asyncAfter(deadline: .now() + 2) { _exit(0) }
        controller.queue.async { controller.shutdown() }
      }
    ).start()

    dispatchMain()
  }
}
