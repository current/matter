import type {
  MatterSessionPrewarmInput,
  ModelSelection,
  OrchestrationV2AppThread,
  OrchestrationV2ProviderSession,
  OrchestrationV2ProviderThread,
  OrchestrationV2ProviderTurn,
  OrchestrationV2Run,
  ProviderDriverKind,
  ProviderInteractionMode,
  ProviderSessionId,
} from "@t3tools/contracts";

import { WARM_DRIVERS } from "./warmSessionPolicy.ts";

const WORKING_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);
// Turn start recovers these with a fresh session or an abandoned-turn repair; a prewarm must not.
const RECOVERING_RUN_STATUSES: ReadonlySet<string> = new Set(["failed", "interrupted"]);
const OPEN_TURN_STATUSES: ReadonlySet<string> = new Set(["pending", "running"]);

type PrewarmProviderThread = Pick<
  OrchestrationV2ProviderThread,
  | "id"
  | "providerSessionId"
  | "providerInstanceId"
  | "nativeThreadRef"
  | "status"
  | "nativeMetadata"
>;

export interface PrewarmRecords<
  PT extends PrewarmProviderThread,
  S extends Pick<OrchestrationV2ProviderSession, "id">,
> {
  readonly thread: Pick<
    OrchestrationV2AppThread,
    "archivedAt" | "deletedAt" | "activeProviderThreadId" | "modelSelection" | "interactionMode"
  >;
  readonly runs: ReadonlyArray<Pick<OrchestrationV2Run, "status" | "ordinal">>;
  readonly providerThreads: ReadonlyArray<PT>;
  readonly providerSessions: ReadonlyArray<S>;
  readonly providerTurns: ReadonlyArray<
    Pick<OrchestrationV2ProviderTurn, "providerThreadId" | "status">
  >;
}

export type PrewarmPlan<PT, S> =
  | { readonly kind: "skip"; readonly reason: string }
  | {
      readonly kind: "open";
      readonly providerThread: PT;
      readonly providerSessionId: ProviderSessionId;
      readonly driver: ProviderDriverKind;
      readonly nativeThreadId: string;
      readonly modelSelection: ModelSelection;
      readonly interactionMode: ProviderInteractionMode;
      readonly resumeFromSession: S | undefined;
      readonly providerTurnCount: number;
    };

const skip = (reason: string) => ({ kind: "skip", reason }) as const;

/** Whether the thread's next send would resume a healthy Claude conversation that is worth opening now. */
export function planPrewarm<
  PT extends PrewarmProviderThread,
  S extends Pick<OrchestrationV2ProviderSession, "id">,
>(input: {
  readonly records: PrewarmRecords<PT, S>;
  readonly request: MatterSessionPrewarmInput;
  /** The selected account is enabled, signed in and has usage left for the model. */
  readonly accountUsable: (modelSelection: ModelSelection) => boolean;
}): PrewarmPlan<PT, S> {
  const { records, request } = input;
  const { thread } = records;
  if (thread.archivedAt !== null || thread.deletedAt !== null) return skip("archived");
  if (records.runs.some((run) => WORKING_RUN_STATUSES.has(run.status))) return skip("working");
  const lastRun = records.runs.reduce<(typeof records.runs)[number] | undefined>(
    (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
    undefined,
  );
  if (lastRun !== undefined && RECOVERING_RUN_STATUSES.has(lastRun.status)) {
    return skip("last-run-recovers");
  }
  const providerThread = records.providerThreads.find(
    (candidate) => candidate.id === thread.activeProviderThreadId,
  );
  const nativeThreadRef = providerThread?.nativeThreadRef;
  if (
    providerThread === undefined ||
    providerThread.providerSessionId === null ||
    nativeThreadRef == null ||
    nativeThreadRef.nativeId == null ||
    !WARM_DRIVERS.has(nativeThreadRef.driver)
  ) {
    return skip("no-warm-conversation");
  }
  if (
    providerThread.status === "error" ||
    providerThread.nativeMetadata?.claudeMissingConversationId !== undefined
  ) {
    return skip("lost-conversation");
  }
  const modelSelection = request.modelSelection ?? thread.modelSelection;
  if (modelSelection.instanceId !== providerThread.providerInstanceId) return skip("other-account");
  if (!input.accountUsable(modelSelection)) return skip("account-unusable");
  const providerTurns = records.providerTurns.filter(
    (turn) => turn.providerThreadId === providerThread.id,
  );
  if (providerTurns.length === 0) return skip("no-turns");
  if (providerTurns.some((turn) => OPEN_TURN_STATUSES.has(turn.status))) {
    return skip("abandoned-turn");
  }
  return {
    kind: "open",
    providerThread,
    providerSessionId: providerThread.providerSessionId,
    driver: nativeThreadRef.driver,
    nativeThreadId: nativeThreadRef.nativeId,
    modelSelection,
    interactionMode: request.interactionMode ?? thread.interactionMode,
    resumeFromSession: records.providerSessions.find(
      (session) => session.id === providerThread.providerSessionId,
    ),
    providerTurnCount: providerTurns.length,
  };
}
