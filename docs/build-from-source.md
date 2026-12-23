# Building from source

## Platforms

| Platform                | Status  | How to get it                                                                                        |
| ----------------------- | ------- | ---------------------------------------------------------------------------------------------------- |
| Mac                     | Ready   | Homebrew or [Releases](https://github.com/current/matter/releases). Apple silicon, macOS 13 or later |
| Web, from any computer  | Ready   | Pair a browser with the machine running Matter                                                       |
| iPhone and iPad         | Preview | [Build it yourself](#iphone-and-ipad) with a Mac and Xcode. iOS 18 or later                          |
| Android, Windows, Linux | Not yet | No builds                                                                                            |

There is no prebuilt app for Intel Macs, but you can [build one](#package-the-mac-app). There is no desktop app for Linux, but a Linux machine can run the Matter server from a checkout and serve the web app. The [Linux host guide](../matter/bot-computer/README.md) covers that setup.

## Get the code

1. Install Git and [Vite+](https://viteplus.dev/guide/), which installs the Node.js version the repo pins:

   ```sh
   curl -fsSL https://vite.plus | bash
   ```

2. Clone the repository and install its dependencies:

   ```sh
   git clone https://github.com/current/matter.git
   cd matter
   vp i
   ```

3. To start chats, install and sign in to at least one coding agent, such as Claude Code or Codex.

## Run it in development

```sh
vp run dev:desktop
```

This opens a separate Matter (Dev) window that reloads as you edit. It keeps its data apart from an installed copy of Matter.

For the server and web app without the desktop window, run the command below and open the pairing URL it prints:

```sh
vp run dev
```

Process monitoring needs [Rust](https://rustup.rs). Without it, everything else still runs.

## Run the server on Linux

Build the server and web app once, then start them:

```sh
vp run --filter t3 build
node apps/server/dist/bin.mjs serve
```

To pair a device, run `node apps/server/dist/bin.mjs pair` in the same checkout.

The [Linux host guide](../matter/bot-computer/README.md) sets up a service that starts with the machine.

### Where your data lives

A new install keeps its data in `~/.matter`, or `~/.antimatter` on a Mac. It never uses the `~/.t3` folder of a T3 Code install on the same machine. If you already run Matter from `~/.t3`, it stays there and nothing is moved. To choose a folder yourself, pass `--base-dir` or set `T3CODE_HOME`.

### Update it

The server doesn't update itself, because Matter has no server downloads yet. In the checkout, run the commands below, then restart the server:

```sh
git pull --ff-only
vp i --frozen-lockfile
vp run --filter t3 build
```

## Matter Connect

T3 Code's guides describe T3 Connect, a hosted tunnel with its own sign-in. Matter has no service like that yet, so its builds leave it out, along with the guest links and push notifications that depend on it. Pair devices with a link over your network or Tailscale.

If you run your own relay and Clerk app, put all four values in `.env` before you build. With one missing, the build has no Connect.

```sh
T3CODE_RELAY_URL=
T3CODE_CLERK_PUBLISHABLE_KEY=
T3CODE_CLERK_JWT_TEMPLATE=
T3CODE_CLERK_CLI_OAUTH_CLIENT_ID=
```

[Connect setup](./operations/02_connect-setup.md) explains where each one comes from.

To host shared artifacts too, run [your own page host](./operations/matter-share.md) and set `MATTER_SHARE_URL` to its address. Without it, links open from your computer or your own domain.

## Package the Mac app

You need the Xcode Command Line Tools and Rust:

```sh
xcode-select --install
rustup target add aarch64-apple-darwin   # x86_64-apple-darwin on an Intel Mac
```

Then build a DMG into `release/`:

```sh
vp run dist:desktop:dmg:arm64 --build-version 0.1.17-nightly.20261223.1
```

Use `dist:desktop:dmg:x64` for an Intel Mac. Put today's date in the version and keep the `-nightly.YYYYMMDD.N` ending. Without it, the app takes itself for a stable release.

The app is unsigned and doesn't update itself. If you move the DMG to another Mac, macOS may block the first launch. Clear the flag on that Mac:

```sh
xattr -dr com.apple.quarantine /Applications/Matter.app
```

`matter/ship-local.mjs` is the maintainer's build, signing and install script. It expects their signing setup, so use the commands above.

## iPhone and iPad

Matter isn't on the App Store or TestFlight. To install it you need:

- a Mac with Xcode and CocoaPods
- your Apple ID added in Xcode → Settings → Accounts. A free one works
- the device connected by USB, unlocked, trusted, and with Settings → Privacy & Security → Developer Mode on

You also need your 10-character Apple team ID and a bundle ID of your own, such as `com.yourname.matter`. The build stops without a team ID, and the default bundle ID belongs to the maintainer. For a paid account, the team ID is on the Membership details page at [developer.apple.com/account](https://developer.apple.com/account). For a free account, open your Apple Development certificate in Keychain Access and copy the Organizational Unit.

### Install it on a device

From `apps/mobile`, run:

```sh
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_APPLE_TEAM_ID=YOUR_TEAM_ID \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.yourname.matter \
vp run ios:release --device
```

Choose your device when asked. This version runs without a development server.

On the first launch, trust your certificate on the device in Settings → General → VPN & Device Management. Then pair it with your Mac: in Matter on the Mac, open Settings → Sharing & access and scan the pairing code, or paste the link into the iOS app.

If the build fails while signing, open the workspace in `apps/mobile/ios` with Xcode and select your team under Signing & Capabilities, for both the app and `MatterVoiceActivity`.

### Work on the iOS app

Use the same three variables with `ios:dev`, and a different bundle ID so it doesn't replace the release build:

```sh
T3CODE_IOS_PERSONAL_TEAM=1 \
T3CODE_IOS_APPLE_TEAM_ID=YOUR_TEAM_ID \
T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID=com.yourname.matter.dev \
vp run ios:dev
```

This installs on the simulator. Add `--device` for a connected iPhone or iPad. Once it is installed, `vp run dev:client` from `apps/mobile` starts the development server by itself.

`vp run mobile:install ios` works only with simulators, because it turns the personal team setting off.

### What this build leaves out

- Push notifications, the share extension and Sign in with Apple are left out, because a free Apple ID can't sign them. The same command leaves them out with a paid account too.
- Matter's Home Screen widgets and Live Activities work, but Live Activity updates can pause while the app is in the background.
- The widgets and Live Activities use one more App ID. If you reach Apple's limit for free accounts, add `T3CODE_IOS_VOICE_ACTIVITY=0` to build without them.
- With a free Apple ID, the app stops opening after seven days until you install it again.
