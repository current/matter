# Install Matter

<<<<<<< refs/up/ours
Matter runs coding agents on your Mac and lets you use them from the app, a browser or your phone. Install it first on the machine where your agents will run.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Matter first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.
||||||| refs/up/base
T3 Code runs coding agents on your computer (or server) and lets you control them from the desktop app, web app, or mobile app. Install T3 Code on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch T3 Code first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.
=======
[Download the desktop app](https://t3.codes/download) or install the CLI below on the computer with your code. For local use, choose **Skip for now** at T3 Connect sign-in. On the Welcome page choose **Set up** for one [provider](#providers), install it if needed and sign in. Choose **Start**, open a folder and select [New thread](./thread-sidebar.md#start-a-thread).
>>>>>>> refs/up/theirs

## Mac

Matter needs an Apple silicon Mac with macOS 13 or later:

```bash
brew install --cask current/tap/matter
```

<<<<<<< refs/up/ours
Or download the `.dmg` from [Releases](https://github.com/current/matter/releases) and drag **Matter** to Applications. Apple hasn't notarized the app, so macOS blocks the first launch of a downloaded copy. Clear that before you open it:
||||||| refs/up/base
```powershell
# Windows (PowerShell)
irm https://t3.codes/install.ps1 | iex
```

Set `T3CODE_CHANNEL=nightly` for nightly builds or `T3CODE_VERSION=<ver>` to pin a version. To try once without installing, run `npx t3@latest` (requires Node.js; always runs the latest stable release).

| Task                          | Command                                                                 |
| ----------------------------- | ----------------------------------------------------------------------- |
| Start server and open web app | `t3` (or `t3 ./my-project`)                                             |
| Start server without browser  | `t3 serve`                                                              |
| Set up remote access          | `t3 up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `t3 service install` ([Background service](./background-service.md))    |
| Update                        | `t3 update`                                                             |
| Reclaim database space        | `t3 doctor` ([Details](./background-service.md#reclaim-database-space)) |
| Uninstall                     | `t3 uninstall`                                                          |

If `t3` reports a server is already running, connect with `t3 pair` or pass a separate `--base-dir`. Run `t3 --help` for all commands.

### Intel Macs

There is no standalone `t3` binary for Intel Macs—use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/pingdotgg/t3code/blob/main/docs/operations/00_development.md#first-checkout)):
=======
```powershell
# Windows (PowerShell)
irm https://t3.codes/install.ps1 | iex
```

Set `T3CODE_CHANNEL=nightly` for nightly builds or `T3CODE_VERSION=<ver>` to pin a version. On macOS and Linux, if the desktop app already set up a newer `t3`, the script keeps it unless you set one of these. To try once without installing, run `npx t3@latest` (requires Node.js; always runs the latest stable release).

Run `t3` to open the web app, `t3 serve` for a headless server or [`t3 up`](./remote-access.md) for remote access. If a server already owns this data directory, use `t3 pair` to connect. See the [CLI reference](./cli.md).

### Intel Macs

Use the [desktop app](https://t3.codes/download). There is no standalone `t3` binary for Intel Macs. To run a server from source, [set up Node and Vite+](https://github.com/pingdotgg/t3code/blob/main/docs/operations/00_development.md#first-checkout), then run:
>>>>>>> refs/up/theirs

<<<<<<< refs/up/ours
```bash
xattr -dr com.apple.quarantine /Applications/Matter.app
||||||| refs/up/base
```bash
git clone https://github.com/pingdotgg/t3code
cd t3code && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
=======
```sh
git clone https://github.com/pingdotgg/t3code
cd t3code && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
>>>>>>> refs/up/theirs
```

There is no prebuilt app for Intel Macs, Windows or Linux. [Building from source](../build-from-source.md) lists what works on each platform.

### The `t3` command

Matter keeps the name `t3` for its terminal command. The app sets it up on first launch, and you can manage it under **Settings → About → t3 command**. Use **Add to PATH** if needed, then open a new terminal. Don't install `t3` from npm: that is T3 Code.

| Task                                | Command                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------- |
| Open a folder in the running app    | `t3 app` (or `t3 app ../my-project`)                                    |
| Start a server and open the web app | `t3` (or `t3 ./my-project`)                                             |
| Start a server without a browser    | `t3 serve`                                                              |
| Print a pairing link                | `t3 pair`                                                               |
| Reclaim database space              | `t3 doctor` ([details](./background-service.md#reclaim-database-space)) |

If `t3` reports that a server is already running, connect to it with `t3 pair` or pass a separate `--base-dir`. `t3 --help` lists every command. `t3 update` and `t3 service install` download a release that Matter doesn't publish, so they don't work yet. Update the Mac app from its own update button.

## Linux server

A Linux machine can run the Matter server from a checkout and serve the web app. The [Linux host guide](../../matter/bot-computer/README.md) sets it up as a service that restarts on its own.

## Phone and tablet

The iPhone and iPad app is a preview that you [build yourself](../build-from-source.md#iphone-and-ipad) with a Mac and Xcode. There is no Android app yet. Any phone can open Matter's web app in its browser: pair it from **Settings → Sharing & access** ([remote access](./remote-access.md)).

If the iOS app crashes when it opens, look in **Settings → About → Diagnostics** on the next launch for the crash report.

## Providers

In **Settings → Providers**, select the machine running your agents. Choose **Add provider** for another account. If the service can't find a working CLI, set **Command** to its absolute path on that machine.

| Provider           | Install and authenticate                                                                                                                | Guide                                     |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**          | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**         | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**     | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**    | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**       | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**           | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**             | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**      | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**             | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **GitHub Copilot** | Install the [Copilot CLI](./providers-copilot.md) (`npm install -g @github/copilot`), then sign in from the Welcome page or Settings.   | [GitHub Copilot](./providers-copilot.md)  |
| **ACP Registry**   | Add other agents in **Settings → Providers → Add provider → More agents**.                                                              | [ACP](./providers-acp.md)                 |

### Provider check timeouts

<<<<<<< refs/up/ours
If a working CLI times out during Matter's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:
||||||| refs/up/base
If a working CLI times out during T3 Code's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:
=======
If a working CLI times out, set `T3CODE_CODEX_PROBE_TIMEOUT_MS=60000` on the server or in [`service.env`](./background-service.md#configure-the-service-environment) and restart. Replace `CODEX` with `CLAUDE`, `CURSOR` (Grok Build), `ANTIGRAVITY`, `KIRO`, `FX`, `PI`, `MUSE`, `OPENCODE`, `COPILOT` or `ACP_REGISTRY`.
>>>>>>> refs/up/theirs

## Import projects and conversations

Open **Settings → Projects → Import projects and their threads** on the right environment, or **Settings → About → Welcome page → Open**. Choose **Review all** for Claude Code, Codex and Pi sessions active in the last 30 days. Enable Pi under **Add more agents** first. For your home, Downloads or temp directory, add the folder as a project first.

<<<<<<< refs/up/ours
## Next steps

- [Guides](./README.md): everything Matter can do.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Matter](./updating.md): keep apps, servers, and providers up to date.
||||||| refs/up/base
## Next steps

- [User guide index](./README.md): overview of how T3 Code works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating T3 Code](./updating.md): keep apps, servers, and providers up to date.
=======
Repeat for more than 100 conversations or 4 GiB per project. Import skips duplicates and inactive sessions older than 30 days. It also skips sessions over 4 GiB, 100,000 records or 32 MiB of retained history. Imported threads keep the first prompt and recent messages (200 total), omitting attachments and tool activity. For an old T3 database, see [V1 recovery](./updating.md#recover-v1-threads).
>>>>>>> refs/up/theirs
