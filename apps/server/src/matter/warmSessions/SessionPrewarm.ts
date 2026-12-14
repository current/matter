import type { MatterSessionPrewarmInput, ThreadId } from "@t3tools/contracts";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ProjectionStore from "../../orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as RuntimePolicy from "../../orchestration-v2/RuntimePolicy.ts";
import * as HostResources from "../../resourceTelemetry/HostResources.ts";
import { planPrewarm } from "./prewarmPlan.ts";

/** Repeated typing in one chat warms it once in this window. */
const PREWARM_COOLDOWN_MS = 60 * 1000;
/** Each prewarm spawns a CLI and its MCP servers; a burst across chats opens at most this many. */
const MAX_PREWARMS_IN_FLIGHT = 2;

export class SessionPrewarm extends Context.Service<
  SessionPrewarm,
  {
    /**
     * Opens the thread's provider session and process in the background, as its next send would,
     * so that send attaches to a warm one. Never starts a turn; a no-op where nothing would warm.
     */
    readonly prewarm: (input: MatterSessionPrewarmInput) => Effect.Effect<void>;
  }
>()("t3/matter/warmSessions/SessionPrewarm") {}

const make = Effect.gen(function* () {
  const projectionStore = yield* ProjectionStore.ProjectionStoreV2;
  const providerSessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const runtimePolicy = yield* RuntimePolicy.RuntimePolicyV2;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const hostResources = yield* Effect.serviceOption(HostResources.HostResources);
  const scope = yield* Effect.scope;
  const lastPrewarmMs = new Map<ThreadId, number>();
  let inFlight = 0;

  const warm = Effect.fn("SessionPrewarm.warm")(function* (request: MatterSessionPrewarmInput) {
    const threadId = request.threadId;
    const records = yield* projectionStore.getThreadRecords(threadId, [
      "runs",
      "providerThreads",
      "providerSessions",
      "providerTurns",
    ]);
    const providers = yield* providerRegistry.getProviders;
    const nowMs = yield* Clock.currentTimeMillis;
    const plan = planPrewarm({
      records,
      request,
      accountUsable: (selection) => {
        const provider = providers.find(
          (candidate) => candidate.instanceId === selection.instanceId,
        );
        return (
          provider !== undefined &&
          provider.enabled &&
          provider.auth.status !== "unauthenticated" &&
          !exhaustedUsageWindow(provider, nowMs, selection.model)
        );
      },
    });
    if (plan.kind === "skip") return;
    // A live session is warm already, or a turn is using it.
    if (yield* providerSessions.isLive(plan.providerSessionId)) return;
    const thread = { ...records.thread, interactionMode: plan.interactionMode };
    const policy = yield* runtimePolicy.resolve({ thread, modelSelection: plan.modelSelection });
    const session = yield* providerSessions.open({
      threadId,
      providerSessionId: plan.providerSessionId,
      modelSelection: plan.modelSelection,
      runtimePolicy: policy,
      expectedDriver: plan.driver,
      ...(plan.resumeFromSession === undefined
        ? {}
        : { resumeFromSession: plan.resumeFromSession }),
      initialNativeThreadId: plan.nativeThreadId,
      ...(plan.providerThread.nativeMetadata?.itemIdentityVersion === undefined
        ? {}
        : {
            initialProviderItemIdentityVersion:
              plan.providerThread.nativeMetadata.itemIdentityVersion,
          }),
    });
    if (session.prewarmThread === undefined) return;
    const loaded = yield* session.resumeThread({
      providerThread: plan.providerThread,
      threadId,
      modelSelection: plan.modelSelection,
      runtimePolicy: policy,
    });
    yield* session.prewarmThread({
      appThread: thread,
      threadId,
      providerThread: loaded,
      providerTurnOrdinal: plan.providerTurnCount + 1,
      nativeThreadHasTurns: true,
      modelSelection: plan.modelSelection,
      runtimePolicy: policy,
    });
  });

  const prewarm = Effect.fn("SessionPrewarm.prewarm")(function* (
    request: MatterSessionPrewarmInput,
  ) {
    if (inFlight >= MAX_PREWARMS_IN_FLIGHT) return;
    const nowMs = yield* Clock.currentTimeMillis;
    const last = lastPrewarmMs.get(request.threadId);
    if (last !== undefined && nowMs - last < PREWARM_COOLDOWN_MS) return;
    // A speculative process is only worth its memory while the host has memory to spare.
    if (
      Option.isSome(hostResources) &&
      (yield* hostResources.value.readPressure).memory !== "none"
    ) {
      return;
    }
    if (inFlight >= MAX_PREWARMS_IN_FLIGHT) return;
    inFlight++;
    lastPrewarmMs.set(request.threadId, nowMs);
    for (const [id, at] of lastPrewarmMs) {
      if (nowMs - at >= PREWARM_COOLDOWN_MS) lastPrewarmMs.delete(id);
    }
    yield* warm(request).pipe(
      Effect.catchCause((cause) =>
        Effect.logDebug("matter.session-prewarm.failed", { threadId: request.threadId, cause }),
      ),
      Effect.ensuring(Effect.sync(() => inFlight--)),
      Effect.forkIn(scope),
    );
  });

  return SessionPrewarm.of({ prewarm });
});

export const layer = Layer.effect(SessionPrewarm, make);
