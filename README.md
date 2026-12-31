<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./matter/readme/matter-mark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./matter/readme/matter-mark-light.svg" />
    <img src="./matter/readme/matter-mark-dark.svg" width="46" height="50" alt="Matter" />
  </picture>
</p>

<h1 align="center">Matter</h1>

<p align="center">
<<<<<<< refs/up/ours
  a mac app for running claude code, codex, grok build and your other coding agents<br />
  side by side, on the subscriptions you already pay for.
||||||| refs/up/base
  <a href="https://t3.codes/download"><strong>Download</strong></a> ·
  <a href="https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824">iOS</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.t3tools.t3code">Android</a> ·
  <a href="https://app.t3.codes">Web</a> ·
  <a href="./docs/README.md">Docs</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
=======
  <a href="https://t3.codes/download"><strong>Download</strong></a> ·
  <a href="https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824">iOS</a> ·
  <a href="https://play.google.com/store/apps/details?id=com.t3tools.t3code">Android</a> ·
  <a href="https://app.t3.codes">Web</a> ·
  <a href="./docs/user/README.md">Docs</a> ·
  <a href="https://discord.gg/jn4EGJjrvv">Discord</a>
>>>>>>> refs/up/theirs
</p>

<<<<<<< refs/up/ours
<p align="center"><a href="https://matter.pm">matter.pm</a></p>
||||||| refs/up/base
<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="T3 Code on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

It works with Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, and any [ACP](./docs/user/providers-acp.md) agent. If an agent is set up on your computer, T3 Code can control it.

## What you get

- **Your subscriptions.** T3 Code does not resell tokens. It drives the agents you are already signed in to.
- **Every agent in one place.** Change models in the middle of a thread. Let Claude hand a task to Codex.
- **Desktop, web, and phone.** One server, and every client shows the same threads. There are apps for iOS and Android.
- **Remote ready.** Run agents on any machine. Connect over your local network, Tailscale, or [T3 Connect](./docs/user/remote-access.md).
- **Git built in.** Each thread can work in its own worktree. Review the diff, then commit, push, and open a pull request with one button.
- **Fast.** Performance is a feature here. We measure it, and we treat a dropped frame as a bug.
- **Open.** Source code is MIT licensed. If you don't like something, fork it under your own branding (see [Trademarks and forks](#trademarks-and-forks)).

## Install

### Desktop app

