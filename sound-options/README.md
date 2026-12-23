# Completion sound options

For listening only; this folder goes away before landing. `<family>-finished.wav` plays when an agent finishes, `<family>-subagent.wav` when a subagent does. `contact-sheet.png` shows all ten.

- **glass** (the pick): a fingertip on a wine glass, then a lighter one a fourth above. The subagent sound is that second touch alone.
- **mallet**: two soft mallets on a wooden bar, low then home. The driest and shortest.
- **string**: three nylon strings brushed by one thumb, warm and a little folky.
- **felt**: two felted piano keys pressed together, an open sixth. The quietest in character.
- **bell**: a small bell across a room, with a slow start and some breath in it. The most airy.

Why glass: it is the only one that is warm and glassy at once. Its two notes settle rather than call out, it has almost nothing above 4 kHz to tire the ear, and the short version is clearly the same object. If it feels too bright after a day, felt is the second choice.

This pick rests on the design and the measurements. Nobody has listened to the sounds yet.

To switch, change `MATTER_COMPLETION_SOUND_FAMILY` in `matter/notification-sounds/completionSounds.ts`. To render again, run `node sound-options/render.mjs --sheet` from the repo root.

| Sound           | Length | Peak     | Loudness   | Energy above 8 kHz |
| --------------- | ------ | -------- | ---------- | ------------------ |
| glass-finished  | 880 ms | -9 dBFS  | -21.0 LUFS | -79 dB             |
| glass-subagent  | 340 ms | -14 dBFS | -28.5 LUFS | -76 dB             |
| mallet-finished | 600 ms | -9 dBFS  | -22.3 LUFS | -60 dB             |
| mallet-subagent | 260 ms | -14 dBFS | -29.9 LUFS | -58 dB             |
| string-finished | 850 ms | -9 dBFS  | -22.9 LUFS | -70 dB             |
| string-subagent | 320 ms | -14 dBFS | -29.3 LUFS | -67 dB             |
| felt-finished   | 880 ms | -9 dBFS  | -23.0 LUFS | -68 dB             |
| felt-subagent   | 340 ms | -14 dBFS | -28.0 LUFS | -64 dB             |
| bell-finished   | 880 ms | -9 dBFS  | -22.4 LUFS | -47 dB             |
| bell-subagent   | 340 ms | -14 dBFS | -29.7 LUFS | -44 dB             |

Loudness is the loudest 400 ms with BS.1770 weighting; energy above 8 kHz is relative to the whole sound. Every file starts and ends on a zero sample.
