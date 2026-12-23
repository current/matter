# Getting started with Matter

## What it does

Matter is a desktop, web, and mobile workspace for the coding agents already installed on your computer (Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and ACP agents). You bring your own subscriptions or API keys. Code and prompts go straight from your host computer to your chosen provider, and outbound telemetry (analytics, relay tracing, and mobile crash reporting) is off by default.

## How to start

1. Install Matter on an Apple Silicon Mac (macOS 13 or later):
   - With Homebrew: `brew install --cask current/tap/matter` (updates itself and clears the macOS quarantine flag automatically).
   - Or download the DMG from [Matter Releases](https://github.com/current/matter/releases), drag **Matter** to Applications, and clear quarantine before the first launch: `xattr -dr com.apple.quarantine /Applications/Matter.app`.
2. Open Matter. On the welcome page under **Agents**, click **Set up**, **Sign in**, or **Turn on** next to at least one installed agent, or click **Set up an agent** / **Add more agents**.
3. Once one agent is ready, the **Projects** section opens. Optionally import existing sessions from your agents and click **Import threads and start**, or start directly with an empty workspace.
4. Click **New thread** at the top of the sidebar to open a chat. Pick a project, branch, and workspace (**Local** or **Worktree**) under the composer, or chat without a project.
5. Open **Settings** with `⌘,` on Mac (opens in its own window) and search any setting with `⌘F` or `/`.

## What is not obvious

- **Timeline sidebar**: Threads that need your input (questions, approvals, proposed plans, and unopened failed runs) rise to **Needs you**, followed by **Pinned**, **Active**, and older threads grouped by date. **Snoozed** and **Archived** stay folded at the bottom. Closing the sidebar leaves a narrow icon rail on the window edge with a badge for **Needs you**.
- **Hide vs. Archive**: **Archive** settles a finished thread into the folded **Archived** section. **Hide** removes a thread from the main list without deleting it; find hidden threads in **Settings → Hidden**.
- **Attention cycling**: Press `⌘⇧U` to jump to the next thread waiting on you, then to finished threads you have not opened yet.
- **Modes**: Switch between Default, Plan, and Goal with `⇧Tab`, the mode menu in the model picker, or `/plan`, `/goal`, and `/default`.
- **Matter project config and branches**: New worktree branches use the `matter/` prefix by default, and project settings read `matter.json` first (falling back to `mattr.json` and `t3.json`).
- **Optional features are off by default**: Bots, Matter Design, and other extras live under **Settings → Bots & add-ons** and add nothing to the UI or agent context until you turn them on.
