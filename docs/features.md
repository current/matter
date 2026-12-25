# Features

Matter adds these to [T3 Code](https://github.com/pingdotgg/t3code). For the features it inherits, see the [user docs](./README.md).

- [Threads that need you](#threads-that-need-you)
- [Plans, goals and orchestration](#plans-goals-and-orchestration)
- [Accounts and usage](#accounts-and-usage)
- [Tasks](#tasks)
- [Chat](#chat)
- [Appearance](#appearance)
- [iPhone and iPad](#iphone-and-ipad)
- [Matter Island and voice](#matter-island-and-voice)
- [Bots](#bots)
- [Matter Design](#matter-design)
- [Other add-ons](#other-add-ons)
- [Updates](#updates)
- [Privacy](#privacy)

## Coming from T3 Code

A new Matter on a machine with T3 Code offers to import from it during setup and in Settings → Projects. It copies your projects, chats, accounts, preferences and shortcuts, and T3 Code keeps everything it has. Saved keys, MCP servers and schedules are not copied. Import before you start your first chat in Matter, because it only fills an empty one.

## Threads that need you

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../matter/readme/question-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="../matter/readme/question-light.webp" />
    <img src="../matter/readme/question-light.webp" width="100%" alt="An agent's question as a lettered card, with the thread under Needs you in the sidebar" />
  </picture>
</p>

The sidebar opens with Needs you: questions, approvals, plans and failed runs you haven't opened. Pinned and active threads come next, then the rest by day, with snoozed and archived threads folded at the end. The view menu can group threads by project, status or machine instead, or show one plain list. Projects go by recent activity, by name, or in an order you drag them into, and a folded project still shows when something in it is working or waiting on you. A run that goes quiet says so. When you close the sidebar, a column of icons stays on the window's edge.

The Needs you page gathers everything waiting on you, from every connected machine: chats with a question, an approval or a failed run, your bots' cards and sign-ins, decisions, and workflows that ask or are paused. You can answer most of it right there. The count is the same in the sidebar, on the page and on the Dock or tab badge.

- `Cmd+Shift+U` jumps to the next chat waiting on you, then to finished chats you haven't opened.
- Agent questions arrive as lettered options. Press a letter or number to pick one, or type your own answer.
- When worktrees no chat has used for a week hold more than 5 GB, the sidebar says so. The list puts the ones that are safe to delete first, with one button to pick them all. The others are under Check first: Matter can keep their uncommitted files on a new branch before it deletes them, or open a chat that asks an agent what is worth keeping. Branches and commits always stay, and nothing is picked for you.
- The status bar under the page shows the open chat's machine, branch and context, plus each provider's usage.
- The decision inbox is optional (Settings → Threads, on desktop and web). It adds decisions to the Needs you page, with their screenshots, diffs, plans and drafts. It can also look for choices in new replies, and gives you five seconds to undo an answer to one of those.

## Plans, goals and orchestration

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../matter/readme/plan-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="../matter/readme/plan-light.webp" />
    <img src="../matter/readme/plan-dark.webp" width="100%" alt="A proposed plan as an overview card with a summary, to-dos, View Plan and Approve" />
  </picture>
</p>

Switch modes with `Shift+Tab`, the mode menu in the model picker, or `/plan`, `/goal` and `/default`.

- In plan mode the agent uses its provider's own plan mode. The plan arrives as a card with its to-dos and an Approve button. Approving automatically after 30 seconds is optional.
- In goal mode you describe an outcome. Codex, Claude, OpenCode and Antigravity run it as their own `/goal`.
- Orchestrate is experimental and off until you turn it on in Settings → Labs. It is then a switch per thread, in the mode menu or with `/orchestrate`. The agent plans and delegates to subagents instead of editing files itself. Each message you send is listed under Your asks until the agent has dealt with it.

## Accounts and usage

- When you ask for subagents or parallel work, they spread across every signed-in account, starting with the ones that have the most usage to spend before their limits reset. You can leave accounts out and cap subagents per account in Settings → Threads.
- When an account runs out, work can move to another one. Accounts you exclude are skipped.
- The status bar shows each provider's tightest limit. Click one for every account's limits and reset times.
- Running subagents, background commands, servers and automations are listed above the composer.
- Under a finished turn's reply you see the files it changed and the tokens it used. Click the files to open that turn's diff. Settings → Chat turns this on or off.

## Tasks

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../matter/readme/tasks-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="../matter/readme/tasks-light.webp" />
    <img src="../matter/readme/tasks-light.webp" width="100%" alt="The Tasks Kanban board with To do, In progress, In review and Done columns" />
  </picture>
</p>

Tasks is a list and Kanban board shared by every device connected to the same machine. Open it from the sidebar, the command palette or `/tasks`. Start opens an agent thread with the provider, model, project and workspace you pick, and the card shows what that thread is doing. A task opens beside the list or board, which makes room for it. Tasks whose thread is waiting on you move to Awaiting you. Agents can add follow-ups to the board.

## Chat

- Turn on **Settings → Threads → Suggest next prompt** and the empty composer suggests your likely next message after each turn. Press `Tab` or `→` to use it.
- Send a follow-up while Claude is working and you get a quick answer from the conversation so far. The work carries on and your message still goes through.
- While you dictate, light rises in the composer with your voice. **Settings → Appearance → Dictation glow** switches it to a dithered look or off.
- Reply to any message. The reply links back to the original.
- When you send a message, the chat scrolls to leave room for the answer and holds its first line in view.
- Finished steps fold into one line.
- The Commit button in the chat header commits, commits and pushes, or opens a pull request. It goes quiet when there is nothing to commit.
- Recap summarizes a long chat: the goal, what is done, where it stands and what is next. It is made only when you ask.
- Merging a pull request doesn't archive its thread. The open thread asks you first.
- Artifacts are documents and app previews you can open from a chat, edit, compare across versions and share with a link. They can hold pictures and sound, keep what you fill in on your device, and add your answer to the chat draft.
- Share a thread with a guest, who opens it in a browser without an account. They can watch or work in it with you. Hide earlier messages and they see only what comes after the link.
- With a Matter account, a shared link opens on share.matter.pm for anyone, also while your machine is off. Links can open from your machine or your own domain instead, and Settings lists everything you share.

## Appearance

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../matter/readme/appearance-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="../matter/readme/appearance-light.webp" />
    <img src="../matter/readme/appearance-dark.webp" width="100%" alt="Settings → Appearance with color scheme, theme, contrast, interface font and text size" />
  </picture>
</p>

Settings → Appearance covers the window material (Liquid Glass, blur, transparent or solid) with its tint and grain, the interface font, the composer's material and color, how replies stream in, and the app icon for the Mac Dock and the iPhone Home Screen.

## iPhone and iPad

The iOS app is a preview you [build yourself](./build-from-source.md#iphone-and-ipad). It has the chat, composer, question and plan cards, tasks and voice mode, along with Home Screen widgets and Live Activities. You can navigate with a sidebar or a tab bar, and Settings → Labs has three more styles to try. Its Settings have the Mac's sections and names, and you can turn a computer's add-ons on or off there. It also adapts to the iPhone Duo's folding screen.

## Matter Island and voice

Matter Island uses the Mac's notch to show what your agents are doing. Hover to answer an approval, click to type a prompt or a task, or drop files on it. Turn it on during setup or in Settings → General → Notifications.

Voice mode lets you talk to the open chat's agent or a bot on a Mac or iPhone: it gets your words as you said them, and you hear its reply. Its button appears once your machine has the ElevenLabs, Deepgram and OpenRouter keys it needs, which Settings → Voice walks you through. The voice and ElevenLabs key you set there also read replies aloud. On a Mac, turn on global voice mode to double-tap Right Option in any app for a hands-free session, or hold the key to talk. Voice starts a thread only when you ask for one. On iPhone it also has a Live Activity, a Control Center control and Siri support.

## Bots

Bots are an add-on: agents that keep their own memory and stay around between tasks. Give one a name, a job and a machine to run on, such as a release watcher, a pull request reviewer or an inbox helper. Its model, project and template are under More options, and you set its permissions.

- Automations run on a schedule, or when a page, an inbox, a project or a webhook changes. They keep running with the app closed, as long as the machine is on. A [Linux server](../matter/bot-computer/README.md) works for overnight jobs.
- Bots show results and ask questions through cards such as forms, time slots, tables and places.
- An email or message from a bot is a draft that you edit and send, unless you have told Matter to send to that recipient without asking.
- Bots can work through email, Slack, Telegram, Discord and iMessage, and connect to Gmail, Google Calendar, APIs and MCP servers. You set the permissions for each tool. Gmail and Google Calendar need [your own Google key](./user/matter-connect-google.md).
- Each bot can have its own browser, which you can watch and take over, and a documents folder where its downloads land.
- Rooms are group chats with two to six bots.
- Bot cards, approvals and questions waiting on you, across machines, are on the Needs you page.
- The Bots page lists every bot with its state, what is due today and any health problem.

## Matter Design

Matter Design is a beta add-on with a local design canvas beside your chats. It works best in the Mac app; Safari and Firefox still have gaps, and the phone app is for viewing and comments. Agents draw frames that you can edit, comment on and export. It has design tokens with modes, components with variants, breakpoints, motion you can export as video, shaders and clickable prototypes. You can hand a frame to a coding thread, compare it with the running page, or turn a preview page into editable layers. It runs on your own machine and only downloads fonts, from Google Fonts.

## Other add-ons

Add-ons are off by default in Settings → Bots and add-ons. One that is off shows nothing in the interface and runs nothing in the background.

| Add-on                              | What it adds                                                                      |
| ----------------------------------- | --------------------------------------------------------------------------------- |
| Claude Cloud                        | claude.ai cloud sessions as threads. Agents can move heavy builds and tests there |
| Bot Email, Slack, Telegram, Discord | An email inbox for each bot, and your bots in those chat apps                     |

## Updates

The Update button opens one dialog with what is new since your version, in plain words and with a picture of the biggest change. On the Mac you can choose Update when they finish, and Matter restarts once no chat is running or waiting on you. After the restart, a small card says what changed.

## Privacy

T3 Code's analytics, relay tracing and mobile crash reports are switched off in Matter. Remote access, local logs and OpenTelemetry export that you set up yourself still work.
