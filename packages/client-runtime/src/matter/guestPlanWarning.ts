import type { ServerProvider } from "@t3tools/contracts";

/**
 * Whether a full-access guest would run on a personal subscription, which the plans' terms don't
 * let the owner share. `null` means no warning; `"unknown"` warns because the account can't say.
 */
export type MatterGuestPlanWarning =
  | { readonly kind: "personal"; readonly plan: "claude" | "chatgpt" | "google" }
  | { readonly kind: "unknown" }
  | null;

const squash = (value: string | undefined) => value?.toLowerCase().replace(/[\s_-]+/g, "") ?? "";

/** Accounts billed per use or by an organization, never a person's own plan. */
const NOT_PERSONAL_TYPES = new Set([
  "apikey",
  "api",
  "anthropicapikey",
  "bedrock",
  "amazonbedrock",
  "gcp",
  "vertex",
  "customendpoint",
  "geminiapikey",
  "agentplatform",
  "oauthbusiness",
]);

const ORGANIZATION_PLAN = /team|enterprise|business|edu|organization/;

export function matterGuestPlanWarning(
  provider: Pick<ServerProvider, "driver" | "auth"> | undefined,
): MatterGuestPlanWarning {
  if (provider === undefined || provider.auth.status !== "authenticated")
    return { kind: "unknown" };
  const { auth } = provider;
  const type = squash(auth.type);
  const label = squash(auth.label);
  if (auth.endpoint !== undefined || NOT_PERSONAL_TYPES.has(type)) return null;
  if (ORGANIZATION_PLAN.test(type) || ORGANIZATION_PLAN.test(label)) return null;
  // Antigravity's own Google sign-in is the consumer plan (free, Google AI Pro or Ultra).
  if (type === "oauthpersonal") return { kind: "personal", plan: "google" };
  // Codex reports `chatgpt` and names the plan in its label once usage has been read.
  if (type === "chatgpt") {
    return /free|go|plus|pro/.test(label.replace(/^chatgpt|subscription$/g, ""))
      ? { kind: "personal", plan: "chatgpt" }
      : { kind: "unknown" };
  }
  // Claude reports its subscription type itself: free, pro, max and their spellings.
  if (provider.driver === "claudeAgent" && /free|pro|max|ultra/.test(type)) {
    return { kind: "personal", plan: "claude" };
  }
  return { kind: "unknown" };
}
