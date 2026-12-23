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
- `error` ends the session and its message is shown to the user. What the helper can ride through goes to stderr.
- With the mic on, playback and capture share one AVAudioEngine (voice processing needs the reply as its echo reference). `AudioHost.settle` compares the running engine with what is needed on the current default devices and builds a new one when they differ, so a mic turned on or off, AirPods in or out and an engine macOS stopped all take one path. A build that fails, delivers no audio or stops within 5 s is retried with growing waits; the last try goes without voice processing (`mic-ready.processingActive` is false, so the session takes turns). An idle engine stops after 1 s, one with the mic at once.
- While a password field has secure input, the hotkey ignores holds: ⌥-letter can't be told from one.

## Build and test

```sh
node matter/voice-native/build.mjs            # → matter/voice-native/build/<arch>/matter-voice
node matter/voice-native/test-harness.mjs     # about a minute, 20 s of it measuring idle CPU
```

The harness never opens the mic or makes a sound. Capture uses `start-capture` with `inject` (16 kHz mono WAVs it writes with `say -o`). Two replies go through the live engine at zero volume. The other playback checks run through the hidden `--offline-render <out.wav> --script <script.json>` mode, which uses AVAudioEngine's offline manual rendering. It shares the playback core with the live path, and a virtual clock drives the commands. `--force-poll` tests the hotkey's poll fallback. `MATTER_VOICE_TRACE=1` prints the inject timer's and the stdout writer's own timing on stderr.

Real mic capture, speaker playback, voice processing, device changes and the hotkey gestures need a person at the Mac.
