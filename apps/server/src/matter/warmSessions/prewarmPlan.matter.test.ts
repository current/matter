import { describe, expect, it } from "@effect/vitest";
import {
  type OrchestrationV2ProviderThread,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ThreadId,
} from "@t3tools/contracts";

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
  runs: [{ status: "completed", ordinal: 1 }],
  providerThreads: [{ ...providerThread, ...thread }],
  providerSessions: [],
  providerTurns: [{ providerThreadId, status: "completed" }],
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
      plan(records({ runs: [{ status: "running", ordinal: 2 }] })),
      plan(records({ runs: [{ status: "failed", ordinal: 2 }] })),
      plan(records({ runs: [{ status: "interrupted", ordinal: 2 }] })),
      plan(records({ providerTurns: [{ providerThreadId, status: "running" }] })),
      plan(records({ providerTurns: [] })),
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
