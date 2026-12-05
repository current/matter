# matter-voice

The resident native helper behind Voice Mode on macOS: mic capture with voice processing (echo cancellation), a local VAD with barge-in ducking, reply playback with a jitter buffer, the Right Option hotkey and a few native actions. Electron main spawns it and talks over stdin/stdout.

## Protocol

[`../voice-assistant/runtimeProtocol.ts`](../voice-assistant/runtimeProtocol.ts) is the contract: `u32 LE length`, `u8 kind`, payload. Kind 1 is JSON (`VoiceHelperCommand` in, `VoiceHelperEvent` out), kind 2 is a mic frame out (`f64 capturedAt` + 20 ms of 16 kHz Int16), kind 3 is reply audio in (`u32 turnId` + 24 kHz Int16). All times are epoch ms.

Choices the types leave open:

- `hotkey ptt-down` carries the press time (the hold qualifies 220 ms later); `toggle` carries the second release.
- `playback stalled` is sent when audio resumes (or the turn is flushed): `at` is when the queue ran dry, `stallMs` how long it stayed dry. A turn that runs dry where `end-of-turn-audio` later says it ends is drained, not stalled. After a stall, playback waits for `prebufferMs` again.
- `vad silence` carries the last voiced frame's `capturedAt`; it is sent 300 ms later.
- `mic-ready.firstFrameAt` is the first frame's `capturedAt`.
- `audibleAt` adds the default output device's latency + safety offset + IO buffer + stream latency.
- `flush` fades the turn out over 5 ms inside one render cycle. A new `turnId` flushes every older turn. Audio of a flushed or ended turn is dropped.
- With the mic on, playback and capture share one AVAudioEngine (voice processing needs the reply as its echo reference). Turning the mic on or off rebuilds the engine, a short gap if a reply is playing. The engine stops 1 s after the last capture or playback ends.

## Build and test

```sh
node matter/voice-native/build.mjs            # → matter/voice-native/build/<arch>/matter-voice
node matter/voice-native/test-harness.mjs     # about 2 minutes, 60 s of it measuring idle CPU
```

The harness never opens the mic or plays sound. Capture uses `start-capture` with `inject` (16 kHz mono WAVs from `~/.antimatter/voice-bench/corpus`). Playback runs through the hidden `--offline-render <out.wav> --script <script.json>` mode, which uses AVAudioEngine's offline manual rendering. It shares the playback core with the live path, and a virtual clock drives the commands. `--force-poll` tests the hotkey's poll fallback. `MATTER_VOICE_TRACE=1` prints the inject timer's and the stdout writer's own timing on stderr.

Real mic capture, speaker playback, voice processing, device changes and the hotkey gestures need a person at the Mac.
