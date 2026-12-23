<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/matter-mark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/matter-mark-light.svg" />
    <img src="./matter/readme/matter-mark-dark.svg" width="46" height="50" alt="Matter" />
  </picture>
</p>

<h1 align="center">Matter</h1>

<p align="center">
  one fast, native-feeling workspace for every coding agent you already pay for.
</p>

<p align="center">
  <a href="https://github.com/current/matter/releases">download</a> ·
  <a href="./docs/README.md">docs</a> ·
  <a href="https://github.com/current/matter/tree/upstream-issues">upstream issues</a> ·
  <a href="./LICENSE">mit</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/hero-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/hero-light.webp" />
    <img src="./matter/readme/hero-dark.webp" width="100%" alt="Matter on macOS: the timeline sidebar with a thread that needs you, a working thread and today's threads, beside a finished chat and the composer" />
  </picture>
</p>

Matter runs the coding agents on your machine (claude code, codex, cursor, opencode, grok build, antigravity, kiro, pi, muse code, fx, and any [ACP](./docs/user/providers-acp.md) agent) on your own subscriptions, on mac, in the browser and on your phone. it puts what needs you first, spreads work across every account you have, and sends no telemetry.

## features

### every agent, one window

- **bring your own subscriptions** — each provider runs through its own CLI and sign-in. run them side by side, with several accounts per provider, each thread local or in its own worktree.
- **desktop, browser and phone** — the mac app hosts everything. pair a browser or phone with a link over your network or tailscale https, and the web app installs as a pwa.
- **settings** — press ⌘, on mac to open a separate window alongside your work. search for a setting or browse by section. in a browser, settings opens in the same tab.
- **other machines** — link more computers and run threads on them from the same window.

### what needs you comes first

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/question-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/question-light.webp" />
    <img src="./matter/readme/question-light.webp" width="100%" alt="an agent's question as a lettered card, with the thread under needs you in the sidebar" />
  </picture>
</p>

