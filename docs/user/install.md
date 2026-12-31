# Install Matter

Matter runs coding agents on your Mac and lets you use them from the app, a browser or your phone. Install it first on the machine where your agents will run.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Matter first and set up providers on the [Welcome page](#welcome-page) or in **Settings → Providers**.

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

## Welcome page

Matter opens this page the first time you run it, with the steps **Agents**, **Projects**, **Look** and **Extras**. Each choice applies right away. Go through them in any order, or click **Skip setup**. To see it again, open **Settings → General → About** and click **Open** next to **Welcome page**.

- **Agents**: Choose **Set up** for one [provider](#providers), install it if needed and sign in. Codex on another device shows a code that you enter on the page **Open** shows. **Set up all** installs every agent that isn't ready. You can also click **Continue without an agent** and set one up when you send your first message.
- **Projects**: Open a folder, or choose **Find my projects** to [import earlier conversations](#import-projects-and-conversations). If T3 Code is on the computer, you can copy its projects, chats, settings and shortcuts. This works only before your first project or chat in Matter, and T3 Code keeps everything it has.
- **Look**: Pick light, dark or the system's appearance, a theme and the interface font. See [Change how Matter looks](./matter-appearance.md).
- **Extras**: These start off, and each row says what it costs. You can change them later in Settings.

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

If a working CLI times out, set `T3CODE_CODEX_PROBE_TIMEOUT_MS=60000` on the server or in [`service.env`](./background-service.md#configure-the-service-environment) and restart. Replace `CODEX` with `CLAUDE`, `CURSOR` (Grok Build), `ANTIGRAVITY`, `KIRO`, `FX`, `PI`, `MUSE`, `OPENCODE`, `COPILOT` or `ACP_REGISTRY`.

## Import projects and conversations

Open **Settings → Projects → Import projects and their threads** on the right environment, or the [Welcome page](#welcome-page). Choose **Review all** for Claude Code, Codex and Pi sessions active in the last 30 days. Enable Pi under **Add more agents** first. For your home, Downloads or temp directory, add the folder as a project first.

Repeat for more than 100 conversations or 4 GiB per project. Import skips duplicates and inactive sessions older than 30 days. It also skips sessions over 4 GiB, 100,000 records or 32 MiB of retained history. Imported threads keep the first prompt and recent messages (200 total), omitting attachments and tool activity. For an old database, see [V1 recovery](./updating.md#recover-v1-threads).
