# Voice Mode and Matter Island

## What it does

**Matter Island** puts agent status, quick approvals, prompt or task capture, and file drop at the macOS notch so you can respond without leaving the app you are in. **Voice Mode** lets you speak with a general assistant, a machine's primary bot, or the open chat (even while its text reply is streaming) and hear spoken replies.

## How to start

### Turn on Matter Island (Mac desktop app)

1. Open **Settings → Notifications** and scroll to **Matter Island**.
2. Turn on **Notch island**.
3. Pick a **Global shortcut**: **Control (⌃⌃)** (double-tap Control to open; hold to dictate), **Option (⌥⌥)**, **⌘⇧Space**, or **Off** (open by clicking the notch).
4. Keep **Agent status at the notch** on if you want working status beside the notch and brief peeks when an agent needs you. Click **Open Island** to try it right away.

### Set up Voice Mode

1. Open **Settings → Bots & add-ons** and turn on **Voice Assistant** if it is off.
2. Open **Settings → Voice & dictation**.
3. Under **Global Voice Mode (Mac)**, pick a **Global shortcut**: **Right Option** (double-tap for hands-free voice anywhere; hold for 220 ms to talk), **Record shortcut** (custom toggle), or **Off**.
4. Under **Talk to**, choose **General Assistant** or a connected computer's **Primary Bot**.
5. Click **Check access** next to **Microphone** (or **Open System Settings** if macOS denied permission).
6. For spoken replies, choose a voice provider (**Auto**, **ElevenLabs**, **Deepgram Aura-2**, **OpenAI TTS**, **macOS native voice**, **Browser speech synthesis**, or **Off (visual only)**) and save an ElevenLabs or Deepgram API key if you use those voices.
7. Inside any chat, click **Voice mode** beside dictation to talk about that thread or bot.

## What is not obvious

- **Option key conflict**: If Matter Island uses **Option (⌥⌥)**, Global Voice Mode disables **Right Option** and shows a **Move Option to Voice** button to resolve the clash.
- **Voice borrows the Island**: Starting Global Voice Mode temporarily shows Matter Island even when notch notifications are off, then restores your previous Island settings when you finish.
- **Dictation is separate**: `⌘⇧D` dictates plain text into the composer. Voice Mode holds a spoken back-and-forth and only starts new threads when you ask.
- **No Space switching**: Matter Island opens over whichever app or full-screen Space you are in. Both Matter Island and Global Voice Mode require the macOS desktop app.
- **iPhone voice**: On iOS, Voice Mode also works with Live Activities, Lock Screen controls, Siri, and the Action button.
