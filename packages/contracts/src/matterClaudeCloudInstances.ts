import { ProviderDriverKind, ProviderInstanceId } from "./providerInstance.ts";

/** The provider that runs a thread in a Claude Cloud session. */
export const CLAUDE_CLOUD_DRIVER_KIND = ProviderDriverKind.make("claudeCloud");

/** Claude Code runs the thread, on this machine or in the cloud, so its turns can do the same. */
export const isClaudeCodeDriver = (driver: string | null | undefined): boolean =>
  driver === "claudeAgent" || driver === CLAUDE_CLOUD_DRIVER_KIND;

const DEFAULT_ACCOUNT = "claudeAgent";
const PREFIX = "claudeCloud";

/**
 * The host runs a cloud instance beside each Claude account while the add-on is on, and never saves
 * it: `claudeCloud` for the default account, `claudeCloud-<account>` for the others.
 */
export const claudeCloudInstanceId = (account: string): ProviderInstanceId =>
  ProviderInstanceId.make(account === DEFAULT_ACCOUNT ? PREFIX : `${PREFIX}-${account}`);

/** The Claude account a cloud instance signs in with, or undefined for any other instance. */
export const claudeCloudAccountInstanceId = (
  instanceId: ProviderInstanceId,
): ProviderInstanceId | undefined => {
  if (instanceId === PREFIX) return ProviderInstanceId.make(DEFAULT_ACCOUNT);
  return instanceId.startsWith(`${PREFIX}-`)
    ? ProviderInstanceId.make(instanceId.slice(PREFIX.length + 1))
    : undefined;
};
