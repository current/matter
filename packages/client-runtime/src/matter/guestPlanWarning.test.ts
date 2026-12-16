import type { ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { matterGuestPlanWarning } from "./guestPlanWarning.ts";

const account = (
  driver: string,
  auth: Omit<ServerProvider["auth"], "status">,
): Pick<ServerProvider, "driver" | "auth"> =>
  ({ driver, auth: { status: "authenticated", ...auth } }) as Pick<
    ServerProvider,
    "driver" | "auth"
  >;

describe("matterGuestPlanWarning", () => {
  it("warns on personal Claude, ChatGPT and Google plans", () => {
    for (const type of ["max", "pro", "claude_max_subscription", "free"]) {
      expect(matterGuestPlanWarning(account("claudeAgent", { type }))).toEqual({
        kind: "personal",
        plan: "claude",
      });
    }
    for (const label of ["ChatGPT Plus Subscription", "ChatGPT Pro 200 Subscription"]) {
      expect(matterGuestPlanWarning(account("codex", { type: "chatgpt", label }))).toEqual({
        kind: "personal",
        plan: "chatgpt",
      });
    }
    expect(matterGuestPlanWarning(account("antigravity", { type: "oauth-personal" }))).toEqual({
      kind: "personal",
      plan: "google",
    });
  });

  it("stays quiet on API keys, organization plans and custom endpoints", () => {
    for (const provider of [
      account("claudeAgent", { type: "apiKey" }),
      account("claudeAgent", { type: "team" }),
      account("claudeAgent", { type: "enterprise" }),
      account("claudeAgent", { type: "customEndpoint", endpoint: "https://proxy.example" }),
      account("claudeAgent", { type: "bedrock" }),
      account("codex", { type: "apiKey" }),
      account("codex", { type: "chatgpt", label: "ChatGPT Business Subscription" }),
      account("codex", { type: "chatgpt", label: "ChatGPT Enterprise Subscription" }),
      account("antigravity", { type: "oauth-business" }),
      account("antigravity", { type: "gemini-api-key" }),
      account("kiro", { type: "api_key", label: "Kiro API key" }),
    ]) {
      expect(matterGuestPlanWarning(provider)).toBeNull();
    }
  });

  it("warns when the account can't say which plan it is", () => {
    expect(matterGuestPlanWarning(undefined)).toEqual({ kind: "unknown" });
    expect(
      matterGuestPlanWarning(
        account("codex", { type: "chatgpt", label: "ChatGPT", subscriptionSharing: true }),
      ),
    ).toEqual({ kind: "unknown" });
    expect(matterGuestPlanWarning(account("claudeAgent", {}))).toEqual({ kind: "unknown" });
    expect(matterGuestPlanWarning(account("kiro", { label: "Kiro account" }))).toEqual({
      kind: "unknown",
    });
  });
});
