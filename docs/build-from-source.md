# Platform support and building from source

This guide lists what currently works on each platform and how to build Matter from source on a Mac and for an iPhone.

## What runs where

| Platform                                | Status                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Mac (Apple Silicon, macOS 13+)**      | Ready                       | Prebuilt releases on [GitHub Releases](https://github.com/current/matter/releases) and Homebrew (`current/tap/matter`), or build from source below. Signed with Matter's own certificate, not notarized by Apple.                                                                                                                                                                                         |
| **Mac (Intel)**                         | Build from source           | No prebuilt Intel `.dmg` is published yet. Build locally with `vp run dist:desktop:dmg:x64`.                                                                                                                                                                                                                                                                                                              |
| **Web (any computer or phone browser)** | Ready                       | Served by your Matter host (Mac app or local/remote server) over LAN, Tailscale, or Matter Connect. Installable as a PWA.                                                                                                                                                                                                                                                                                 |
| **iPhone and iPad (iOS 18+)**           | Preview (build from source) | No App Store or TestFlight release yet (`[TODO: owner: update if TestFlight or App Store becomes available]`). Needs a Mac with Xcode to build and install. Works with a free Apple ID with reduced capabilities.                                                                                                                                                                                         |
| **Linux**                               | Server from source          | No standalone Linux desktop or CLI release packages are published by Matter yet. Run the server and web app from source (`vp run dev` or the systemd host guide in [matter/bot-computer/README.md](../matter/bot-computer/README.md)), or build an unsigned local AppImage (`vp run dist:desktop:linux`). Mac-only features (Matter Island, macOS glass shell, macOS voice helper) do not apply on Linux. |
| **Windows and Android**                 | Not ready                   | Matter does not publish Windows installers or Android builds yet. Building from source falls back to upstream T3 Code targets without Matter's Mac and iOS features.                                                                                                                                                                                                                                      |

## Common prerequisites

1. Install Git and [Vite+](https://viteplus.dev/guide/) (`vp` installs the pinned Node.js version from `package.json`, currently `26.14.0`):

   ```sh
   curl -fsSL https://vite.plus | bash
   ```

2. Clone the repository and install dependencies from the repository root:

   ```sh
   git clone https://github.com/current/matter.git
   cd matter
   vp i
   ```

3. To start chats, install and sign in to at least one coding agent CLI on the machine (such as Claude Code or Codex).

## Build and run on Mac

### Development mode

To run Matter directly from source with hot reload:

```sh
# Mac desktop app (opens a separate "Matter (Dev)" window with isolated dev data)
vp run dev:desktop

# Or run just the local server and web UI (open the pairing URL printed in the terminal)
vp run dev
```

Dev mode builds `native/resource-monitor` automatically when Rust is installed; without Rust, it starts without process telemetry.

### Standalone macOS `.dmg`

Building a packaged Mac app checks for Xcode Command Line Tools and Rust (`scripts/build-desktop-artifact.ts`):

1. Install Xcode Command Line Tools:

   ```sh
   xcode-select --install
   ```

2. Install Rust from [rustup.rs](https://rustup.rs) and add your Mac's Rust target:

   ```sh
   # Apple Silicon
   rustup target add aarch64-apple-darwin

   # Intel Mac
   rustup target add x86_64-apple-darwin
   ```

3. Build an unsigned `.dmg` (output is written to `release/`):

   ```sh
   # Apple Silicon
   vp run dist:desktop:dmg:arm64

   # Intel Mac
   vp run dist:desktop:dmg:x64
   ```

   You can also run `vp run dist:desktop:dmg` to build for your current Mac's architecture.

4. Open the `.dmg` in `release/` and drag Matter to `/Applications`. Because local builds are unsigned and not notarized, macOS may block the first open until you allow it in **System Settings > Privacy & Security** or run:

   ```sh
   xattr -dr com.apple.quarantine /Applications/Matter.app
   ```

> **Note:** `matter/ship-local.mjs` is the maintainer's local signing and install script (it expects `mise` and either an Apple codesigning identity in your login keychain or `~/.antimatter-signing`). Use `vp run dev:desktop` or `vp run dist:desktop:dmg:arm64` instead.

## Build and install the iPhone app

There is no App Store build of Matter yet. Building for an iPhone requires a Mac with Xcode.

### Prerequisites

- A Mac with Xcode installed (iOS 18.0+ deployment target in `apps/mobile/app.config.ts`) and CocoaPods (`pod`).
- Your Apple ID signed into **Xcode > Settings > Accounts** (a free Apple ID Personal Team works, or a paid Apple Developer account).
- Dependencies installed at the repo root (`vp i`).
- Your iPhone connected by USB, unlocked, trusted, with **Settings > Privacy & Security > Developer Mode** enabled.

### Find your Apple Team ID

`matter/mobile-config.ts` defaults to the maintainer's team ID and bundle ID, so you must override both with your own 10-character Apple Team ID and a unique reverse-DNS bundle identifier (for example `com.yourname.matter`).

To find your Team ID, check **Xcode > Settings > Accounts** or run:

```sh
security find-identity -v -p codesigning
```

### Standalone Release build on a plugged-in iPhone (free Apple ID)

This builds a self-contained app that runs without a Metro dev server. Run from `apps/mobile`:

```sh
cd apps/mobile
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_APPLE_TEAM_ID=<YOUR_10_CHAR_TEAM_ID> \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.matter \
vp run ios:release -- --device
```

Select your connected iPhone when prompted.

- **If you hit Apple's free-account App ID limit:** add `T3CODE_IOS_VOICE_ACTIVITY=0` to omit the Live Activity extension (this also turns off Live Activities).
- **If automatic signing prompts in Xcode:** open the generated `apps/mobile/ios/*.xcworkspace` in Xcode, select your Team under **Signing & Capabilities** for the app target (and `MatterVoiceActivity` if enabled), then run on your iPhone.
- **First launch on iPhone:** trust your developer certificate in **Settings > General > VPN & Device Management**.
- **Paid Apple Developer account:** omit `T3CODE_IOS_PERSONAL_TEAM=1` and sign with your team and bundle ID in Xcode.

### Development build (iOS Simulator or iPhone with live reload)

Run from `apps/mobile`:

```sh
cd apps/mobile
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_APPLE_TEAM_ID=<YOUR_10_CHAR_TEAM_ID> \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.example.matter.dev \
vp run ios:dev
```

- Pass `-- --device` to install on a plugged-in iPhone instead of the iOS Simulator.
- On later runs with the dev client already installed, start Metro from `apps/mobile` with `vp run dev:client`.
- Do not use `vp run mobile:install ios` for physical iPhones or Personal Team builds: `scripts/mobile-native-client.ts` forces `T3CODE_IOS_PERSONAL_TEAM=0` and only installs onto booted Apple Silicon simulators.

### Free Apple ID (Personal Team) limits

When `T3CODE_IOS_PERSONAL_TEAM=1` is set (`apps/mobile/app.config.ts` and `apps/mobile/plugins/withoutIosPersonalTeamCapabilities.cjs`):

- Home screen widgets, the iOS share extension, push notifications, and Sign in with Apple are omitted because free Apple IDs cannot sign those entitlements.
- Local Live Activities work when `T3CODE_IOS_VOICE_ACTIVITY` is not `0`, though updates may pause in the background without push notifications.
- Free-account installs expire after 7 days and need to be reinstalled from your Mac.

### Pair your iPhone with your Mac

Run Matter on your Mac (or `vp run dev --share` over Tailscale), open **Settings > Sharing & access**, and scan or paste the pairing link in the Matter iPhone app.