[Download T3 Code](https://t3.codes/download) for macOS, Windows, or Linux. You can also use a package manager:

| Platform       | Command                                                              |
| -------------- | -------------------------------------------------------------------- |
| macOS          | `brew install --cask t3-code`                                        |
| Windows        | `winget install T3Tools.T3Code` or `scoop install extras/t3code`     |
| Arch Linux     | `yay -S t3code-bin`                                                  |
| Nix            | `nix profile add github:NixOS/nixpkgs/nixos-unstable#t3code`         |
| Debian, Ubuntu | `.deb` from [Releases](https://github.com/pingdotgg/t3code/releases) |

If you haven't added the Extras bucket, run `scoop bucket add extras` before installing with Scoop.

### Command line

This installs the `t3` command. Run `t3` to start the server and open the web app.
=======
<p align="center">
  <a href="https://t3.codes">
    <img src="./.github/readme/hero.webp" width="100%" alt="T3 Code on desktop with a finished Claude thread, next to the phone app asking to approve a command from Codex" />
  </a>
</p>

T3 Code runs the coding agents on your machine and gives them one fast interface. Start a thread at your desk, then approve the next step from your phone.

Use your existing agent subscription or API key. T3 Code is free and open source.

## Install

### Desktop app

[Download T3 Code](https://t3.codes/download) for macOS, Windows, or Linux. See [package managers, WSL and AppImage](./docs/user/install.md#desktop-app).

### Command line

This installs the `t3` command. Run `t3` to start the server and open the web app.
>>>>>>> refs/up/theirs

```bash
brew install --cask current/tap/matter
```

https://github.com/user-attachments/assets/3fe2f0cd-c7bb-4320-b3a9-657061867bdb

Matter drives the agents installed on your machine through their own sign-ins: claude code, codex, grok build, opencode, antigravity, kiro, pi, muse code, fx and any [acp](./docs/user/providers-acp.md) agent.

## what it does

- the sidebar starts with the threads waiting on you, and `cmd+shift+u` jumps to the next one.
- subagents spread across every account you've signed in to, starting with the ones that have the most usage to spend before their limits reset.
- plan and goal modes, for working out a plan first or describing an outcome to reach.
- a tasks board where starting a task opens an agent thread.
- the mac notch shows what your agents are doing, and you can approve a request from it.
- optional add-ons: bots with their own memory and schedules, a local design canvas, voice mode and claude cloud sessions. they are off until you turn them on.
- Matter sends no analytics or crash reports.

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

you also need at least one coding agent installed and signed in. to run Matter from a checkout, see [building from source](./docs/build-from-source.md).

## more

- [guides](./docs/README.md): getting started, accounts, bots, artifacts and using Matter from your phone.
- [contributing](./CONTRIBUTING.md) and [issues](https://github.com/current/matter/issues)
- [reporting a security problem](./.github/SECURITY.md)

## license and credits

<<<<<<< refs/up/ours
Matter is made by [Christopher Dahl](https://christopherdahl.com/about) and released under the [mit license](./LICENSE). the design canvas is ported from [synara](https://github.com/Emanuele-web04/synara). the ai status row and one streaming text style are adapted from [rareui](https://rareui.com) and keep its own license. every third-party notice is in [matter/NOTICE](./matter/NOTICE), [third-party-licenses.config.json](./third-party-licenses.config.json) and settings → about → legal in the app.

<sub>Matter is an unofficial fork of <a href="https://github.com/pingdotgg/t3code">t3 code</a> and is not affiliated with or endorsed by its makers. see the <a href="./TRADEMARK.md">trademark policy</a>.</sub>
||||||| refs/up/base
T3 Code needs one agent that is installed and signed in. For example, install [Claude Code](https://claude.com/product/claude-code) and run `claude auth login`, or install [Codex CLI](https://developers.openai.com/codex/cli) and run `codex login`.

[Provider setup](./docs/user/install.md#providers) has the steps for each agent. [Install T3 Code](./docs/user/install.md) covers nightly builds, AppImage, WSL, and NixOS.

## "Wait, what are you selling me?"

Nothing. We built T3 Code because we wanted the best possible development experience with agents. We were inspired by existing solutions like the Codex desktop app, Conductor, Claude Desktop and Cursor Glass, but none met our bar.

We wanted something performant, remote-ready, and truly open. If we ever go the wrong direction, we want you to have everything you need to fork the source code and build the tool that you want, under your own name and branding.

## Documentation

- [Install and first run](./docs/user/install.md)
- [Remote access from a phone or another machine](./docs/user/remote-access.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [Connect outside agents over MCP](./docs/user/outside-agents.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list.

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/pingdotgg/t3code/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
=======
On the machine with your code, choose **Set up** on the Welcome page or open [Settings → Providers](./docs/user/install.md#providers). Sign in to one agent, open a folder and start a [new thread](./docs/user/thread-sidebar.md).

## Documentation

[All user guides](./docs/user/README.md#documentation-index) · [Permissions](./docs/user/permission-modes.md) · [Source control](./docs/user/source-control.md) · [Outside agents](./docs/user/outside-agents.md) · [FAQ](./docs/user/faq.md) · [Contributor docs](./docs/README.md#working-on-t3-code)

## Contributing

We have limited review capacity. Small, focused fixes are the most likely to be merged. Features need an approved discussion first.

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you report a bug or open a pull request.
- Put feature requests in [Ideas](https://github.com/pingdotgg/t3code/discussions/categories/ideas).
- Build from source with the [development runbook](./docs/operations/00_development.md#first-checkout). The [architecture overview](./docs/internals/01_architecture.md) explains how it works.
- Get help in [Discord](https://discord.gg/jn4EGJjrvv).

## License

The source code in this repository is licensed under the [MIT License](./LICENSE).

## Trademarks and forks

The MIT license applies **only to the source code**. It does not grant any rights to T3 Tools, Inc.'s trademarks, branding, or trade dress, including the **T3 Code** name, wordmark, logos, and application icons.

If you fork, redistribute, or build on T3 Code's source code:

- **Use your own branding.** Replace the T3 Code name, wordmark, logos, and application icons in any public fork, redistributed build, website, package, or app store listing.
- **Be explicitly clear that your project is unofficial.** Do not use the T3 Code name, wordmark, logo, or branding in your own projects without making it unmistakably clear that your project is unofficial and not affiliated with or endorsed by T3 Tools, Inc.

Using our name, wordmark, logo, or branding in a way that suggests official status or affiliation is trademark infringement and unlawful. **Any project indicating or implying that it is an official version of T3 Code when it is not will be pursued to the full extent of the law.**

See [TRADEMARK.md](./TRADEMARK.md) for the full trademark and branding policy.
>>>>>>> refs/up/theirs
