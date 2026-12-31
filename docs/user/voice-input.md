# Voice input

<<<<<<< refs/up/ours
Dictate into the composer, citation comments, diff/file annotations, PR comments, and desktop browser annotations. Transcripts land in your draft for review—nothing is sent to an agent until you submit.

## Send a recording

Turn on **Raw audio** on this device (**Settings → Voice**, under **Advanced** on web and desktop) to record a message for a model that accepts audio. Press **Send** while recording to stop and send in one step. To review the recording first, press **Stop**. You can remove it or keep typing. When you send, your text and recording go together in one message. The recording skips transcription and transcript cleanup. Once sent, it stays in the thread for playback.

Dictation is the default. It still applies to other editors and models that don’t advertise audio support. You can also attach an existing `.wav` or `.m4a` file.

- With a ChatGPT sharing connection, Codex uses dictation even when **Raw audio** is on. With a Codex CLI connection, you can send recordings to models that support audio.
- [Antigravity](./providers-antigravity.md#skills-and-attachments) supports WAV and other audio formats up to 20 MiB per file.
- [ACP Registry and local ACP agents](./providers-acp.md) that advertise audio prompts receive up to 10 MiB of WAV audio per message. If FFmpeg is available on the host, T3 Code can convert AAC recordings in M4A files to WAV within that limit. Other files remain available by path.
||||||| refs/up/base
Dictate into the composer, citation comments, diff/file annotations, PR comments, and desktop browser annotations. Transcripts land in your draft for review—nothing is sent to an agent until you submit.

## Send a recording

Turn on **Settings → Voice → Raw audio** on this device to record a message for a model that accepts audio. Press **Send** while recording to stop and send in one step. To review the recording first, press **Stop**. You can remove it or keep typing. When you send, your text and recording go together in one message. The recording skips transcription and transcript cleanup. Once sent, it stays in the thread for playback.

Dictation is the default. It still applies to other editors and models that don’t advertise audio support. You can also attach an existing `.wav` or `.m4a` file.

- With a ChatGPT sharing connection, Codex uses dictation even when **Raw audio** is on. With a Codex CLI connection, you can send recordings to models that support audio.
- [Antigravity](./providers-antigravity.md#skills-and-attachments) supports WAV and other audio formats up to 20 MiB per file.
- [ACP Registry and local ACP agents](./providers-acp.md) that advertise audio prompts receive up to 10 MiB of WAV audio per message. If FFmpeg is available on the host, T3 Code can convert AAC recordings in M4A files to WAV within that limit. Other files remain available by path.
=======
Press the microphone or `mod+shift+d` on web or desktop. **Stop** lets you review the draft. **Send** finishes and submits immediately. Escape discards. Browser recording needs HTTPS or localhost. Use desktop for remote HTTP hosts.
>>>>>>> refs/up/theirs

## Choose where audio goes

Open **Settings → Voice → Transcribe with** (**Transcribe on** on mobile).

- **On device**. Mobile defaults to local recognition on iOS 26+ or Android 12+ with compatible Google speech services. Keep Android open. macOS 26+ desktop also offers Apple Speech.
- **Connected environment**. Select the machine and download a model there. The host discards audio after transcription and won't silently switch hosts. M4A needs FFmpeg on the host's `PATH`.
- **Cloud**. Configure a key or [secret](./secrets.md) on the environment. It forwards audio to OpenAI, Grok, OpenRouter or ElevenLabs.

**Clean up transcripts** sends the transcript and surrounding draft to a [text generation model](./text-generation.md), even after local dictation. Leave it off to avoid that extra request.

## Send a recording

Enable **Raw audio** for compatible models. Recordings can upload as soon as attached, skip transcription and remain in sent messages. Other models still dictate. Codex needs a CLI connection for audio. [Antigravity](./providers-antigravity.md#skills-and-attachments) allows 20 MiB per audio file. Audio-capable ACP agents receive up to 10 MiB of WAV per message.

<<<<<<< refs/up/ours
**Settings → Voice** shows what most people change: **Transcribe with**, the model in use (with a **Download** button if it isn't on disk yet), and **Language**. Everything else is under **Advanced**: **Your dictionary**, **Clean up transcripts**, **Raw audio** (off by default), Microphone, Recognition, Models, the project dictionary, and cleanup options. Settings search opens **Advanced** for you.
||||||| refs/up/base
**Settings → Voice** shows what most people change: **Transcribe with**, the model in use (with a **Download** button if it isn't on disk yet), **Language**, **Your dictionary**, **Clean up transcripts**, and **Raw audio** (off by default). Everything else is under **Advanced**: Microphone, Recognition, Models, the project dictionary, and cleanup options. Settings search opens **Advanced** for you.
=======
## Troubleshooting
>>>>>>> refs/up/theirs

<<<<<<< refs/up/ours
## Set up a local transcription model

The **Model** line downloads the selected model. To pick another, open **Advanced → Models**, filter by language, download a model, and select **Use model** (reuses matching files from Handy or the Hugging Face cache, or link an existing file via **Use existing**—Core ML/ONNX/MLX builds aren't supported).

- **Advanced → Recognition**: Configure GPU/CPU (**Auto** falls back to CPU once on GPU error), idle unload timeout, and **Streaming transcription** (transcribes while you record so the text is ready sooner; turn it off if your machine falls behind).
- **Unload now** in **Advanced → Recognition** (on mobile, **Settings → Voice → Advanced → Model memory**) frees the loaded model from memory while the engine is idle. The model stays downloaded and selected. Hovering over or focusing the microphone, or returning to a mobile composer, can load it again before you record. Choose **Immediately** to skip automatic preloading.

## Dictate and shortcuts

- You can keep typing, paste text, or mention files in the chat composer while you dictate. Cancelling dictation keeps your edits.
- Press the microphone button or `mod+shift+d` to start (`Esc` discards; max recording length: **5 minutes**). While you record, the microphone becomes **Stop**: press it or the shortcut again to put the transcript in your draft without sending.
- Configure tap vs. hold behavior in **Settings → Voice → Advanced → Dictation shortcut** (**Auto**, **Hold**, or **Toggle**), or remap the chord in [Keybindings](./keybindings.md).
- Pressing **Send** (or Save/Comment/Submit) while recording finishes transcription and submits automatically.

## Improve recognition and cleanup

- **Language & translation**: Pick a language or **Auto** (plus **Translate to English** where supported).
- **Personal & project dictionaries**: Add custom terms and common misspelling aliases in **Settings → Voice → Advanced → Dictionary**, for this device or scoped to a project/environment (up to 100 combined entries; project entries take priority).
- **Silence filtering & filler removal**: Skip silence (on by default) and strip hesitation words.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your [text generation model](./text-generation.md) (or a dedicated **Cleanup model**) to fix punctuation, numbers, and spoken self-corrections (optionally using a custom **Correction cue** like "scratch that"). Press **Skip** during cleanup to insert raw text.

## Microphones and testing

- **Microphone priority**: Rank built-in, wired, Bluetooth, and CarPlay (iOS) devices—T3 Code uses the first connected device in the list. On web and desktop the list is in **Settings → Voice → Advanced → Microphone**; on mobile it is in **Settings → Voice**.
- **Test**: Use **Test microphone** (local 10-second loopback, no transcription) to verify input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`—for plain-HTTP remote servers, use the desktop app.
||||||| refs/up/base
## Set up a local transcription model

The **Model** line downloads the selected model. To pick another, open **Advanced → Models**, filter by language, download a model, and select **Use model** (reuses matching files from Handy or the Hugging Face cache, or link an existing file via **Use existing**—Core ML/ONNX/MLX builds aren't supported).

- **Advanced → Recognition**: Configure GPU/CPU (**Auto** falls back to CPU once on GPU error), idle unload timeout, and **Streaming transcription** (transcribes while you record so the text is ready sooner; turn it off if your machine falls behind).
- **Unload now** in **Advanced → Recognition** (on mobile, **Settings → Voice → Advanced → Model memory**) frees the loaded model from memory while the engine is idle. The model stays downloaded and selected. Hovering over or focusing the microphone, or returning to a mobile composer, can load it again before you record. Choose **Immediately** to skip automatic preloading.

## Dictate and shortcuts

- You can keep typing, paste text, or mention files in the chat composer while you dictate. Cancelling dictation keeps your edits.
- Press the microphone button or `mod+shift+d` to start (`Esc` discards; max recording length: **5 minutes**). While you record, the microphone becomes **Stop**: press it or the shortcut again to put the transcript in your draft without sending.
- Configure tap vs. hold behavior in **Settings → Voice → Advanced → Dictation shortcut** (**Auto**, **Hold**, or **Toggle**), or remap the chord in [Keybindings](./keybindings.md).
- Pressing **Send** (or Save/Comment/Submit) while recording finishes transcription and submits automatically.

## Improve recognition and cleanup

- **Language & translation**: Pick a language or **Auto** (plus **Translate to English** where supported).
- **Personal & project dictionaries**: Add custom terms and common misspelling aliases in **Settings → Voice** (device-level) or scoped to a project/environment under **Advanced → Dictionary** (up to 100 combined entries; project entries take priority).
- **Silence filtering & filler removal**: Skip silence (on by default) and strip hesitation words.
- **Transcript cleanup** (off by default): Sends the finished transcript and surrounding draft text (never audio) to your [text generation model](./text-generation.md) (or a dedicated **Cleanup model**) to fix punctuation, numbers, and spoken self-corrections (optionally using a custom **Correction cue** like "scratch that"). Press **Skip** during cleanup to insert raw text.

## Microphones and testing

- **Microphone priority**: Rank built-in, wired, Bluetooth, and CarPlay (iOS) devices—T3 Code uses the first connected device in the list. On web and desktop the list is in **Settings → Voice → Advanced → Microphone**; on mobile it is in **Settings → Voice**.
- **Test**: Use **Test microphone** (local 10-second loopback, no transcription) to verify input, and **Test model** to preview raw transcription without cleanup.
- Browser recording requires **HTTPS** or `localhost`—for plain-HTTP remote servers, use the desktop app.
=======
Under **Settings → Voice → Advanced**, use **Test microphone** for local playback, check microphone priority and choose **Models → Use model** after downloading. Add unusual terms to your dictionary. To hide the microphone turn off both transcription and raw audio, or disable **Enable dictation** on mobile.
>>>>>>> refs/up/theirs
