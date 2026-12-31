# FAQ

<<<<<<< refs/up/ours
## Is Matter a harness?
||||||| refs/up/base
## Is T3 Code a harness?
=======
## What do I pay for?
>>>>>>> refs/up/theirs

<<<<<<< refs/up/ours
No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. Matter drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers). (Longer read: [What is a harness?](https://t3.gg/blog/post/what-is-a-harness))

## Why use Matter instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `t3 up` on any box and drive it from anywhere.
- **Native mobile app**: Approve steps, review PRs, and steer threads from iOS and Android.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use Matter with my Claude Code subscription?

Yes.

## How much does Matter cost?

Nothing. You pay your own model/agent providers. Matter Connect is free for up to 3 connected host machines per account (phones and browsers don't count). You can also self-host or use LAN/Tailscale.

## Can I fork or redistribute Matter?

Yes, for the source code. The [MIT License](https://github.com/current/matter/blob/main/LICENSE) covers source code only, not upstream Matter's trademarks, name, wordmark, logos, or icons. See [TRADEMARK.md](https://github.com/current/matter/blob/main/TRADEMARK.md).

## Can I connect more than 3 machines with Matter Connect?

Not through Matter Connect: 3 is the limit per account. Machines you reach over your LAN or Tailscale don't count, so [pair the others directly](./remote-access.md#pair-over-a-lan-or-private-network).

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in Matter drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update Matter](./updating.md) on the machine running your agents.

## How do I use Matter remotely?

Your agents run wherever the Matter server runs (desktop, server, or VPS). Run `t3 up` on that machine and connect via Matter Connect, LAN, or Tailscale. See [Remote access](./remote-access.md).

## How do I use Matter on my phone?

See [Mobile app](./install.md#phone-and-tablet) to build the iPhone and iPad app or use the web app, then connect it to your computer with Matter Connect or a pairing link. The phone is a remote control: your host computer runs the agents and must stay on. See [Remote access](./remote-access.md).

## Why does Matter Connect keep disconnecting?

Open **Settings → Environments**, select the machine, and choose **Details**—the first failed check identifies the cause. See [Matter Connect troubleshooting](./t3-connect-troubleshooting.md). Tailscale also works great as a direct fallback.

## Will I get banned for using my subscription?

No. Matter stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.
||||||| refs/up/base
No. A harness turns an LLM into an agent (tools, execution loop, and results)—like Claude Code's Agent SDK or Codex App Server. T3 Code drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers). (Longer read: [What is a harness?](https://t3.gg/blog/post/what-is-a-harness))

## Why use T3 Code instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `t3 up` on any box and drive it from anywhere.
- **Native mobile app**: Approve steps, review PRs, and steer threads from iOS and Android.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use T3 Code with my Claude Code subscription?

Yes.

## How much does T3 Code cost?

Nothing. You pay your own model/agent providers. T3 Connect is free for up to 3 connected host machines per account (phones and browsers don't count). You can also self-host or use LAN/Tailscale.

## Can I fork or redistribute T3 Code?

Yes, for the source code. The [MIT License](https://github.com/pingdotgg/t3code/blob/main/LICENSE) covers source code only—not T3 Code's trademarks, name, wordmark, logos, or icons. Any public fork or build must use its own branding and clearly state that it is unofficial and not affiliated with T3 Tools, Inc. See [TRADEMARK.md](https://github.com/pingdotgg/t3code/blob/main/TRADEMARK.md).

## Can I connect more than 3 machines with T3 Connect?

Yes. Link a paid T3 Chat account from your account menu → **T3 Chat → Link T3 Chat**: T3 Chat Pro raises the limit to 10 machines, and Premier raises it to 100. See [More machines with T3 Chat](./remote-access.md#more-machines-with-t3-chat).

## Why is my Claude 5-hour limit draining so fast?

Since v0.1.7, Claude in T3 Code drains your 5-hour limit at the same rate as Claude Code directly (an earlier Anthropic Agent SDK discrepancy has been resolved). If you still see it, [update T3 Code](./updating.md) on the machine running your agents.

## How do I use T3 Code remotely?

Your agents run wherever the T3 Code server runs (desktop, server, or VPS). Run `t3 up` on that machine and connect via T3 Connect, LAN, Tailscale, or [app.t3.codes](https://app.t3.codes). See [Remote access](./remote-access.md).

## How do I use T3 Code on my phone?

Install the [iOS](https://apps.apple.com/us/app/t3-code-remote-claude-more/id6787819824) or [Android](https://play.google.com/store/apps/details?id=com.t3tools.t3code) app and connect it to your computer with T3 Connect or a pairing link. The phone is a remote control—your host computer runs the agents and must stay on. See [Mobile app](./install.md#mobile-app) and [Remote access](./remote-access.md).

## Why does T3 Connect keep disconnecting?

Open **Settings → Environments**, select the machine, and choose **Details**—the first failed check identifies the cause. See [T3 Connect troubleshooting](./t3-connect-troubleshooting.md). Tailscale also works great as a direct fallback.

## Will I get banned for using my subscription?

No. T3 Code stays within the TOS of Claude Code, Codex, Google Antigravity, Grok Build, and official ACP bindings.
=======
T3 Code is free. Use your existing Claude Code subscription or another [provider account](./install.md#providers). T3 Connect includes [three host machines](./remote-access.md#more-machines-with-t3-chat). A phone or browser controls a host and doesn't count toward this limit.
>>>>>>> refs/up/theirs

## Can I add a bunch of accounts for one provider?

<<<<<<< refs/up/ours
You can add a separate work and personal account ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). **Settings → Threads → Switch to an account with usage left** moves work to another of your accounts when one runs out, and you can leave accounts out of it. Check your provider's terms before you add several accounts to get around its limits.

For larger pools managed elsewhere (for example with [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Matter can show the pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).
||||||| refs/up/base
T3 Code intentionally does not include an automatic multi-account switcher to avoid risking provider TOS bans. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), T3 Code can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).
=======
Add separate work and personal accounts for [Codex](./providers-codex.md#use-multiple-accounts) or [Claude](./providers-claude.md#multiple-accounts-and-presets). T3 Code can [show pooled limits](./usage.md#connect-a-cliproxyapi-hub) but won't rotate accounts for you. Check your provider's terms.
>>>>>>> refs/up/theirs

## Can I use local models or an API key?

See [Claude routers](./providers-claude.md#openrouter-and-local-routers) and [text generation](./text-generation.md) for titles and summaries. Chat requires a configured agent.

<<<<<<< refs/up/ours
## Does Matter support local models?
||||||| refs/up/base
## Does T3 Code support local models?
=======
## Where does my code go?
>>>>>>> refs/up/theirs

<<<<<<< refs/up/ours
No. Matter focuses on frontier coding agents.
||||||| refs/up/base
No. T3 Code focuses on frontier coding agents.
=======
Your host runs the agent, which sends context to its provider. [T3 Connect](./remote-access.md) routes remote sessions through a Cloudflare tunnel when a direct route isn't available. Check [telemetry and mobile diagnostics](./telemetry.md) separately.
>>>>>>> refs/up/theirs

<<<<<<< refs/up/ours
## Does my code go to Matter servers?
||||||| refs/up/base
## Does my code go to T3 servers?
=======
## Why is my provider missing?
>>>>>>> refs/up/theirs

<<<<<<< refs/up/ours
No. Code and prompts go directly from your machine to your chosen provider. With Matter Connect, traffic travels over a Cloudflare tunnel (`cloudflared` on your machine); the relay coordinates the link without proxying your HTTP/WebSocket sessions.
||||||| refs/up/base
No. Code and prompts go directly from your machine to your chosen provider. With T3 Connect, traffic travels over a Cloudflare tunnel (`cloudflared` on your machine); T3's relay coordinates the link without proxying your HTTP/WebSocket sessions.
=======
Check the CLI and sign-in on the host. Set its [Command](./install.md#providers) if the server uses a different `PATH`. For connection failures check [environment diagnostics](./t3-connect-troubleshooting.md).
>>>>>>> refs/up/theirs

<<<<<<< refs/up/ours
Matter collects no usage data, crash reports, or relay connection traces. See [Privacy and diagnostics](./telemetry.md).
||||||| refs/up/base
By default, T3 Code sends usage events with hashed IDs, provider and model names, token counts and timings. A custom model name is replaced by a label. Connection diagnostics are also on. Choose **Off**, **Minimal** or **Full** in **Settings → General → Privacy & telemetry** in the web or desktop app, or set `T3CODE_TELEMETRY_ENABLED=false` or `DO_NOT_TRACK=1` on the host. The mobile app's own crash reports and connection traces have separate switches in **Settings → About T3 Code → Diagnostics**. See [Product usage data](./telemetry.md).
=======
## Open source licenses
>>>>>>> refs/up/theirs

<<<<<<< refs/up/ours
## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS and macOS 26+, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

The Mac app is ready for Apple silicon. Any computer can use Matter in a browser once you pair it. There are no Windows, Linux or Android apps yet, but a Linux machine can run the Matter server from a checkout. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
||||||| refs/up/base
## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS, Android, and macOS 26+ desktop, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `t3` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
=======
Open **Settings → About → Legal → Open source licenses → View licenses** or **Settings → About T3 Code → Open source licenses** on mobile. The [MIT license](https://github.com/pingdotgg/t3code/blob/main/LICENSE) covers source code. Public forks need [their own branding](https://github.com/pingdotgg/t3code/blob/main/TRADEMARK.md).
>>>>>>> refs/up/theirs
