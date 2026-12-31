# FAQ

## What do I pay for?

Matter is free. Use your existing Claude Code subscription or another [provider account](./install.md#providers). Matter Connect includes [three host machines](./remote-access.md#connect-more-than-3-machines). A phone or browser controls a host and doesn't count toward this limit.

## Can I add a bunch of accounts for one provider?

Add separate work and personal accounts for [Codex](./providers-codex.md#use-multiple-accounts) or [Claude](./providers-claude.md#multiple-accounts-and-presets). **Settings → Usage limits → Switch to an account with usage left** moves work to another of your accounts when one runs out, and you can leave accounts out of it. Matter can also [show pooled limits](./usage.md#connect-a-cliproxyapi-hub). Check your provider's terms before you add several accounts to get around its limits.

## Can I use local models or an API key?

See [Claude routers](./providers-claude.md#openrouter-and-local-routers) and [text generation](./text-generation.md) for titles and summaries. Chat requires a configured agent.

## Where does my code go?

Your host runs the agent, which sends context to its provider. [Matter Connect](./remote-access.md) routes remote sessions through a Cloudflare tunnel when a direct route isn't available. Matter collects no usage data, crash reports or connection traces. See [Privacy](./telemetry.md).

## Why is my provider missing?

Check the CLI and sign-in on the host. Set its [Command](./install.md#providers) if the server uses a different `PATH`. For connection failures check [environment diagnostics](./t3-connect-troubleshooting.md).

## Which computers and phones does it run on?

The Mac app is ready for Apple silicon. Any computer can use Matter in a browser once you pair it. There are no Windows, Linux or Android apps yet, but a Linux machine can run the Matter server from a checkout. See [Install](./install.md).

## Open source licenses

Open **Settings → About → Legal → Open source licenses → View licenses** or **Settings → About Matter → Open source licenses** on mobile. The [MIT license](https://github.com/current/matter/blob/main/LICENSE) covers source code only. For names and logos see [TRADEMARK.md](https://github.com/current/matter/blob/main/TRADEMARK.md).
