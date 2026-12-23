<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/matter-mark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/matter-mark-light.svg" />
    <img src="./matter/readme/matter-mark-dark.svg" width="46" height="50" alt="Matter" />
  </picture>
</p>

<h1 align="center">Matter</h1>

<p align="center">
  a mac app for running claude code, codex, cursor and your other coding agents<br />
  side by side, on the subscriptions you already pay for.
</p>

```bash
brew install --cask current/tap/matter
```

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/hero-dark.webp" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/hero-light.webp" />
    <img src="./matter/readme/hero-dark.webp" width="100%" alt="Matter on macos: the timeline sidebar with a thread that needs you, a working thread and today's threads, beside a finished chat and the composer" />
  </picture>
</p>

<!-- short video goes here -->

Matter is a fork of [t3 code](https://github.com/pingdotgg/t3code) and merges its nightly builds. it drives the agents installed on your machine through their own sign-ins: claude code, codex, cursor, opencode, grok build, antigravity, kiro, pi, muse code, fx and any [acp](./docs/user/providers-acp.md) agent.

## how it differs from t3 code

- the sidebar starts with the threads waiting on you, and `cmd+shift+u` jumps to the next one.
- subagents spread across every account you've signed in to, starting with the ones that have the most usage to spend before their limits reset.
- plan and goal modes, for working out a plan first or describing an outcome to reach.
- a tasks board where starting a task opens an agent thread.
- the mac notch shows what your agents are doing, and you can approve a request from it.
- optional add-ons: bots with their own memory and schedules, a local design canvas, voice mode and claude cloud sessions. they are off until you turn them on.
- t3 code's analytics, relay tracing and mobile crash reports are switched off.

the [feature guide](./docs/features.md) covers the rest, with screenshots.

## platforms

| platform                | status                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------- |
| mac                     | ready. apple silicon, macos 13 or later                                                        |
| web, from any computer  | ready. pair a browser with the machine running Matter                                          |
| iphone and ipad         | preview. [build it yourself](./docs/build-from-source.md#iphone-and-ipad) with a mac and xcode |
| android, windows, linux | not yet                                                                                        |

## install

the homebrew line above is the easiest way. you can also take the dmg from [releases](https://github.com/current/matter/releases). either way, new versions arrive through the app's update button.

Matter is signed with its own certificate and is not notarized by apple. homebrew clears the quarantine flag for you. with the dmg, clear it yourself before the first launch:

```bash
xattr -dr com.apple.quarantine /Applications/Matter.app
```

coming from t3 code? the welcome page can copy your projects, chats and settings into Matter. t3 code keeps its own.

you also need at least one coding agent installed and signed in. to run Matter from a checkout, see [building from source](./docs/build-from-source.md).

## more

- [guides](./docs/README.md): getting started, accounts, bots, artifacts and using Matter from your phone. below them are the docs inherited from t3 code, which still use its name.
- [contributing](./CONTRIBUTING.md) and [issues](https://github.com/current/matter/issues)
- [reporting a security problem](./.github/SECURITY.md)

## license and credits

[mit](./LICENSE). most of this code is t3 code, by T3 Tools, Inc. and its contributors. the design canvas is ported from [synara](https://github.com/Emanuele-web04/synara), and the ai status row and one streaming text style are adapted from [rareui](https://rareui.com). third-party notices are in [matter/NOTICE](./matter/NOTICE), [third-party-licenses.config.json](./third-party-licenses.config.json) and settings → about → legal in the app.

Matter is maintained by [Christopher Dahl](https://christopherdahl.com/about). it is not affiliated with or endorsed by T3 Tools, Inc., and the mit license does not cover their trademarks or branding ([TRADEMARK.md](./TRADEMARK.md)).
