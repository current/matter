import { describe, expect, it } from "@effect/vitest";
import { ProviderSessionId, ProviderThreadId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";

import { planPrewarm, type PrewarmRecords } from "./prewarmPlan.ts";

const instanceId = ProviderInstanceId.make("claudeAgent");
const providerThreadId = ProviderThreadId.make("provider-thread");
type Thread = Pick<
  OrchestrationV2ProviderThread,
  | "id"
  | "providerSessionId"
  | "providerInstanceId"
  | "nativeThreadRef"
  | "status"
  | "nativeMetadata"
>;
const providerThread: Thread = {
  id: providerThreadId,
  providerSessionId: ProviderSessionId.make("provider-session"),
  providerInstanceId: instanceId,
  nativeThreadRef: {
    driver: ProviderDriverKind.make("claudeAgent"),
    nativeId: "native",
    strength: "strong",
  },
  status: "idle",
  nativeMetadata: null,
};
const records = (
  change: Partial<PrewarmRecords<Thread, { readonly id: ProviderSessionId }>> = {},
  thread: Partial<Thread> = {},
): PrewarmRecords<Thread, { readonly id: ProviderSessionId }> => ({
  thread: {
    archivedAt: null,
    deletedAt: null,
    activeProviderThreadId: providerThreadId,
    modelSelection: { instanceId, model: "claude-opus-5-5" },
    interactionMode: "default",
  },
  latestStatus: "completed",
  working: 0,
  providerThreads: [{ ...providerThread, ...thread }],
  providerSessions: [],
  turnCount: 1,
  openTurn: 0,
  ...change,
});
const plan = (
  input: PrewarmRecords<Thread, { readonly id: ProviderSessionId }>,
  request: Partial<Parameters<typeof planPrewarm>[0]["request"]> = {},
  accountUsable = true,
) =>
  planPrewarm({
    records: input,
    request: { threadId: ThreadId.make("thread"), ...request },
    accountUsable: () => accountUsable,
  });

describe("planPrewarm", () => {
  it("opens a healthy Claude conversation with the composer's mode", () => {
    const result = plan(records(), { interactionMode: "plan" });
    expect(result.kind).toBe("open");
    expect(result.kind === "open" && result.interactionMode).toBe("plan");
  });

  it("leaves recovery, running work and unusable accounts to turn start", () => {
    const reasons = [
      plan(records({ working: 1 })),
      plan(records({ latestStatus: "failed" })),
      plan(records({ latestStatus: "interrupted" })),
      plan(records({ openTurn: 1 })),
      plan(records({ turnCount: 0 })),
      plan(records({}, { status: "error" })),
      plan(records({}, { nativeMetadata: { claudeMissingConversationId: "native" } })),
      plan(
        records(
          {},
          {
            nativeThreadRef: {
              driver: ProviderDriverKind.make("codex"),
              nativeId: "native",
              strength: "strong",
            },
          },
        ),
      ),
      plan(records(), {
        modelSelection: { instanceId: ProviderInstanceId.make("claude-alt"), model: "m" },
      }),
      plan(records(), {}, false),
    ].map((result) => (result.kind === "skip" ? result.reason : "open"));
    expect(reasons).toEqual([
      "working",
      "last-run-recovers",
      "last-run-recovers",
      "abandoned-turn",
      "no-turns",
      "lost-conversation",
      "lost-conversation",
      "no-warm-conversation",
      "other-account",
      "account-unusable",
    ]);
  });
});