- **timeline sidebar** — needs you (questions, approvals, plans and failed runs you haven't opened), then pinned and active threads, then the rest by day, each led by its project's icon. snoozed and archived fold away at the end. in settings → appearance, show active subagents under their thread and put each status beside the name or on the right. a run that goes quiet says so. closed, it leaves a column of icons on the window's edge, with a count of what needs you.
- **decision inbox** — by default, needs you filters waiting threads or cycles through them in the collapsed sidebar. turn on the inbox in settings → threads on desktop or web to review screenshots, diffs, plans and drafts. clear optional items together and restore them from snoozed and dismissed. turn on question detection separately to find choices in new replies. you have five seconds to undo a reply to one of those choices.
- **attention cycling** — `cmd+shift+u` or the command palette jumps to the next chat waiting on you, then to finished chats you haven't opened.
- **questions card** — agent questions arrive as lettered options. press a–i or 1–9, type something else inline, and step between questions.
- **status bar** — the open chat's machine, branch and context, and every provider's usage, under the page.

### plans and goals

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/plan-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/plan-light.webp" />
    <img src="./matter/readme/plan-dark.webp" width="100%" alt="a proposed plan as an overview card with a summary, to-dos, view plan and approve" />
  </picture>
</p>

- **plan mode** — the agent plans in its provider's own plan mode. the plan arrives as an overview with its to-dos, view plan and one-click approve, with an optional 30 s auto-approve.
- **goal mode** — hand over an outcome instead of a step. on codex, claude, opencode and antigravity it runs as the provider's own `/goal`.
- `shift+tab`, the mode menu in the model picker, or `/plan`, `/goal` and `/default` switch modes. the active mode shows as a pill beside `+`.
- **orchestrate** — a per-thread switch in the mode menu (or `/orchestrate`) that makes the agent plan and delegate to subagents instead of editing files itself. every message you send becomes an ask it has to account for, listed under your asks in the live row, and it comes back to you for decisions.

### every account at work

- **delegation across subscriptions** — when you ask for subagents or parallel work, children spread across every signed-in account, ranked by how much usage each can spend before its limits reset. trim the pool and cap children per account in settings → threads.
- **switch to an account with usage left** — when one account runs out, work moves on to another, skipping any you exclude.
- **usage at a glance** — every provider's tightest limit in the status bar. click one for each account's windows and resets.
- **whisper pill** — running subagents, background commands, servers and automations sit on the composer, each with its own stop.

### tasks

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/tasks-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/tasks-light.webp" />
    <img src="./matter/readme/tasks-light.webp" width="100%" alt="the tasks kanban board with to do, in progress, in review and done columns" />
  </picture>
</p>

a list and kanban board (sidebar, command palette, `/tasks`) shared by every device. start hands a task to a real agent thread with the provider, model, project and workspace you pick, and the card follows the thread live. tasks whose thread needs you collect under awaiting you, and agents can file follow-ups to the board themselves.

### the chat

- **artifacts** — open documents and app previews from a chat, edit them and compare saved versions on desktop, web and mobile. share a version with a link. set a custom domain for chat and bot links under settings → sharing & access, or in the machine’s settings on mobile. hosts with a publish secret can send snapshots to the custom domain so links stay available while the host is offline.
- **composer** — one card: attach, `@` and `/` up front, a plan or goal pill, the model picker, dictation and send. a new chat keeps project, branch and workspace underneath, the status bar holds the branch after that, and permissions are in the model picker.
- **predictions** — after each turn the empty composer offers your likely next message, for every provider. tab or → takes it.
- **claude side answers** — send or queue a follow-up while claude is working and get a quick reply from the conversation so far. the tool keeps running and your message still goes through.
- **replies** — reply to any message. the reply shows above your message and jumps back to the original.
- **scroll to new messages** — your message rises to leave room for the reply. the chat follows tool activity and holds the start of the answer in view. scroll up to read at your own pace.
- **thread recap** — a short goal, done so far, where it stands and next for any long chat, made only when you ask and copyable for hand-offs.
- **no surprise archiving** — a merged pull request no longer archives its thread. the open thread asks instead.
- **streaming text and ai status** — pick how replies arrive (instant, blur reveal, soft fade, rise, smooth pace, ink, line settle, phrase, rareui) and let the working row name what the agent is doing.

### make it yours

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/appearance-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/appearance-light.webp" />
    <img src="./matter/readme/appearance-dark.webp" width="100%" alt="settings → appearance with app icon, shell material, transparency, glass style, shell color and grain" />
  </picture>
</p>

- **shell** — a frameless window in liquid glass, blur, transparent or solid, with its own transparency, tint and film grain.
- **type and icons** — choose the interface font. Matter uses hugeicons throughout the interface.
- **composer and edges** — composer material, style and color, how content meets the top edge (fade, shadow, blur, frost), and whether a second account of a provider shows as a dot or its own logo color in the model picker.
- **app icon** — luminous pearl or sunlit quartz on dark, sunlit quartz or pure jet ink on light, for the mac dock and the iphone home screen, independent of the theme.

### iphone, ipad and duo

a native ios 26 app in liquid glass: a sidebar, tab bar or glass bar, the same chat, composer, questions and plan cards, tasks, voice mode, home screen widgets and live activities. built first for the iphone duo's folding screen. tap a bot’s name at the top of a direct chat to open its settings. long-press a reply to read it aloud. choose blue or green for your own bubbles in settings → appearance. on duo, sidebar button style there switches between a fixed icon and a menu that turns into an arrow as the sidebar opens. android keeps the classic app.

with bots enabled, the ios sidebar shows up to four bot tiles above your projects. tap rooms to choose a conversation without moving the project list. pin bots in all bots to keep them near the top. tap recents to switch back to activity order.

### bots

persistent teammates with their own memory, on any computer you connect (the matter bots add-on).

- **create** — start from a role, a template or your own instructions, then choose the host, model, project and what each bot may do.
- **routines** — schedules, page and inbox watches, project events and webhooks keep running with the app closed. bots can check quietly and post only what changed. optional daily check-ins follow up on unfinished work. for overnight work, use a [linux server](matter/bot-computer/README.md).
- **crew and the bot inbox** — bots and rooms live in the sidebar, and the bot inbox lists every card, approval and question waiting on you across computers.
- **rooms** — group chats with two to six bots, with separate discussions and shared goals.
- **web research** — bots can search the public web, read pages and send short updates while they work, even when their model has no built-in search.
- **cards, not walls of text** — on mac, web and ios, bots ask and show through cards: choices, forms, time slots, tables, places with opening hours, weather in °f or °c, flights and more. every email or message a bot wants to send is a draft you edit and send, unless you said "from now on" for that recipient.
- **mac apps** — in a private bot chat on a mac, search mail, save drafts, check calendars, add events, manage reminders, look up contacts and work with notes. macos may ask for permission.
- **connected apps** — search 1-click apps in bot connections or connect from a chat card. review each tool’s permissions and remove access anytime.
- **reach them anywhere** — email, slack, telegram, discord and imessage. connect gmail and google calendar directly or through claude code or an mcp server.
- **connections** — add an api from a phone or computer. review requests in chat and allow an action once or always for that connection.
- **their own computer** — a private browser you can watch and take over, a documents folder, and versioned artifacts you can share. move a bot to another computer with its memory intact.

### matter design

a local design canvas beside your chats, ported from [synara design](https://github.com/Emanuele-web04/synara). agents draw frames you edit, comment on and export, and review each section from a screenshot as they go. tokens with modes, components with variants, breakpoints, keyframe motion exported as mp4 or webm, webgl shaders and clickable prototypes. hand a frame to a coding thread, compare it with the running build, or snapshot a preview page into editable layers. only google fonts are fetched.

### voice and the island

- **matter island** — the notch shows what your agents are doing. hover to answer approvals, click to type a prompt or task, or drop files on it.
- **voice mode** — ask about the open chat or bot on mac or iphone, even while its text reply is coming in. on mac, double-tap right option anywhere for hands-free voice or hold to talk. name a thread and machine to send a message. choose general assistant or a machine’s primary bot in settings → voice. dictation stays on ⌘⇧d. threads start only when you ask.
- **on iphone** — a live activity, lock screen controls, siri and the action button.

### more add-ons

everything optional is off by default in settings → add-ons. an add-on that is off shows nothing, runs nothing and adds no tokens to agent context.

| add-on                              | what it adds                                                                                                      |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| claude cloud                        | claude.ai cloud sessions as live threads. agents move heavy builds and tests there, more so on battery            |
| phone calls                         | agents call businesses for you: phone menus, hold, then the conversation. you approve each call and can take over |
| aside                               | aside browser agent chats on mac and iphone                                                                       |
| bot email, slack, telegram, discord | an email inbox per bot, and your bots in slack, telegram and discord                                              |
| grok bot, devin bot                 | your existing grok and devin bots in the sidebar                                                                  |

### private by default

analytics, relay tracing and mobile crash reporting are hard-disabled on every surface. remote access, local logs and your own otlp export still work.

## install

### homebrew

```bash
brew install --cask current/tap/matter
```

needs an apple silicon mac on macOS 13 or later. the app updates itself.

Matter is signed with its own certificate and not notarized by apple. the [cask](https://github.com/current/homebrew-tap/blob/main/Casks/matter.rb) removes the quarantine flag after installing, so macOS opens it without a warning.

### download

or take the dmg from [releases](https://github.com/current/matter/releases) and drag Matter to applications. macOS blocks the first launch until you clear the flag yourself:

```bash
xattr -dr com.apple.quarantine /Applications/Matter.app
```

### build from source

```bash
vp i
vp run dev:desktop
```

opens a separate **Matter (Dev)** window with its own data and a hot-reloading ui.

```bash
node matter/ship-local.mjs --install
```

builds and signs the app in a separate checkout (`../matter-ship`), then replaces `/Applications/Matter.app`. leave out `--install` to only build.

```bash
node matter/live-ui.mjs
```

serves ui changes on `127.0.0.1:5799`. press `cmd+r` in the installed app to load them without interrupting running chats.

```bash
node matter/live-main.mjs start
```

keeps the installed app's ui on the newest `main`: each web change that lands is built, checked and served, ready on the next `cmd+r`.

### iphone with a free apple id

```bash
T3CODE_IOS_PERSONAL_TEAM=1 T3CODE_IOS_APPLE_TEAM_ID=<your-team-id> vp run mobile:install ios
```

signs with your personal team and leaves out the entitlements a free account can't use. set `T3CODE_IOS_APPLE_TEAM_ID` (and `T3CODE_IOS_PERSONAL_TEAM_BUNDLE_ID` as needed) in the environment, `.env.local`, or `~/.antimatter/build.env`. local live activities work without push notifications, but updates can pause in the background. the live activity extension takes one more app id; `T3CODE_IOS_VOICE_ACTIVITY=0` leaves it out.

## license

source code is licensed under the [MIT License](./LICENSE). third-party notices live in [matter/NOTICE](./matter/NOTICE).

<sub>Matter is maintained by [Christopher Dahl](https://christopherdahl.com/about). it was originally a fork of [t3 code](https://github.com/pingdotgg/t3code) and still merges its nightly builds. it is not affiliated with or endorsed by T3 Tools, Inc., whose trademarks and branding the MIT license does not cover ([TRADEMARK.md](./TRADEMARK.md)).</sub>
