# Install Matter

Matter runs coding agents on your Mac and lets you use them from the app, a browser or your phone. Install it first on the machine where your agents will run.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Matter first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Mac

Matter needs an Apple silicon Mac with macOS 13 or later:

```bash
brew install --cask current/tap/matter
```

Or download the `.dmg` from [Releases](https://github.com/current/matter/releases) and drag **Matter** to Applications. Apple hasn't notarized the app, so macOS blocks the first launch of a downloaded copy. Clear that before you open it:

```bash
xattr -dr com.apple.quarantine /Applications/Matter.app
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

Open **Settings → Providers** (web or desktop), select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                                | Guide                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**        | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**       | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**  | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **Pi**           | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                                             | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Matter's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
T3CODE_CODEX_PROBE_TIMEOUT_MS=60000 T3CODE_CLAUDE_PROBE_TIMEOUT_MS=60000 t3 serve
```

| Provider     | Environment variable                   |
| ------------ | -------------------------------------- |
| Codex        | `T3CODE_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `T3CODE_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `T3CODE_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `T3CODE_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `T3CODE_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `T3CODE_FX_PROBE_TIMEOUT_MS`           |
| Pi           | `T3CODE_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `T3CODE_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `T3CODE_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `T3CODE_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [Guides](./README.md): everything Matter can do.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Matter](./updating.md): keep apps, servers, and providers up to date.
