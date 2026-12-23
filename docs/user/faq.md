# FAQ

## Is Matter a harness?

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

Yes. Link a paid Matter Chat account from your account menu → **Matter Chat → Link Matter Chat**: Matter Chat Pro raises the limit to 10 machines, and Premier raises it to 100. See [More machines with Matter Chat](./remote-access.md#more-machines-with-t3-chat).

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

## Can I add a bunch of accounts for one provider?

You can add a separate work and personal account ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). **Settings → Threads → Switch to an account with usage left** moves work to another of your accounts when one runs out, and you can leave accounts out of it. Check your provider's terms before you add several accounts to get around its limits.

For larger pools managed elsewhere (for example with [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Matter can show the pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Matter support local models?

No. Matter focuses on frontier coding agents.

## Does my code go to Matter servers?

No. Code and prompts go directly from your machine to your chosen provider. With Matter Connect, traffic travels over a Cloudflare tunnel (`cloudflared` on your machine); the relay coordinates the link without proxying your HTTP/WebSocket sessions.

Matter collects no usage data, crash reports, or relay connection traces. See [Privacy and diagnostics](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup in **Settings → Worktrees → Cleanup**, or run **Delete now** in **Settings → Maintenance → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes—on-device speech on iOS and macOS 26+, or via a paired environment on web/desktop/mobile. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

The Mac app is ready for Apple silicon. Any computer can use Matter in a browser once you pair it. There are no Windows, Linux or Android apps yet, but a Linux machine can run the Matter server from a checkout. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
