import {
  type NodeId,
  type RunId,
  type ThreadId,
  type TurnItemId,
  RuntimeRequestId,
} from "@t3tools/contracts/baseSchemas";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import type { GuestShareCutoff, ThreadGuestShare } from "@t3tools/contracts/guestShare";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2DomainEvent,
  OrchestrationV2Notification,
  OrchestrationV2PlanArtifact,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2ProviderThread,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadHistoryPage,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { PLAN_IMPLEMENTATION_PROMPT_PREFIX } from "@t3tools/shared/matterPlanApproval";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import {
  isBlindItemType,
  pickAttempt,
  pickItem,
  pickMessage,
  pickNode,
  pickPlan,
  pickRequest,
  pickRun,
  pickSubagent,
} from "./blindGuestFields.ts";
import { LIVE_RUN_STATUSES } from "./guestShareCutoff.ts";
import type { OrchestratorV2Shape } from "../../orchestration-v2/Orchestrator.ts";
import type {
  ProjectionRecordField,
  ProjectionRecordFilter,
  ProjectionRecords,
} from "../../orchestration-v2/ProjectionStore.ts";
import { isRestartNoteSource } from "../../orchestration-v2/RestartBackgroundNote.ts";
import { encodeThreadHistoryCursor } from "../../orchestration-v2/threadHistoryPaging.ts";

/** A generated or renamed title can tell the topic, so a blind link's guests never get one. */
export const BLIND_GUEST_TITLE = "Shared chat";

const ITEM_ORDINALS_PER_RUN = 1_000_000;
const ANSWER_MESSAGE_PREFIX = "async-answer:";
const CURSOR_PREFIX = "before:";
const NO_CUTOFF: GuestShareCutoff = {
  runOrdinal: 0,
  openRunIds: [],
  openMessageIds: [],
};

type FailsWith<F, E> = F extends (...args: infer A) => Effect.Effect<infer R, infer _>
  ? (...args: A) => Effect.Effect<R, E>
  : never;
interface Reads<E> {
  readonly getThreadRecords: <K extends ProjectionRecordField>(
    threadId: OrchestrationV2AppThread["id"],
    fields: ReadonlyArray<K>,
    filter?: ProjectionRecordFilter,
  ) => Effect.Effect<ProjectionRecords<K>, E>;
  readonly getThreadHistoryPage: FailsWith<OrchestratorV2Shape["getThreadHistoryPage"], E>;
  readonly getTurnItem: FailsWith<OrchestratorV2Shape["getTurnItem"], E>;
}

/** `reply`: the turn it opens is new, but its own words may hold what came before. */
type Origin = "shown" | "reply" | "hidden";

// Ids carry the thread's count of runs and messages, in plain or nested encoding.
const COUNTED_ID = /\b(run|message)(:|%(?:25)*3A)thread\2(.+?)\2ordinal\2(\d+)/gi;

/**
 * Every guest read of a link that hides earlier messages. A run up to the cutoff stays hidden, and
 * so does a later one that carries it on. Old work also reaches new runs, so what isn't known to be
 * new is left out: messages by origin, items by type, records by field (blindGuestFields.ts).
 */
