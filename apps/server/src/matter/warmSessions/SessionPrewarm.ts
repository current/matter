import type { ThreadId } from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CLAUDE_PROVIDER } from "../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as RuntimePolicy from "../../orchestration-v2/RuntimePolicy.ts";

/** Repeated focus or typing in one chat warms it once in this window. */
const PREWARM_COOLDOWN_MS = 60 * 1000;
const WORKING_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
]);

export class SessionPrewarm extends Context.Service<
  SessionPrewarm,
  {
    /**
     * Opens the thread's provider session and process in the background, as its next send would,
     * so that send attaches to a warm one. Never starts a turn; a no-op where nothing would warm.
     */
    readonly prewarm: (threadId: ThreadId) => Effect.Effect<void>;
  }
>()("t3/matter/warmSessions/SessionPrewarm") {}

const make = Effect.gen(function* () {
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const runtimePolicy = yield* RuntimePolicy.RuntimePolicyV2;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const scope = yield* Effect.scope;
  const lastPrewarmMs = new Map<ThreadId, number>();

  const warm = Effect.fn("SessionPrewarm.warm")(function* (threadId: ThreadId) {
    const records = yield* projectionStore.getThreadRecords(threadId, [
      "runs",
      "providerThreads",
      "providerSessions",
      "providerTurns",
    ]);
    const { thread } = records;
    if (thread.archivedAt !== null || thread.deletedAt !== null) return;
    if (records.runs.some((run) => WORKING_RUN_STATUSES.has(run.status))) return;
    const providerThread = records.providerThreads.find(
      (candidate) => candidate.id === thread.activeProviderThreadId,
    );
    // Only a healthy conversation the next send resumes as is; recovery paths stay with turn start.
    // Claude is the one driver whose turns pay a process start, so only it opens ahead.
    if (
      providerThread === undefined ||
      providerThread.nativeThreadRef?.driver !== CLAUDE_PROVIDER ||
      providerThread.providerSessionId === null ||
      providerThread.nativeThreadRef == null ||
      providerThread.nativeThreadRef.nativeId == null ||
      providerThread.status === "error" ||
      providerThread.nativeMetadata?.claudeMissingConversationId !== undefined ||
      providerThread.providerInstanceId !== thread.modelSelection.instanceId
    ) {
      return;
    }
    const providerSessionId = providerThread.providerSessionId;
    const provider = (yield* providerRegistry.getProviders).find(
      (candidate) => candidate.instanceId === thread.modelSelection.instanceId,
    );
    if (
      provider === undefined ||
      !provider.enabled ||
      provider.auth.status === "unauthenticated" ||
      exhaustedUsageWindow(provider, yield* Clock.currentTimeMillis, thread.modelSelection.model)
    ) {
      return;
    }
    const providerTurns = records.providerTurns.filter(
      (turn) => turn.providerThreadId === providerThread.id,
    );
    if (providerTurns.length === 0) return;
    const policy = yield* runtimePolicy.resolve({
      thread,
      modelSelection: thread.modelSelection,
    });
    const resumeFromSession = records.providerSessions.find(
      (session) => session.id === providerSessionId,
    );
    const session = yield* providerSessions.open({
      threadId,
      providerSessionId,
      modelSelection: thread.modelSelection,
      runtimePolicy: policy,
      expectedDriver: providerThread.nativeThreadRef.driver,
      ...(resumeFromSession === undefined ? {} : { resumeFromSession }),
      initialNativeThreadId: providerThread.nativeThreadRef.nativeId,
      ...(providerThread.nativeMetadata?.itemIdentityVersion === undefined
        ? {}
        : {
            initialProviderItemIdentityVersion: providerThread.nativeMetadata.itemIdentityVersion,
          }),
    });
    if (session.prewarmThread === undefined) return;
    const loaded = yield* session.resumeThread({
      providerThread,
      threadId,
      modelSelection: thread.modelSelection,
      runtimePolicy: policy,
    });
    yield* session.prewarmThread({
      appThread: thread,
      threadId,
      providerThread: loaded,
      providerTurnOrdinal: providerTurns.length + 1,
      nativeThreadHasTurns: true,
      modelSelection: thread.modelSelection,
      runtimePolicy: policy,
    });
  });

  const prewarm = Effect.fn("SessionPrewarm.prewarm")(function* (threadId: ThreadId) {
    const nowMs = yield* Clock.currentTimeMillis;
    const last = lastPrewarmMs.get(threadId);
    if (last !== undefined && nowMs - last < PREWARM_COOLDOWN_MS) return;
    lastPrewarmMs.set(threadId, nowMs);
    for (const [id, at] of lastPrewarmMs) {
      if (nowMs - at >= PREWARM_COOLDOWN_MS) lastPrewarmMs.delete(id);
    }
    yield* warm(threadId).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("matter.session-prewarm.failed", { threadId, cause }),
      ),
      Effect.forkIn(scope),
    );
  });

  return SessionPrewarm.of({ prewarm });
});

export const layer = Layer.effect(SessionPrewarm, make);
