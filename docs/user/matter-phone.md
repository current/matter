# Using Matter from a phone

## What it does

Matter works from a phone in two ways: as an installable web app (PWA) in your mobile browser, or as a native iOS app built from source with Xcode. Both give you access to your chats, question cards, plan approvals, **Tasks**, **Bots**, **Artifacts**, and **Voice Mode** connected to your host computer.

## How to start

### Option 1: Web app (PWA) on iPhone or Android

1. On your host computer, open **Settings → Sharing & access** and make the host reachable via **Enable network access** (same Wi-Fi), **Tailscale HTTPS**, or **Matter Connect**.
2. Click **Create link** to generate a pairing link and QR code.
3. Scan the QR code on your phone (or open the pairing link) to sign in to your host.
4. Use your browser's **Add to Home Screen** action to install Matter as a standalone web app.

### Option 2: Native iOS app (requires a Mac and Xcode)

1. Connect your iPhone to your Mac and run:

   ```bash
   T3CODE_IOS_PERSONAL_TEAM=1 vp run mobile:install ios
   ```

2. This signs the build with your personal Apple ID team and leaves out entitlements that require a paid Apple Developer account.
3. Once installed, open the app and scan a pairing QR code from **Settings → Sharing & access** on your host (or connect through **Matter Connect**).

## What is not obvious

- **Your phone is a remote control**: Agents run on your Mac or Linux server, not on the phone. If the host computer sleeps, running turns pause until it wakes.
- **Free Apple ID limits**: Personal-team iOS builds run local Live Activities without push notifications, so background updates can pause when iOS suspends the app. The Live Activity extension uses an extra App ID; if you hit Apple's free App ID limit, rebuild with `T3CODE_IOS_VOICE_ACTIVITY=0`. You can also override `T3CODE_IOS_APPLE_TEAM_ID` and `T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID`.
- **iOS gestures and shortcuts**: Long-press an assistant reply to read it aloud. Tap a bot's name at the top of a direct chat to open its settings. With bots enabled, the iOS sidebar shows up to four bot tiles above your projects, and you can pin bots in **All bots**.
- **Mobile appearance**: In the iOS app's **Settings → Appearance**, you can choose your **Interface Font** (Geist by default) and sent message bubble color (blue or green), and pick a dark or light Home Screen app icon independently of the theme.
- **Revoking a lost phone**: Open **Settings → Sharing & access** on your host and click **Revoke** next to that device under **Authorized clients**.