export function makeBlindGuestView<E>(input: {
  readonly reads: Reads<E>;
  readonly threadId: OrchestrationV2AppThread["id"];
  readonly share: Pick<ThreadGuestShare, "id" | "createdAt">;
  readonly cutoff: GuestShareCutoff;
}) {
  const { reads, threadId, cutoff } = input;
  const madeAt = DateTime.makeUnsafe(input.share.createdAt);
  const openRunIds = new Set<string>(cutoff.openRunIds);
  const openMessageIds = new Set<string>(cutoff.openMessageIds);
  const firstOrdinal = (cutoff.runOrdinal + 1) * ITEM_ORDINALS_PER_RUN;

  const runs = new Map<RunId, OrchestrationV2Run>();
  const messages = new Map<string, OrchestrationV2ConversationMessage>();
  // Settled once: neither what a run continues nor what opened it changes later.
  const shownRuns = new Map<RunId, boolean>();
  const nodeRuns = new Map<NodeId, RunId | null>();

  type Read<A> = Effect.Effect<A, E>;
  // A clock never shows anything here. It only hides a record that was moved into a new turn.
  const beganBefore = (startedAt: DateTime.Utc | null) =>
    startedAt !== null && DateTime.isLessThan(startedAt, madeAt);

  const findMessage = Effect.fnUntraced(function* (id: OrchestrationV2ConversationMessage["id"]) {
    const known = messages.get(id);
    if (known !== undefined) return known;
    const found = (yield* reads.getThreadRecords(threadId, ["messages"], { messageIds: [id] }))
      .messages[0];
    if (found !== undefined) messages.set(id, found);
    return found;
  });

  const allRunsShown = Effect.fnUntraced(function* (ids: ReadonlyArray<RunId | null>) {
    if (ids.length === 0) return false;
    for (const id of ids) if (id === null || !(yield* runShown(id))) return false;
    return true;
  });

  /** One messaged again moves to the new turn with its old brief, so its parent must be new too. */
  const subagentShown = Effect.fnUntraced(function* (
    task: Pick<OrchestrationV2Subagent, "runId" | "parentNodeId" | "startedAt">,
  ): Effect.fn.Return<boolean, E> {
    return (
      task.runId !== null &&
      !beganBefore(task.startedAt) &&
      (yield* runShown(task.runId)) &&
      (yield* nodeShown(task.parentNodeId))
    );
  });

  const allSubagentsShown = Effect.fnUntraced(function* (
    tasks: ReadonlyArray<OrchestrationV2Subagent>,
  ) {
    for (const task of tasks) if (!(yield* subagentShown(task))) return false;
    return tasks.length > 0;
  });

  const tasksShown = Effect.fnUntraced(function* (ids: ReadonlyArray<NodeId>) {
    const { subagents } = yield* reads.getThreadRecords(threadId, ["subagents"], {
      subagentIds: ids,
    });
    return subagents.length === new Set(ids).size && (yield* allSubagentsShown(subagents));
  });

  /** A wake that doesn't say which turn its work came from stays hidden. */
  const notificationShown = Effect.fnUntraced(function* (
    notification: Pick<
      OrchestrationV2Notification,
      "source" | "sourceRunId" | "workRunIds" | "threads"
    >,
  ): Effect.fn.Return<boolean, E> {
    const { source, sourceRunId, workRunIds, threads = [] } = notification;
    const childrenShown = Effect.fnUntraced(function* (childThreadId: ThreadId) {
      const { subagents } = yield* reads.getThreadRecords(threadId, ["subagents"], {
        subagentChildThreadIds: [childThreadId],
      });
      return yield* allSubagentsShown(subagents);
    });
    if (source.kind === "delegated_task") return yield* tasksShown(source.taskIds);
    // Its summary can name a subagent that began before the link and was messaged again since.
    for (const thread of threads) if (!(yield* childrenShown(thread.threadId))) return false;
    if (source.kind === "subagent" && source.childThreadId !== undefined)
      return yield* childrenShown(source.childThreadId);
    // A pull request watch and a system notice can date from any time before the link.
    if (source.kind === "system" || (source.kind === "monitor" && source.pullRequest !== undefined))
      return false;
    return yield* allRunsShown([
      ...(sourceRunId === undefined ? [] : [sourceRunId]),
      ...(workRunIds ?? []),
    ]);
  });

  const messageOrigin = Effect.fnUntraced(function* (
    message: OrchestrationV2ConversationMessage,
  ): Effect.fn.Return<Origin, E> {
    const when = (shown: boolean): Origin => (shown ? "shown" : "hidden");
    if (openMessageIds.has(message.id) || message.idleCompaction !== undefined) return "hidden";
    // A guest's own words on this link came after it, whatever they say.
    if (message.context?.guest?.shareId === input.share.id) return "shown";
    if (message.delegatedCompletion !== undefined) {
      const { parentRunId, taskIds } = message.delegatedCompletion;
      return when((yield* runShown(parentRunId)) && (yield* tasksShown(taskIds)));
    }
    if (message.notification !== undefined)
      return when(yield* notificationShown(message.notification));
    if (message.id.startsWith(ANSWER_MESSAGE_PREFIX)) {
      // The message quotes the question it answers.
      const { turnItems } = yield* reads.getThreadRecords(threadId, ["turnItems"], {
        turnItemRequestIds: [RuntimeRequestId.make(message.id.slice(ANSWER_MESSAGE_PREFIX.length))],
        messageRoles: [],
      });
      return when(yield* allRunsShown(turnItems.map((item) => item.runId)));
    }
    // A schedule can be older than the link. Its prompt then is too, but not what it starts.
    if (message.scheduledTaskId !== undefined) return "reply";
    if (
      message.createdBy !== "user" ||
      (message.creationSource !== "web" && message.creationSource !== "mobile")
    )
      return "hidden";
    if (message.text.startsWith(PLAN_IMPLEMENTATION_PROMPT_PREFIX)) {
      // The message is the whole plan. Its run names the plan only when the message opened it.
      const run = message.runId === null ? undefined : yield* findRun(message.runId);
      return when(run?.userMessageId === message.id && run.sourcePlanRef !== undefined);
    }
    return "shown";
  });

  const findRun = Effect.fnUntraced(function* (id: RunId) {
    const known = runs.get(id);
    if (known !== undefined) return known;
    const found = (yield* reads.getThreadRecords(threadId, ["runs"], { runIds: [id] })).runs.find(
      (run) => run.id === id,
    );
    if (found !== undefined) runs.set(id, found);
    return found;
  });

  /**
   * Work lost with the provider's process is noted on the newest run, whichever started it. A turn
   * the loss cut off is carried on for itself; one that had ended goes on only about that work.
   */
  const lostWorkShown = Effect.fnUntraced(function* (id: RunId): Effect.fn.Return<boolean, E> {
    // Read again: the note lands on the run after it ended.
    const run = (yield* reads.getThreadRecords(threadId, ["runs"], { runIds: [id] })).runs.find(
      (candidate) => candidate.id === id,
    );
    if (run === undefined) return false;
    const { providerTurns } = yield* reads.getThreadRecords(threadId, ["providerTurns"], {
      providerTurnAttemptIds: run.activeAttemptId === null ? [] : [run.activeAttemptId],
    });
    if (!isRestartNoteSource(run, providerTurns)) return true;
    return yield* allRunsShown(
      (run.restartCancelledBackgroundWork ?? []).map((work) => work.runId ?? null),
    );
  });

  const decideRun = Effect.fnUntraced(function* (
    run: OrchestrationV2Run,
  ): Effect.fn.Return<boolean, E> {
    if (
      run.threadId !== threadId ||
      run.ordinal <= cutoff.runOrdinal ||
      openRunIds.has(run.id) ||
      openMessageIds.has(run.userMessageId)
    )
      return false;
    const continued = [
      run.restartContinuationOfRunId,
      run.manualContinuationOfRunId,
      run.usageLimitContinuationOfRunId,
    ].filter(Predicate.isNotUndefined);
    // The host's words that carry a turn on can list older work it lost, so only the reply shows.
    if (continued.length > 0) {
      for (const id of continued) if (!(yield* lostWorkShown(id))) return false;
      return yield* allRunsShown(continued);
    }
    if (run.sourcePlanRef !== undefined) {
      const { planId, threadId: planThreadId } = run.sourcePlanRef;
      if (planThreadId !== threadId) return false;
      const plan = (yield* reads.getThreadRecords(threadId, ["plans"])).plans.find(
        (candidate) => candidate.id === planId,
      );
      if (plan?.runId == null || !(yield* runShown(plan.runId))) return false;
    }
    const opening = yield* findMessage(run.userMessageId);
    return opening !== undefined && (yield* messageOrigin(opening)) !== "hidden";
  });

  const runShown: (id: RunId) => Read<boolean> = Effect.fnUntraced(function* (id) {
    const settled = shownRuns.get(id);
    if (settled !== undefined) return settled;
    const run = yield* findRun(id);
    if (run === undefined) return false;
    const shown = yield* decideRun(run);
    shownRuns.set(id, shown);
    return shown;
  });

  const nodeShown = Effect.fnUntraced(function* (id: NodeId | null) {
    if (id === null) return false;
    let runId = nodeRuns.get(id);
    if (runId === undefined) {
      runId = (yield* reads.getThreadRecords(threadId, ["nodes"], { nodeIds: [id] })).nodes.find(
        (node) => node.id === id,
      )?.runId;
      if (runId === undefined) return false;
      nodeRuns.set(id, runId);
    }
    return runId !== null && (yield* runShown(runId));
  });

  const itemShown = Effect.fnUntraced(function* (
    item: OrchestrationV2TurnItem,
  ): Effect.fn.Return<boolean, E> {
    if (item.threadId !== threadId || item.runId === null || !isBlindItemType(item.type))
      return false;
    if (item.ordinal < firstOrdinal || beganBefore(item.startedAt)) return false;
    if (!(yield* runShown(item.runId))) return false;
    if (item.type === "notification") return yield* notificationShown(item);
    if (item.type === "subagent") return yield* tasksShown([item.subagentId]);
    if (item.type === "todo_list")
      return item.steps.length === 0 || (yield* newSteps(item.steps)).length > 0;
    if (item.type !== "user_message") return true;
    const message = yield* findMessage(item.messageId);
    // A window leaves the text out of messages it doesn't show, so the item's own is read.
    return (
      message !== undefined && (yield* messageOrigin({ ...message, text: item.text })) === "shown"
    );
  });

  const messageShown = Effect.fnUntraced(function* (message: OrchestrationV2ConversationMessage) {
    if (message.runId === null || !(yield* runShown(message.runId))) return false;
    if (message.role === "assistant") return !beganBefore(message.createdAt);
    return message.role === "user" && (yield* messageOrigin(message)) === "shown";
  });

  const findShownItem = Effect.fnUntraced(function* (id: TurnItemId) {
    const item = yield* reads.getTurnItem({ threadId, itemId: id });
    return item !== null && (yield* itemShown(item)) ? item : null;
  });

  /** A reply carries the opening of the message it answers. */
  const cleanContext = Effect.fnUntraced(function* (context: OrchestrationMessageContext) {
    const kept: Array<OrchestrationMessageContext["records"][number]> = [];
    for (const record of context.records) {
      if (
        record.kind === "response" &&
        !("itemId" in record && (yield* findShownItem(record.itemId as TurnItemId)) !== null)
      )
        continue;
      kept.push(record);
    }
    return kept.length === context.records.length ? context : { ...context, records: kept };
  });

  type Step = Extract<OrchestrationV2TurnItem, { readonly type: "todo_list" }>["steps"][number];
  // Other providers number the steps of each list, so only Claude's ids name the same task twice.
  const stepKeys = (step: Step) =>
    step.id.startsWith("task-") ? [`id:${step.id}`, `text:${step.text}`] : [`text:${step.text}`];

  // A provider repeats its whole list in every turn, so steps a hidden turn held are taken out.
  const readOldSteps = Effect.fnUntraced(function* () {
    const { turnItems, plans } = yield* reads.getThreadRecords(threadId, ["turnItems", "plans"], {
      turnItemTypes: ["todo_list"],
      messageRoles: [],
    });
    const old = new Set<string>();
    for (const list of [...turnItems, ...plans]) {
      if (!("steps" in list)) continue;
      const hidden = list.runId === null || !(yield* runShown(list.runId));
      if (hidden) for (const step of list.steps) for (const key of stepKeys(step)) old.add(key);
    }
    return old;
  });
  // Read again for each window and event, since a hidden turn can still add to its list.
  let oldSteps: ReadonlySet<string> | null = null;
  const newSteps = Effect.fnUntraced(function* (steps: ReadonlyArray<Step>) {
    const old = (oldSteps ??= yield* readOldSteps());
    return steps.filter((step) => !stepKeys(step).some((key) => old.has(key)));
  });

  const cleanPlan = Effect.fnUntraced(function* (plan: OrchestrationV2PlanArtifact) {
    const picked = pickPlan(plan);
    return picked.kind === "todo_list"
      ? { ...picked, steps: yield* newSteps(picked.steps) }
      : picked;
  });

  const maskId = (id: string) =>
    id.replace(COUNTED_ID, (_match, kind: string, sep: string, thread: string, count: string) => {
      const from =
        kind.toLowerCase() === "run" ? Math.max(0, Number(count) - cutoff.runOrdinal) : 0;
      return `${kind}${sep}thread${sep}${thread}${sep}ordinal${sep}${from}`;
    });
  // Memoized, because the snapshot's compaction relies on rows sharing one object per item.
  const masked = new WeakMap<object, unknown>();
  const mask = <A>(value: A): A => {
    if (typeof value === "string")
      return (value.includes("ordinal") && !/\s/.test(value) ? maskId(value) : value) as A;
    if (typeof value !== "object" || value === null || DateTime.isDateTime(value)) return value;
    const known = masked.get(value);
    if (known !== undefined) return known as A;
    const next = Array.isArray(value)
      ? value.map(mask)
      : Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, mask(entry)]));
    masked.set(value, next);
    return next as A;
  };

  const sinceCutoff = (ordinal: number) => Math.max(0, ordinal - cutoff.runOrdinal);

  const cleanItem = Effect.fnUntraced(function* (source: OrchestrationV2TurnItem) {
    const item = { ...pickItem(source), ordinal: source.ordinal - firstOrdinal };
    if (item.type === "todo_list") return { ...item, steps: yield* newSteps(item.steps) };
    if (item.type !== "user_message" || item.context === undefined) return item;
    return { ...item, context: yield* cleanContext(item.context) };
  });

  const cleanMessage = Effect.fnUntraced(function* (source: OrchestrationV2ConversationMessage) {
    const message = pickMessage(source);
    return message.context === undefined
      ? message
      : { ...message, context: yield* cleanContext(message.context) };
  });

  const cleanRun = (run: OrchestrationV2Run): OrchestrationV2Run => ({
    ...pickRun(run),
    ordinal: Math.max(1, sinceCutoff(run.ordinal)),
    contextHandoffId: null,
    checkpointId: null,
  });

  /** Only what tells the page that background work goes on. Goals and usage describe the past. */
  const cleanProviderThread = Effect.fnUntraced(function* (thread: OrchestrationV2ProviderThread) {
    if (thread.lastRunOrdinal === null || thread.lastRunOrdinal <= cutoff.runOrdinal) return null;
    const pendingBackgroundTasks: Array<
      NonNullable<OrchestrationV2ProviderThread["pendingBackgroundTasks"]>[number]
    > = [];
    for (const task of thread.pendingBackgroundTasks ?? []) {
      if (task.runId === undefined || !(yield* runShown(task.runId))) continue;
      // Not what it is: a task can outlive the turn that listed it first.
      pendingBackgroundTasks.push({
        kind: "background_task",
        taskId: task.taskId,
        runId: task.runId,
        ...(task.awaited === undefined ? {} : { awaited: task.awaited }),
      });
    }
    return {
      id: thread.id,
      driver: thread.driver,
      providerInstanceId: thread.providerInstanceId,
      providerSessionId: null,
      appThreadId: thread.appThreadId,
      ownerNodeId: null,
      nativeThreadRef: null,
      nativeConversationHeadRef: null,
      status: thread.status,
      firstRunOrdinal: null,
      lastRunOrdinal: sinceCutoff(thread.lastRunOrdinal),
      handoffIds: [],
      forkedFrom: null,
      pendingBackgroundTasks,
      contextUsage: null,
      nativeMetadata: null,
      goal: null,
      createdAt: madeAt,
      updatedAt: thread.updatedAt,
    } satisfies OrchestrationV2ProviderThread;
  });

  /** Named fields only: a field added to the thread later stays hidden until someone adds it here. */
  const cleanThread = (thread: OrchestrationV2AppThread): OrchestrationV2AppThread => ({
    createdBy: thread.createdBy,
    creationSource: thread.creationSource,
    id: thread.id,
    projectId: thread.projectId,
    title: BLIND_GUEST_TITLE,
    providerInstanceId: thread.providerInstanceId,
    modelSelection: thread.modelSelection,
    runtimeMode: thread.runtimeMode,
    interactionMode: thread.interactionMode,
    branch: null,
    worktreePath: null,
    activeProviderThreadId: thread.activeProviderThreadId,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: thread.id },
    forkedFrom: null,
    createdAt: madeAt,
    updatedAt: thread.updatedAt,
    archivedAt: thread.archivedAt,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: thread.deletedAt,
    guestShare: thread.guestShare && {
      ...thread.guestShare,
      ...(thread.guestShare.hidesBefore === undefined ? {} : { hidesBefore: NO_CUTOFF }),
    },
  });

  const keep = Effect.fnUntraced(function* <A, B>(
    records: ReadonlyArray<A>,
    shown: (record: A) => Read<boolean>,
    clean: (record: A) => Read<B>,
  ) {
    const kept: Array<B> = [];
    for (const record of records) if (yield* shown(record)) kept.push(yield* clean(record));
    return kept;
  });
  const by =
    <A, B>(clean: (record: A) => B) =>
    (record: A) =>
      Effect.succeed(clean(record));
  const inShownRun = (record: { readonly runId: RunId | null }): Read<boolean> =>
    record.runId === null ? Effect.succeed(false) : runShown(record.runId);

  /** Reads the opening messages of many runs at once. */
  const loadRuns = Effect.fnUntraced(function* (all: ReadonlyArray<OrchestrationV2Run>) {
    const wanted: Array<OrchestrationV2Run["userMessageId"]> = [];
    for (const run of all) {
      runs.set(run.id, run);
      if (run.ordinal > cutoff.runOrdinal && !messages.has(run.userMessageId))
        wanted.push(run.userMessageId);
    }
    if (wanted.length === 0) return;
    const found = yield* reads.getThreadRecords(threadId, ["messages"], { messageIds: wanted });
    for (const message of found.messages) messages.set(message.id, message);
  });

  const cleanRows = Effect.fnUntraced(function* (
    rows: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
    clean: (item: OrchestrationV2TurnItem) => Read<OrchestrationV2TurnItem>,
  ) {
    const kept: Array<OrchestrationV2ProjectedTurnItem> = [];
    for (const row of rows) {
      // A fork's inherited rows belong to another thread's past.
      if (row.visibility !== "local" || !(yield* itemShown(row.item))) continue;
      kept.push({
        position: kept.length,
        visibility: "local",
        sourceThreadId: row.sourceThreadId,
        sourceItemId: row.sourceItemId,
        item: yield* clean(row.item),
      });
    }
    return kept;
  });

  /** Where the shown history starts, as a stored item ordinal; null while nothing is shown. */
  const firstShownOrdinal = Effect.fnUntraced(function* () {
    const all = (yield* reads.getThreadRecords(threadId, ["runs"])).runs;
    yield* loadRuns(all);
    for (const run of all.toSorted((left, right) => left.ordinal - right.ordinal)) {
      if (run.status === "queued" || !(yield* runShown(run.id))) continue;
      const openings = yield* reads.getThreadRecords(threadId, ["turnItems"], {
        turnItemRunIds: [run.id],
        turnItemTypes: ["user_message", "notification"],
        messageRoles: [],
      });
      const ordinals = (items: ReadonlyArray<OrchestrationV2TurnItem>) =>
        keep(items, itemShown, (item) => Effect.succeed(item.ordinal));
      let shown = yield* ordinals(openings.turnItems);
      // What opened it can be hidden while its reply shows.
      if (shown.length === 0) {
        const { turnItems } = yield* reads.getThreadRecords(threadId, ["turnItems"], {
          turnItemRunIds: [run.id],
          messageRoles: [],
        });
        shown = yield* ordinals(turnItems);
      }
      if (shown.length > 0) return Math.min(...shown);
    }
    return null;
  });

  // The guest's cursor names the row to read before, never the thread's own cursor, whose
  // position counts the rows before it.
  const cursorBefore = (sentId: string) => `${CURSOR_PREFIX}${sentId}`;

  const pageBefore = Effect.fnUntraced(function* (anchor: {
    readonly id: TurnItemId;
    readonly ordinal: number;
  }) {
    const start = yield* firstShownOrdinal();
    let before = anchor;
    while (start !== null && before.ordinal > start) {
      const page = yield* reads.getThreadHistoryPage(
        threadId,
        encodeThreadHistoryCursor({
          snapshotSequence: 0,
          sourceThreadId: threadId,
          sourceItemId: before.id,
          position: before.ordinal,
          ordinal: before.ordinal,
        }),
      );
      const oldest = page.items.find((row) => row.visibility === "local")?.item;
      const items = yield* cleanRows(page.items, cleanItem);
      if (items.length > 0) {
        const shownIds = new Set(items.map((row) => row.item.id));
        const oldestShown = page.items.find((row) => shownIds.has(row.item.id))!.item;
        return {
          page,
          items,
          nextCursor: oldestShown.ordinal > start ? cursorBefore(maskId(oldestShown.id)) : null,
        };
      }
      if (oldest === undefined || oldest.ordinal >= before.ordinal) break;
      before = oldest;
    }
    return null;
  });

  /** The stored item a guest names by the id it was sent. */
  const item = Effect.fn("BlindGuestView.item")(function* (id: TurnItemId) {
    oldSteps = null;
    const direct = yield* findShownItem(id);
    if (direct !== null) return maskId(direct.id) === id ? direct : null;
    if (!id.includes("ordinal")) return null;
    const all = (yield* reads.getThreadRecords(threadId, ["runs"])).runs;
    yield* loadRuns(all);
    const shown = yield* keep(
      all,
      (run) => runShown(run.id),
      (run) => Effect.succeed(run.id),
    );
    if (shown.length === 0) return null;
    const { turnItems } = yield* reads.getThreadRecords(threadId, ["turnItems"], {
      turnItemRunIds: shown,
      messageRoles: [],
    });
    const named = turnItems.find((candidate) => maskId(candidate.id) === id);
    return named !== undefined && (yield* itemShown(named)) ? named : null;
  });

  const history = Effect.fn("BlindGuestView.history")(function* (cursor: string) {
    if (!cursor.startsWith(CURSOR_PREFIX)) return null;
    oldSteps = null;
    const anchor = yield* item(cursor.slice(CURSOR_PREFIX.length) as TurnItemId);
    if (anchor === null) return null;
    const found = yield* pageBefore(anchor);
    const page: OrchestrationV2ThreadHistoryPage = {
      snapshotSequence: found?.page.snapshotSequence ?? 0,
      items: found?.items ?? [],
      nextCursor: found?.nextCursor ?? null,
      hasMoreHistory: found !== null && found.nextCursor !== null,
      subagents: yield* keep(found?.page.subagents ?? [], subagentShown, by(pickSubagent)),
      messages: yield* keep(found?.page.messages ?? [], messageShown, cleanMessage),
    };
    return mask(page);
  });

  /** The thread's opening window, plus the cursor of the shown rows before `items`. */
  const projection = Effect.fn("BlindGuestView.projection")(function* (
    source: OrchestrationV2ThreadProjection,
  ) {
    oldSteps = null;
    yield* loadRuns(source.runs);
    for (const node of source.nodes) nodeRuns.set(node.id, node.runId);
    for (const message of source.messages) messages.set(message.id, message);
    const cleaned = new Map<TurnItemId, OrchestrationV2TurnItem>();
    const cleanOnce = Effect.fnUntraced(function* (entry: OrchestrationV2TurnItem) {
      const next = cleaned.get(entry.id) ?? (yield* cleanItem(entry));
      cleaned.set(entry.id, next);
      return next;
    });
    let visibleTurnItems = yield* cleanRows(source.visibleTurnItems, cleanOnce);
    let turnItems = yield* keep(source.turnItems, itemShown, cleanOnce);
    let shownMessages = yield* keep(source.messages, messageShown, cleanMessage);
    let subagents = yield* keep(source.subagents, subagentShown, by(pickSubagent));
    const oldest = source.visibleTurnItems.find((row) => row.visibility === "local")?.item;
    // Work that carries on an earlier turn can fill the whole window and leave no row to show.
    if (visibleTurnItems.length === 0 && oldest !== undefined) {
      const older = yield* pageBefore(oldest);
      if (older !== null) {
        visibleTurnItems = older.items;
        turnItems = older.items.map((row) => row.item);
        shownMessages = [
          ...(yield* keep(older.page.messages ?? [], messageShown, cleanMessage)),
          ...shownMessages,
        ];
        subagents = [
          ...(yield* keep(older.page.subagents ?? [], subagentShown, by(pickSubagent))),
          ...subagents,
        ];
      }
    }
    const shown: OrchestrationV2ThreadProjection = {
      thread: cleanThread(source.thread),
      runs: yield* keep(source.runs, (run) => runShown(run.id), by(cleanRun)),
      attempts: yield* keep(source.attempts, inShownRun, by(pickAttempt)),
      nodes: yield* keep(source.nodes, inShownRun, by(pickNode)),
      subagents,
      providerSessions: [],
      providerThreads: (yield* Effect.forEach(source.providerThreads, cleanProviderThread)).filter(
        Predicate.isNotNull,
      ),
      providerTurns: [],
      runtimeRequests: yield* keep(
        source.runtimeRequests,
        (request) => nodeShown(request.nodeId),
        by(pickRequest),
      ),
      messages: shownMessages,
      plans: yield* keep(source.plans, inShownRun, cleanPlan),
      turnItems,
      checkpointScopes: [],
      checkpoints: [],
      contextHandoffs: [],
      contextTransfers: [],
      visibleTurnItems,
      updatedAt: source.updatedAt,
    };
    return mask(shown);
  });

  /** The cursor of the shown rows before an opening window's first row, or null. */
  const windowCursor = Effect.fn("BlindGuestView.windowCursor")(function* (
    firstRow: OrchestrationV2ProjectedTurnItem | undefined,
  ) {
    if (firstRow === undefined) return null;
    const start = yield* firstShownOrdinal();
    return start !== null && firstRow.item.ordinal + firstOrdinal > start
      ? cursorBefore(firstRow.item.id)
      : null;
  });

  /** A live event as the guest gets it, or null. A type not named here is never sent. */
  const event = Effect.fnUntraced(function* (
    source: OrchestrationV2DomainEvent,
  ): Effect.fn.Return<OrchestrationV2DomainEvent | null, E> {
    if (source.threadId !== threadId) return null;
    oldSteps = null;
    switch (source.type) {
      case "thread.archived":
      case "thread.deleted":
      case "thread.guest-share-updated":
      case "thread.metadata-updated":
      case "thread.model-selection-updated":
      case "thread.provider-switched":
        return mask({ ...source, payload: cleanThread(source.payload) });
      case "run.created":
      case "run.updated":
        runs.set(source.payload.id, source.payload);
        return (yield* runShown(source.payload.id))
          ? mask({ ...source, payload: cleanRun(source.payload) })
          : null;
      case "run-attempt.created":
      case "run-attempt.updated":
        return (yield* inShownRun(source.payload))
          ? mask({ ...source, payload: pickAttempt(source.payload) })
          : null;
      case "node.updated":
        nodeRuns.set(source.payload.id, source.payload.runId);
        return (yield* inShownRun(source.payload))
          ? mask({ ...source, payload: pickNode(source.payload) })
          : null;
      case "subagent.updated":
        return (yield* subagentShown(source.payload))
          ? mask({ ...source, payload: pickSubagent(source.payload) })
          : null;
      case "plan.updated":
        return (yield* inShownRun(source.payload))
          ? mask({ ...source, payload: yield* cleanPlan(source.payload) })
          : null;
      case "provider-thread.updated": {
        const payload = yield* cleanProviderThread(source.payload);
        return payload === null ? null : mask({ ...source, payload });
      }
      case "runtime-request.updated":
        return (yield* nodeShown(source.payload.nodeId))
          ? mask({ ...source, payload: pickRequest(source.payload) })
          : null;
      case "message.updated":
        messages.set(source.payload.id, source.payload);
        return (yield* messageShown(source.payload))
          ? mask({ ...source, payload: yield* cleanMessage(source.payload) })
          : null;
      case "turn-item.updated":
        return (yield* itemShown(source.payload))
          ? mask({ ...source, payload: yield* cleanItem(source.payload) })
          : null;
      default:
        return null;
    }
  });

  /** A file a shown message holds. */
  const attachment = Effect.fn("BlindGuestView.attachment")(function* (id: string) {
    const all = (yield* reads.getThreadRecords(threadId, ["messages"])).messages;
    for (const message of all) {
      const found = (message.attachments ?? []).find((candidate) => candidate.id === id);
      if (found !== undefined && (yield* messageShown(message))) return found;
    }
    return undefined;
  });

  /**
   * What a guest's Stop may end: everything (`all`), only their own turn, or nothing. Work from
   * before the link is not theirs, and a provider's interrupt also ends its background work.
   */
  const stoppable = Effect.fn("BlindGuestView.stoppable")(function* (): Effect.fn.Return<
    { readonly runId: RunId; readonly all: boolean } | null,
    E
  > {
    const records = yield* reads.getThreadRecords(threadId, [
      "runs",
      "subagents",
      "providerThreads",
    ]);
    const isLive = (run: OrchestrationV2Run) =>
      LIVE_RUN_STATUSES.some((status) => status === run.status);
    const live = records.runs.filter(isLive);
    const target = live.at(-1);
    if (target === undefined || !(yield* allRunsShown(live.map((run) => run.id)))) return null;
    for (const task of records.providerThreads.flatMap(
      (thread) => thread.pendingBackgroundTasks ?? [],
    )) {
      if (task.runId === undefined || !(yield* runShown(task.runId))) return null;
    }
    let all = !(records.thread.pullRequests ?? []).some((link) => link.watch !== undefined);
    for (const run of records.runs) {
      if (run.status === "queued" && !(yield* runShown(run.id))) all = false;
    }
    for (const task of records.subagents) {
      const open =
        task.parked === true ||
        task.status === "pending" ||
        task.status === "running" ||
        task.status === "waiting";
      if (!open || (yield* subagentShown(task))) continue;
      if (task.origin === "provider_native") return null;
      all = false;
    }
    return { runId: target.id, all };
  });

  return {
    attachment,
    stoppable,
    event,
    history,
    item,
    /** The item as its row's detail, once `item` has found it. */
    detail: (source: OrchestrationV2TurnItem) => Effect.map(cleanItem(source), mask),
    projection,
    runShown,
    /** Whether a guest-named request is this one, and one they can see. */
    requestShown: Effect.fnUntraced(function* (
      request: OrchestrationV2ThreadProjection["runtimeRequests"][number],
    ) {
      return yield* nodeShown(request.nodeId);
    }),
    maskId,
    windowCursor,
  };
}

