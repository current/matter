import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";

/** The computer this device creates new bots on, when the person chose one. */
export const BOT_DEFAULT_HOST_STORAGE_KEY = "mattr:bots:default-host:v1";

export interface BotHostCandidate {
  readonly environmentId: string;
  /** `resolveEnvironmentMachineKind`: the person's icon choice, else what the server detected. */
  readonly machine: EnvironmentMachineKind;
  /** The descriptor's measured `alwaysOn`; absent on older servers. */
  readonly alwaysOn?: boolean | undefined;
}

/**
 * A computer away from the person that stays on: a cloud machine, or a server measured as
 * always on. Their own laptop, desktop or Mac is never one.
 */
export function isAwayBotHost(host: BotHostCandidate) {
  if (host.alwaysOn === false) return false;
  return host.machine === "cloud" || (host.machine === "server" && host.alwaysOn === true);
}

/** Away hosts, best first: cloud before server, then the order given. */
export function awayBotHosts<T extends BotHostCandidate>(hosts: readonly T[]): T[] {
  return hosts
    .filter(isAwayBotHost)
    .sort((a, b) => Number(b.machine === "cloud") - Number(a.machine === "cloud"));
}

/**
 * Where a new bot goes: the computer the person chose while it can still take bots, else the
 * best away host, else the first host. `hosts` are the connected computers with Matter Bots on
 * that this device may create bots on, in display order.
 */
export function defaultBotHost(
  hosts: readonly BotHostCandidate[],
  saved: string | null | undefined,
): string | null {
  if (saved && hosts.some((host) => host.environmentId === saved)) return saved;
  return awayBotHosts(hosts)[0]?.environmentId ?? hosts[0]?.environmentId ?? null;
}
