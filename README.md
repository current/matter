<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/matter-mark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/matter-mark-light.svg" />
    <img src="./matter/readme/matter-mark-dark.svg" width="46" height="50" alt="Matter" />
  </picture>
</p>

<h1 align="center">Matter</h1>

<p align="center">
  a personal fork of t3 code, stripped of telemetry and rebuilt around native macOS craft, modular add-ons, and hands-free voice.
</p>

<p align="center">
  <a href="https://github.com/current/matter/releases">releases</a> ·
  <a href="https://github.com/pingdotgg/t3code">upstream</a> ·
  <a href="./docs/README.md">docs</a> ·
  <a href="./matter/CONTEXT.md">fork notes</a> ·
  <a href="./LICENSE">mit</a>
</p>

<p align="center">
  <img src="./matter/readme/hero-shell.png" width="100%" alt="Matter macOS shell with 38pt frameless topbar, liquid-glass material, Arc-style film grain, inset dark card, SF Symbols, and notch Dynamic Island" />
</p>

Matter tracks [`pingdotgg/t3code`](https://github.com/pingdotgg/t3code) nightly and runs your local coding agents (claude code, codex, cursor, opencode, grok build, antigravity, kiro, pi, muse code, fx, and any [ACP](./docs/user/providers-acp.md) agent) inside one fast, native-feeling workspace across desktop, web, and iOS.

## what's different from upstream

### macOS shell & customization

- **38pt frameless window** — browser-style outer frame with optically aligned macOS traffic lights, an inset dark page card directly below the topbar, and a transparent sidebar with zero seam.
- **shell materials, color & film grain** — native `NSGlassEffectView` `liquid-glass` (regular or clear), adjustable `blur`, `transparent`, and `solid` materials with a transparency slider, an arc-style shell color (presets or any custom color, fitted to light and dark), and monochrome svg film grain (`0–100%`) across the outer frame and sidebar.
- **solid icon packs** — filled SF Symbols by default (extracted on the build Mac via Swift, zero Apple glyphs committed), or switch live in settings → appearance to solar, phosphor, heroicons, remix, mingcute, fluent, ionicons, material, tabler, hugeicons or lucide.
- **streaming text animation** — pick how assistant replies arrive in settings → appearance: instant, blur reveal with a riding caret, soft fade, rise & settle, smooth pace, rareui's burst reveal, ink, line settle, or phrase; each word animates once, and finished messages render exactly as upstream.
- **ai status** — settings → appearance → ai status swaps the working timer for an animated status that names what the agent is doing (thinking, searching, editing, running a command, writing, needs your input), adapted from rareui; it stops the moment the turn ends.
- **Matter sidebar** — a timeline: what needs you, including failed runs you haven't seen, and what's active first, then threads by day, each led by its project's icon, ending in folded snoozed and archived sections; a working thread's running subagents nested or counted on its row, crew (bots and claude cloud), and every usage limit on one row a click away from each account's limits. settings render in-card instead of a modal.
- **status bar** — a thin row under the page with the open chat's branch and context, every provider's usage (click for each account's limits) and settings, in place of the sidebar's footer; toggle it in settings → appearance.
- **attention cycling** — `mod+shift+u` (or the command palette) jumps to the next chat waiting on you, in the timeline's needs-you order, then to finished chats you haven't opened, and wraps.
- **thread recap** — a short goal / done / where it stands / next summary of a long chat from the thread ribbon's more menu or the command palette, made only when you ask, cached until the chat moves on, and copyable as markdown for hand-offs.
- **tasks** — a to-do list and kanban board (sidebar, command palette, `/tasks`) where tab hands a task to a real agent thread: pick provider, model, effort, project and local or worktree, press start, and the task follows the thread live. tasks whose thread needs you collect under awaiting you, and agents can file follow-ups to the board themselves.

### zero outbound telemetry

- PostHog (`ingest.t3.codes`), Axiom relay OTLP tracing, and mobile `expo-observe` crash reporting are hard-disabled across server, web, desktop, and mobile.
- Matter Connect relay, local logs, resource monitoring, and any user-configured OTLP export remain intact.

### dynamic island & hands-free voice

- **macOS notch pill** — floating Dynamic Island for live thread state, quick approvals, and hands-free voice control.
- **Lilt GLSL Siri Wave** — 1:1 WebGL shaders across the notch pill, composer waveform, and in-thread voice mode.
- **low-latency voice pipeline** — Deepgram Flux streaming STT, ElevenLabs `eleven_v4_turbo` streaming sentence TTS with full voice tuning, and speech-verified barge-in.
- **workspace brain & in-thread voice mode** — server-hydrated workspace Q&A and codebase research, plus a ChatGPT-style in-thread voice mode on desktop and iOS.

### modular add-ons

every optional integration is **off by default** in settings → add-ons. disabled add-ons render no UI, run no background work, and add zero MCP tokens to agent context.

<p align="center">
  <img src="./matter/readme/addons-voice.png" width="100%" alt="Matter modular off-by-default add-ons alongside the in-thread voice mode with Lilt GLSL Siri Wave" />
</p>

| add-on            | transport / runtime          | what it adds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `grok bot`        | loopback CDP (`:9222`)       | chat with local Grok Bot teammates in the sidebar with character silhouettes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `devin bot`       | loopback CDP (`:9223`)       | v3 messages and "needs you" inbox tickets surfaced as pending requests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `matter bots`     | local or remote server       | pick a role in crew, from study coach to project lead, or write your own. choose a host, model, project and permissions. schedule briefs or watch project events and new inbox mail. filter by sender, subject or keywords. use braces to match either keyword, like `{tuition finals}`. overview shows decisions, runs and workspace. in settings → add-ons → matter bots, connect gmail through claude code, a running codex bot or shared mcp. grant read, draft or approved send per bot and inbox. imessage uses a mac and an allow list. routines run on an online host with the app closed. for overnight work, use a [linux server](matter/bot-computer/README.md) with its own provider. take over its browser on web or ios. open artifacts in chat to edit and restore documents or app source. move a bot in its settings to copy its profile, memory, latest artifacts and eligible recurring schedules. both bots stay paused for review. chats, files and permissions stay on the original host. |
| `bot email`       | agentmail REST + websocket   | give a matter bot its own inbox: mail arrives in its chat (caught up after a restart, never twice), it drafts replies you can edit, and nothing is sent until you click send or approve it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `bot slack`       | slack socket mode            | talk to matter bots from slack: mention the app and a bot's @handle, or dm it; the message lands in that bot's chat (once, even across restarts) and its reply comes back in the slack thread. a bot posts anywhere else only with the slack permission and your approval                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `bot telegram`    | telegram bot api             | talk to matter bots from telegram: each bot connects its own botfather token and long-polls by default, or uses your public https webhook base. allowed senders reach its chat once, replies return to the source conversation, and proactive posts need the telegram permission plus your approval                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `bot discord`     | discord gateway              | talk to matter bots from discord: each bot connects its own developer-portal token and hears dms, mentions and replies through the gateway. allowed senders reach its chat once, replies return to the source conversation, and proactive posts need the discord permission plus your approval                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `claude cloud`    | `claude` CLI + sessions API  | every claude.ai cloud session as a live thread: watch it work, reply, pull it into a local worktree. agents move heavy builds and test suites to the cloud on their own, more so on battery, and the chat hears back when the run is done                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `aside`           | `aside` CLI + its event log  | search and reopen aside chats on mac and iphone. turn on chat saving in settings → add-ons → aside for regular chats. questions open in aside on the mac                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `voice assistant` | local server + notch / web   | hands-free summaries, agent steering, workspace Q&A, and in-thread voice mode                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `matter design`   | local state dir + MCP tools  | a design canvas beside your chats: agents draw frames you edit, comment on and export, reviewing each section from a screenshot as they go, with bundled icons, real brand marks and 30 animated webgl shaders. frames can move: keyframes and hover states you play, scrub and export as mp4 or webm. components with variants and per-instance overrides, responsive breakpoints (tablet and phone views beside each frame, exported as media queries), and clickable prototypes you present full-window. hand a frame to a coding thread, compare it with the running build, snapshot a preview page into editable layers, and send comments to the chat's agent. fully local; only google fonts are fetched, once                                                                                                                                                                                                                                                                                           |
| `phone calls`     | signalwire / twilio + funnel | agents call businesses for you: they work the phone menu, wait on hold in silence, talk to the person, then post the outcome to the thread. you approve every call, watch the live transcript, send instructions, take over or hang up. gemini live (free tier) or deepgram voice, recordings kept locally                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### fork extras

- **account fallback with exclusions** — automatically switches to another account with usage left when one runs out, with per-account exclusions (`fallbackExcludedInstanceIds`).
- **multi-provider delegation** — when you ask for subagents or parallel work, agents spread the children across every signed-in subscription, favoring whichever has the most usage left; on by default, with a delegation pool you can trim in settings → threads.
- **redesigned composer** — the prompt card sits in a shelf with the project, workspace and branch underneath; permissions on the left, a red send circle on the right.
- **scroll edge styles** — pick how chat and pages meet the top edge as they scroll under it in settings → appearance: fade, shadow, blur, frost, or off.
- **no surprise archiving** — a merged pull request no longer archives its thread; the open thread asks instead (archive or keep), unless you turn auto-archive back on in settings → threads.
- **new messages scroll to top** — like chatgpt, a message you send rises to the top of the chat and the reply streams into the room below it without the chat scrolling; a scroll to end button shows once the reply runs past the bottom. on by default, per device, in settings → chat.
- **in-chat replies** — reply directly to any user or assistant message from its hover bar; an in-card reply banner shows who you are replying to (esc cancels when empty), and sent replies render a clickable reference header that jumps back and highlights the original message.
- **questions & plan overview cards** — agent questions arrive as a lettered card (press a–i or 1–9, type "something else" inline, step back and forth), and proposed plans as an overview with a to-do list, view plan and one-click approve, with an opt-in 30s auto-approve.
- **composer predictions** — after each turn, the empty composer offers your likely next message in your own voice, for every provider; tab or → fills it in.
- **stalled turn flags** — flags running turns with no agent activity for 10 minutes.
- **multi-project delegation** — delegate tasks across local projects from one thread.
- **matter on iOS** — the phone app carries the desktop look: the timeline thread list, the tighter chat with live ai status, the shelf composer with plan and goal modes, the questions and plan overview cards, the whisper pill, replies, predictions, the archive-on-merge prompt, streaming text and a tasks tab with awaiting you, swipe to finish and start-an-agent.
- **phone pairing & iOS sideloading** — Tailscale HTTPS pairing links serve Matter's bundled web UI and installable PWA directly; free Apple ID iOS builds work out of the box via `T3CODE_IOS_PERSONAL_TEAM=1`.
- **automatic upstream nightly merges** — CI merges the newest upstream nightly tag into every macOS arm64 prerelease and re-signs with the fork's certificate.
- **`matter.json` project config** — reads `matter.json` first and falls back to upstream's `t3.json`.

## install & build

### prebuilt macOS releases

download the latest signed macOS arm64 build from [GitHub Releases](https://github.com/current/matter/releases). installed builds pick up new CI prereleases through the in-app updater.

### local development

```bash
vp i
vp run dev:desktop
```

runs a separate **Matter (Dev)** window beside any installed app with isolated dev state (`~/.antimatter/dev`) and hot-reloading web UI.

### local signed build & install

```bash
node matter/ship-local.mjs --install
```

merges the newest upstream nightly in a separate build checkout (`../matter-ship`), builds and signs with `~/.antimatter-signing`, replaces `/Applications/Matter.app`, and reopens it. omit `--install` to build without replacing the running app.

### live UI hot-reload

```bash
node matter/live-ui.mjs
```

serves renderer changes on `127.0.0.1:5799` so pressing `Cmd+R` in the installed Matter window reloads the UI without interrupting running chats in the backend process.

### iOS personal-team sideloading

```bash
T3CODE_IOS_PERSONAL_TEAM=1 vp run mobile:install ios
```

defaults the bundle id to `com.current.antimatter.mobile`, strips paid-only entitlements (`aps-environment`, associated domains, OTA updates), and signs with a free Apple ID personal team (override `T3CODE_IOS_APPLE_TEAM_ID` and `T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID` as needed).

## credits & license

Matter is an unofficial personal fork built on [`pingdotgg/t3code`](https://github.com/pingdotgg/t3code). it is not affiliated with or endorsed by T3 Tools, Inc.

source code is licensed under the [MIT License](./LICENSE). T3 Tools, Inc.'s trademarks and branding are not covered by the MIT license — see [TRADEMARK.md](./TRADEMARK.md).