/** The view for a command that only decides, under the thread's lock. */
const deciding = <E>(
  getThreadRecords: Reads<E>["getThreadRecords"],
  threadId: OrchestrationV2AppThread["id"],
  share: Pick<ThreadGuestShare, "id" | "createdAt">,
  cutoff: GuestShareCutoff,
) =>
  makeBlindGuestView({
    reads: {
      getThreadRecords,
      getThreadHistoryPage: () => Effect.die("unused"),
      getTurnItem: () => Effect.die("unused"),
    },
    threadId,
    share,
    cutoff,
  });

/**
 * Whether steering this message into the run would lose it: its link hides earlier messages and
 * the run is one of those, so neither the message nor its answer would show on the guest's page.
 */
export const steersIntoHiddenRun = Effect.fn("steersIntoHiddenRun")(function* <E>(
  getThreadRecords: Reads<E>["getThreadRecords"],
  thread: Pick<OrchestrationV2AppThread, "id" | "guestShare">,
  message: Pick<OrchestrationV2ConversationMessage, "context">,
  runId: RunId,
) {
  const share = thread.guestShare;
  if (share?.hidesBefore === undefined || message.context?.guest?.shareId !== share.id)
    return false;
  return !(yield* deciding(getThreadRecords, thread.id, share, share.hidesBefore).runShown(runId));
});

export const blindGuestStop = <E>(
  getThreadRecords: Reads<E>["getThreadRecords"],
  threadId: OrchestrationV2AppThread["id"],
  share: Pick<ThreadGuestShare, "id" | "createdAt">,
  cutoff: GuestShareCutoff,
) => deciding(getThreadRecords, threadId, share, cutoff).stoppable();
