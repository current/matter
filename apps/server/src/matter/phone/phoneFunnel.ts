import type { PhoneFunnelStatus } from "@t3tools/contracts/matterPhone";

/**
 * The Tailscale Funnel the provider reaches the phone listener through. Matter only ever
 * touches HTTPS port 8443; the tailnet-only serve on 443 belongs to the Matter server itself.
 */
const PHONE_FUNNEL_PORT = 8443;

export type RunTailscale = (
  args: ReadonlyArray<string>,
) => Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }>;

export function funnelArgs(on: boolean, listenerPort: number): ReadonlyArray<string> {
  return on
    ? ["funnel", "--bg", `--https=${PHONE_FUNNEL_PORT}`, `http://127.0.0.1:${listenerPort}`]
    : ["funnel", `--https=${PHONE_FUNNEL_PORT}`, "off"];
}

/** Reads `tailscale status --json` and `tailscale serve status --json`. */
export async function readFunnelStatus(run: RunTailscale): Promise<PhoneFunnelStatus> {
  const status = await run(["status", "--json"]).catch(() => null);
  if (!status || status.code !== 0)
    return {
      available: false,
      on: false,
      url: null,
      detail: "Tailscale isn't running on this machine.",
    };
  let dnsName = "";
  try {
    const parsed = JSON.parse(status.stdout) as { Self?: { DNSName?: string } };
    dnsName = (parsed.Self?.DNSName ?? "").replace(/\.$/, "");
  } catch {
    dnsName = "";
  }
  if (!dnsName)
    return { available: false, on: false, url: null, detail: "Tailscale isn't signed in." };
  const hostPort = `${dnsName}:${PHONE_FUNNEL_PORT}`;
  const url = `https://${hostPort}`;
  const serve = await run(["serve", "status", "--json"]).catch(() => null);
  let on = false;
  if (serve && serve.code === 0 && serve.stdout.trim()) {
    try {
      const parsed = JSON.parse(serve.stdout) as { AllowFunnel?: Record<string, boolean> };
      on = parsed.AllowFunnel?.[hostPort] === true;
    } catch {
      on = false;
    }
  }
  return { available: true, on, url };
}
