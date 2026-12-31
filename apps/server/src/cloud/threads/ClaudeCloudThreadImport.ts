import { CommandId, EventId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  CLAUDE_CLOUD_THREAD_ID_PREFIX,
  type ClaudeCloudOpenRequest,
  type ClaudeCloudRemoteSession,
  type TrackedClaudeCloudSession,
} from "@t3tools/contracts/matterClaudeCloud";
import {
  CLAUDE_CLOUD_DRIVER_KIND,
  claudeCloudInstanceId,
} from "@t3tools/contracts/matterClaudeCloudInstances";
import { DEFAULT_MODEL, DEFAULT_MODEL_BY_PROVIDER } from "@t3tools/contracts/model";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import { type ProviderInstanceId, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  isRuntimeModeAbove,
} from "@t3tools/contracts/providerPolicy";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderSessionRuntime from "../../persistence/ProviderSessionRuntime.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as RepositoryIdentityResolver from "../../project/RepositoryIdentityResolver.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ClaudeCloudService from "../ClaudeCloudService.ts";
import * as ClaudeCloudSessionsApi from "../ClaudeCloudSessionsApi.ts";
import { advanceCursor, eventMark, eventUuid, typedPromptText } from "./claudeCloudEvents.ts";
import {
  claudeCloudHistoryEvents,
  claudeCloudNativeThreadId,
  claudeCloudRuntimeMode,
  claudeCloudSessionIsLive,
  finalReplyText,
  splitClaudeCloudHistory,
  unreportedRuns,
} from "./claudeCloudHistory.ts";
import {
  claudeCloudNativeThreadOf,
  claudeCloudReaders,
  claudeCloudSessionsOf,
  claudeCloudThreadOf,
  type ClaudeCloudEvent,
  type ClaudeCloudThreadBackend,
  type ClaudeCloudThreadBinding,
} from "./claudeCloudThreadBackend.ts";
import { runsInClaudeCloudSession } from "./claudeCloudThreadSession.ts";
import { makeClaudeCloudTurns } from "./claudeCloudTurns.ts";

/** How long a change made here is taken as the reason the session's state differs. */
const OWN_CHANGE_MS = 2 * 60_000;
const AUTO_SETTLE_COMMAND = "server:auto-settle:";
const ARCHIVED_THERE_COMMAND = "claude-cloud-archived:";
const FINAL_REPLY_MAX_CHARS = 4_000;

const notFound = (message: string) =>
  new ClaudeCloudService.ClaudeCloudError({ code: "not_found", message });

/** Turns sessions started elsewhere into threads, and keeps threads and sessions in step. */
export const make = Effect.fn("ClaudeCloudThreadImport.make")(function* (
  backend: Pick<ClaudeCloudThreadBackend, "writeBinding" | "takePrompt"> & {
    readonly bindingOf: (sessionId: string) => Effect.Effect<ClaudeCloudThreadBinding | null>;
    /** Brings the thread's worktree to its session's branch, making it the first time. */
    readonly syncWorkspace: (session: {
      readonly threadId: ThreadId;
      readonly sessionId: string;
      readonly instanceId: ProviderInstanceId;
    }) => Effect.Effect<void>;
    /** Takes the branch a thread's launch put on GitHub off again. */
    readonly dropLaunchBranch: (threadId: ThreadId) => Effect.Effect<void>;
    /** Archives a session once Claude can be reached, stopping what it does; or no longer. */
    readonly archiveLater: (binding: ClaudeCloudThreadBinding) => Effect.Effect<void>;
    /** Brings an archived session back once Claude can be reached. */
    readonly unarchiveLater: (binding: ClaudeCloudThreadBinding) => Effect.Effect<void>;
    readonly owesUnarchive: (sessionId: string) => boolean;
    readonly dropOwed: (sessionId: string) => Effect.Effect<void>;
    /** Lets go of a deleted thread's sessions, which are stopped and archived. */
    readonly forgetThread: (threadId: ThreadId) => Effect.Effect<void>;
  },
) {
  const cloud = yield* ClaudeCloudService.ClaudeCloudService;
  const sessions = yield* ClaudeCloudSessionsApi.ClaudeCloudSessionsApi;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const events = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const repositories = yield* RepositoryIdentityResolver.RepositoryIdentityResolver;
  const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const runtimes = yield* ProviderSessionRuntime.ProviderSessionRuntimeRepository;
  const settings = yield* ServerSettings.ServerSettingsService;
  const scope = yield* Effect.scope;
  const opening = yield* KeyedLock.make<string>();

  const projectFor = Effect.fnUntraced(function* (
    session: ClaudeCloudRemoteSession,
    tracked: TrackedClaudeCloudSession | null,
  ) {
    const known = yield* projects.list();
    const launchedIn = known.find(
      (project) =>
        tracked !== null &&
        (project.projectId === tracked.projectId || project.workspaceRoot === tracked.cwd),
    );
    if (launchedIn !== undefined) return launchedIn.projectId;
    const repository = session.repository?.toLowerCase();
    for (const project of repository === undefined ? [] : known) {
      const identity = yield* repositories
        .resolve(project.workspaceRoot)
        .pipe(Effect.orElseSucceed(() => null));
      if (identity?.canonicalKey.toLowerCase() === `github.com/${repository}`) {
        return project.projectId;
      }
    }
    return (yield* folders.ensureScratchProject).projectId;
  });

  const allEvents = Effect.fnUntraced(function* (session: ClaudeCloudRemoteSession) {
    const all: Array<ClaudeCloudEvent> = [];
    let afterId: string | null = null;
    while (true) {
      const page: Effect.Success<ReturnType<typeof sessions.listEventsAfter>> =
        yield* sessions.listEventsAfter({
          sessionId: session.id,
          instanceId: session.instanceId,
          afterId,
        });
      all.push(...page.events);
      if (page.events.length === 0 || page.lastId === null || page.lastId === afterId) break;
      afterId = page.lastId;
    }
    return all
      .map((event) => ({ event, at: eventMark(event)?.at ?? 0 }))
      .toSorted((a, b) => (a.at === 0 || b.at === 0 ? 0 : a.at - b.at))
      .map(({ event }) => event);
  });

  const importSession = Effect.fn("ClaudeCloudThreadImport.import")(function* (
    input: ClaudeCloudOpenRequest & { readonly sessionId: string },
    parentThreadId: ThreadId | null,
  ) {
    const session = yield* sessions.getSession(input);
    const tracked =
      (yield* cloud.listSessions()).find((candidate) => candidate.id === session.id) ?? null;
    const all = yield* allEvents(session);
    const { history, prompt } = splitClaudeCloudHistory(all, claudeCloudSessionIsLive(session));

    const threadId = ThreadId.make(`${CLAUDE_CLOUD_THREAD_ID_PREFIX}${session.id}`);
    const nativeThreadId = claudeCloudNativeThreadId(session.id);
    const driver = CLAUDE_CLOUD_DRIVER_KIND;
    const providerInstanceId = claudeCloudInstanceId(session.instanceId);
    const model =
      session.model ??
      DEFAULT_MODEL_BY_PROVIDER[ProviderDriverKind.make("claudeAgent")] ??
      DEFAULT_MODEL;
    const mode = claudeCloudRuntimeMode(session.permissionMode, tracked?.fullAccess === true);
    const ceiling = settings.managedPolicy?.limits?.maxRuntimeMode;
    const runtimeMode = ceiling !== undefined && isRuntimeModeAbove(mode, ceiling) ? ceiling : mode;
    const createdAt = DateTime.makeUnsafe(session.createdAt);
    const updatedAt = DateTime.makeUnsafe(session.updatedAt);
    const now = yield* DateTime.now;
    const parent =
      parentThreadId === null ? null : (yield* threads.getThreadRecords(parentThreadId, [])).thread;

    // The binding comes first: a thread without one can't reopen its session.
    const progress = advanceCursor(
      history
        .flatMap((event) => eventMark(event) ?? [])
        .toSorted((left, right) => left.at - right.at),
    );
    yield* backend.writeBinding({
      version: 1,
      nativeThreadId,
      sessionId: session.id,
      instanceId: session.instanceId,
      threadId,
      cursor: progress.cursor,
      seen: progress.marks.map((mark) => mark.id),
      permissionMode: session.permissionMode ?? "auto",
      model,
      effort: null,
      launchPrompt: null,
      skipToResult: false,
      ...(tracked === null ? { asksUser: true } : {}),
    });

    const archived = session.state === "archived";
    const thread: OrchestrationV2AppThread = {
      createdBy: "system",
      creationSource: "server",
      id: threadId,
      projectId: parent?.projectId ?? (yield* projectFor(session, tracked)),
      title: session.title.trim() === "" ? "Cloud session" : session.title.trim(),
      providerInstanceId,
      modelSelection: { instanceId: providerInstanceId, model },
      runtimeMode,
      interactionMode:
        session.permissionMode === "plan" ? "plan" : DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: null,
      worktreePath: null,
      linkedPullRequest: null,
      branchPullRequest: null,
      activeProviderThreadId: ids.derive.providerThread({
        driver,
        providerInstanceId,
        nativeThreadId,
      }),
      historyOrigin: "v1_import",
      lineage:
        parent === null
          ? { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId }
          : {
              parentThreadId: parent.id,
              relationshipToParent: "subagent",
              rootThreadId: parent.lineage.rootThreadId,
            },
      forkedFrom: null,
      createdAt,
      updatedAt,
      archivedAt: null,
      settledOverride: archived ? "settled" : null,
      settledAt: archived ? updatedAt : null,
      unsettledAt: null,
      snoozedUntil: null,
      snoozedAt: null,
      pinnedAt: input.pinned === true ? now : null,
      pinOrderKey: null,
      activeOrderKey: null,
      lastVisitedAt: (input.unread ?? session.unread) ? null : now,
      deletedAt: null,
    };
    const providerThread: OrchestrationV2ProviderThread = {
      id: thread.activeProviderThreadId!,
      driver,
      providerInstanceId,
      providerSessionId: null,
      appThreadId: threadId,
      ownerNodeId: null,
      nativeThreadRef: { driver, nativeId: nativeThreadId, strength: "strong" },
      nativeConversationHeadRef: null,
      status: "idle",
      firstRunOrdinal: null,
      lastRunOrdinal: null,
      handoffIds: [],
      forkedFrom: null,
      pendingBackgroundTasks: [],
      createdAt,
      updatedAt,
    };
    yield* events.write({
      unlessNativeThreadOwned: providerThread,
      events: [
        {
          id: EventId.make(`claude-cloud-import:thread:${threadId}`),
          type: "thread.created",
          threadId,
          providerInstanceId,
          occurredAt: createdAt,
          payload: thread,
        },
        ...claudeCloudHistoryEvents({
          sessionId: session.id,
          threadId,
          providerInstanceId,
          events: history,
        }),
        {
          id: EventId.make(`claude-cloud-import:provider-thread:${providerThread.id}`),
          type: "provider-thread.updated",
          threadId,
          driver,
          providerInstanceId,
          occurredAt: updatedAt,
          payload: providerThread,
        },
      ],
    });
    yield* runtimes.upsert({
      threadId,
      providerName: driver,
      providerInstanceId,
      adapterKey: driver,
      runtimeMode,
      status: "stopped",
      lastSeenAt: DateTime.formatIso(updatedAt),
      resumeCursor: { threadId, resume: nativeThreadId },
      runtimePayload: {},
    });
    if (prompt !== null) yield* backend.takePrompt({ threadId, nativeThreadId, ...prompt });
    if (!archived) {
      yield* backend
        .syncWorkspace({ threadId, sessionId: session.id, instanceId: session.instanceId })
        .pipe(Effect.forkIn(scope));
    }
    return threadId;
  });

  /** The session's thread, made from it the first time. */
  const open = (
    input: ClaudeCloudOpenRequest & { readonly sessionId: string },
    parentThreadId: ThreadId | null = null,
  ) =>
    opening
      .withLock(
        input.sessionId,
        Effect.gen(function* () {
          const bound = claudeCloudThreadOf(input.sessionId);
          if (bound !== undefined) {
            const threadId = ThreadId.make(bound);
            const known = yield* Effect.option(threads.getThreadRecords(threadId, []));
            if (Option.isSome(known)) {
              if (known.value.thread.deletedAt === null) {
                if (input.pinned === true && (known.value.thread.pinnedAt ?? null) === null) {
                  // One id per session, so an unpin since then stands.
                  yield* threads.dispatch({
                    type: "thread.pin",
                    commandId: CommandId.make(`claude-cloud:pin:${input.sessionId}`),
                    threadId,
                  });
                }
                return threadId;
              }
              return yield* notFound("This cloud session's chat was deleted.");
            }
          }
          // A binding without a thread is an import that was cut off, so it starts over.
          return yield* importSession(input, parentThreadId);
        }),
      )
      .pipe(
        Effect.catchIf(
          (error) => error._tag !== "ClaudeCloudError",
          (cause) =>
            Effect.logWarning("claude-cloud.session-not-opened", {
              sessionId: input.sessionId,
              cause,
            }).pipe(
              Effect.andThen(
                Effect.fail(
                  new ClaudeCloudService.ClaudeCloudError({
                    code: "cli_failed",
                    message: "Couldn't open this cloud session as a chat. Try again.",
                  }),
                ),
              ),
            ),
        ),
      );

  const ownChanges = new Map<string, number>();

  const setArchived = Effect.fnUntraced(function* (
    sessionId: string,
    archived: boolean,
    failed: "tell" | "retry later" = "tell",
  ) {
    const binding = yield* backend.bindingOf(sessionId);
    if (binding === null) return;
    ownChanges.set(sessionId, yield* Clock.currentTimeMillis);
    // An archive or unarchive still owed was for the other way round and would undo this one.
    if (!archived || backend.owesUnarchive(sessionId)) yield* backend.dropOwed(sessionId);
    const change = sessions
      .setArchived({ sessionId, instanceId: binding.instanceId, archived })
      .pipe(Effect.retry({ times: 2 }));
    yield* archived
      ? change.pipe(
          Effect.catchIf(
            (error) => error.code !== "not_found",
            () => backend.archiveLater(binding),
          ),
        )
      : change.pipe(
          Effect.catchIf(
            (error) => failed === "retry later" && error.code !== "not_found",
            () => backend.unarchiveLater(binding),
          ),
        );
  });

  const started = yield* events.latestSequence();
  /** Archive, Hide and Delete in Matter archive the session; Unarchive and Unhide bring it back. */
  const followThreads = threads.streamStoredEventsFrom({ afterSequence: started }).pipe(
    Stream.runForEach(({ commandId, event }) => {
      const archived =
        event.type === "thread.settled" ||
        event.type === "thread.archived" ||
        event.type === "thread.deleted"
          ? true
          : event.type === "thread.unsettled" || event.type === "thread.unarchived"
            ? false
            : null;
      // A chat Matter filed away by its age stays open on claude.ai.
      if (archived === null || commandId?.startsWith(AUTO_SETTLE_COMMAND)) return Effect.void;
      const { threadId } = event;
      if (event.type === "thread.deleted") {
        return backend.forgetThread(threadId).pipe(Effect.forkIn(scope), Effect.asVoid);
      }
      const bound = claudeCloudSessionsOf(threadId);
      const toArchive = commandId?.startsWith(ARCHIVED_THERE_COMMAND) ? [] : bound;
      return Effect.forEach(toArchive, (sessionId) =>
        setArchived(sessionId, archived, "retry later"),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("claude-cloud.archive-not-sent", { threadId, cause }),
        ),
        Effect.andThen(archived ? backend.dropLaunchBranch(threadId) : Effect.void),
        Effect.forkIn(scope),
        Effect.asVoid,
      );
    }),
    Effect.catchCause((cause) => Effect.logWarning("claude-cloud.threads-not-followed", { cause })),
  );

  const noticed = new Map<string, string>();
  const catchingUp = yield* Semaphore.make(2);

  const catchUp = Effect.fn("ClaudeCloudThreadImport.catchUp")(function* (
    session: ClaudeCloudRemoteSession,
    threadId: ThreadId,
  ) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null || shell.archivedAt !== null) return;
    const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
    if (runs.some((run) => !ThreadManagement.isTerminalRunStatus(run.status))) {
      noticed.delete(session.id);
      return;
    }
    const changedHere =
      (yield* Clock.currentTimeMillis) - (ownChanges.get(session.id) ?? 0) < OWN_CHANGE_MS;
    const binding = yield* backend.bindingOf(session.id);
    if (binding === null) return;
    if (!(yield* runsInClaudeCloudSession(threads, { ...binding, threadId }))) return;
    if (session.state === "archived") {
      if (shell.settledAt !== null) return;
      if (backend.owesUnarchive(session.id)) {
        ownChanges.set(session.id, yield* Clock.currentTimeMillis);
        noticed.delete(session.id);
        return;
      }
      if (changedHere) {
        noticed.delete(session.id);
        return;
      }
      ownChanges.set(session.id, yield* Clock.currentTimeMillis);
      yield* threads.dispatch({
        type: "thread.settle",
        commandId: CommandId.make(`${ARCHIVED_THERE_COMMAND}${session.id}:${session.updatedAt}`),
        threadId,
      });
      return;
    }
    const reader = claudeCloudReaders.get(binding.nativeThreadId);
    if (reader !== undefined) return yield* reader;
    if (
      !claudeCloudSessionIsLive(session) &&
      Date.parse(session.updatedAt) <= DateTime.toEpochMillis(shell.updatedAt)
    ) {
      return;
    }
    const page = yield* sessions.listEventsAfter({
      sessionId: session.id,
      instanceId: session.instanceId,
      afterId: binding.cursor,
    });
    const turns = makeClaudeCloudTurns(binding.turn);
    const typed = page.events.find((event) => {
      const uuid = eventUuid(event);
      return (
        uuid !== null &&
        !binding.seen.includes(uuid) &&
        !turns.knows(event) &&
        typedPromptText(event) !== null
      );
    });
    if (typed === undefined) return;
    yield* backend.takePrompt({
      threadId,
      nativeThreadId: binding.nativeThreadId,
      uuid: eventUuid(typed)!,
      text: typedPromptText(typed)!,
    });
  });

  /** The title claude.ai last had, as far as Matter knows: any other was given there. */
  const titles = new Map<string, string>();

  const rename = (input: Parameters<typeof sessions.renameSession>[0]) =>
    sessions
      .renameSession(input)
      .pipe(Effect.tap(() => Effect.sync(() => titles.set(input.sessionId, input.title))));

  const takeTitle = Effect.fnUntraced(function* (
    { id, title: given, updatedAt }: ClaudeCloudRemoteSession,
    threadId: ThreadId,
  ) {
    const title = given.trim();
    const known = titles.get(id);
    if (title === "" || title === known) return;
    titles.set(id, title);
    if (known === undefined || (yield* threads.getThreadShell(threadId))?.title === title) return;
    const nativeThreadId = claudeCloudNativeThreadOf(id) ?? "";
    if (!(yield* runsInClaudeCloudSession(threads, { threadId, nativeThreadId }))) return;
    yield* threads.dispatch({
      type: "thread.metadata.update",
      commandId: CommandId.make(`claude-cloud-title:${id}:${updatedAt}`),
      threadId,
      title,
    });
  });

  const existing = new Set<string>();
  const threadExists = Effect.fnUntraced(function* (sessionId: string, threadId: string) {
    // A deleted chat's session has no binding left, and is never offered again.
    if (existing.has(threadId) || claudeCloudNativeThreadOf(sessionId) === "") return true;
    const found = yield* Effect.option(threads.getThreadRecords(ThreadId.make(threadId), []));
    if (Option.isSome(found)) existing.add(threadId);
    return Option.isSome(found);
  });

  /**
   * Called with each session a list read shows; reads its log only when it has moved on. Answers
   * whether the session has a thread.
   */
  const notice = Effect.fnUntraced(function* (session: ClaudeCloudRemoteSession) {
    const threadId = claudeCloudThreadOf(session.id);
    if (threadId === undefined || !(yield* threadExists(session.id, threadId))) return false;
    yield* takeTitle(session, ThreadId.make(threadId)).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("claude-cloud.title-not-taken", { threadId, cause }),
      ),
    );
    const state = `${session.state}:${session.updatedAt}`;
    if (noticed.get(session.id) === state) return true;
    noticed.set(session.id, state);
    yield* catchingUp.withPermit(catchUp(session, ThreadId.make(threadId))).pipe(
      Effect.catchCause((cause) => {
        noticed.delete(session.id);
        return Effect.logWarning("claude-cloud.catch-up-failed", { threadId, cause });
      }),
      Effect.forkIn(scope),
    );
    return true;
  });

  /**
   * Waits until the thread and its session are both done, and answers with the last run. After a
   * restart the thread's run reads as ended for a moment, before the next one takes the turn up.
   */
  const lastRun = Effect.fnUntraced(function* (
    threadId: ThreadId,
    session: { readonly sessionId: string; readonly instanceId: ProviderInstanceId },
  ) {
    while (true) {
      const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
      if (
        runs.every((run) => ThreadManagement.isTerminalRunStatus(run.status)) &&
        !claudeCloudSessionIsLive(yield* sessions.getSession(session))
      ) {
        return runs.toSorted((left, right) => left.ordinal - right.ordinal).at(-1);
      }
      yield* Effect.sleep(Duration.seconds(5));
    }
  });

  /**
   * A session an older Matter launched. A live one becomes a thread at once, so its prompts are
   * answered; a chat's own run wakes that chat when it ends, as any subagent does.
   */
  const carryRun = Effect.fn("ClaudeCloudThreadImport.carryRun")(function* (
    tracked: TrackedClaudeCloudSession,
  ) {
    const source =
      tracked.sourceThreadId === null
        ? null
        : yield* threads.getThreadShell(ThreadId.make(tracked.sourceThreadId));
    // An archived or hidden chat no longer owns the run: the user does.
    const parent =
      source === null || source.archivedAt !== null || source.settledAt !== null ? null : source;
    const session = { sessionId: tracked.id, instanceId: tracked.instanceId };
    if (parent === null) {
      if (claudeCloudThreadOf(tracked.id) !== undefined) return;
      if (claudeCloudSessionIsLive(yield* sessions.getSession(session))) yield* open(session);
      return;
    }
    const threadId = yield* open(session, parent.id);
    const run = yield* lastRun(threadId, session);
    const outcome =
      run === undefined || run.status === "completed"
        ? "completed"
        : run.status === "failed"
          ? "failed"
          : "cancelled";
    const { turnItems } = yield* threads.getThreadRecords(threadId, ["turnItems"]);
    const reply = finalReplyText(turnItems) ?? "";
    const ended = { completed: "finished", failed: "failed", cancelled: "was stopped" }[outcome];
    const id = `claude-cloud-carried:${tracked.id}:${tracked.lastMessageAt ?? tracked.createdAt}`;
    yield* cloud.withdrawQueuedReports(tracked.id);
    yield* threads.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(id),
      threadId: parent.id,
      messageId: MessageId.make(id),
      text: [
        `Your Claude Cloud subagent "${tracked.title}" ${ended}. Its thread is ${threadId}; read or continue it with the thread tools.`,
        ...(reply === "" ? [] : [`Its final reply:\n${reply.slice(0, FINAL_REPLY_MAX_CHARS)}`]),
      ].join("\n\n"),
      notification: {
        source: { kind: "subagent", childThreadId: threadId },
        outcome,
        summary: tracked.title,
      },
      attachments: [],
      dispatchMode: { type: "queue_after_active" },
      createdBy: "agent",
      creationSource: "server",
    });
    yield* cloud.recordReportedState(tracked.id, outcome === "failed" ? "failed" : "idle");
  });

  /** Found again on every start until each has reported, so a restart loses none. */
  const carryRuns = Effect.gen(function* () {
    const runs = unreportedRuns(yield* cloud.listSessions(), yield* Clock.currentTimeMillis);
    yield* Effect.forEach(
      runs,
      (tracked) =>
        carryRun(tracked).pipe(
          Effect.retry({ times: 5, schedule: Schedule.spaced("1 minute") }),
          Effect.catchCause((cause) =>
            Effect.logWarning("claude-cloud.run-not-carried", { sessionId: tracked.id, cause }),
          ),
        ),
      { concurrency: "unbounded", discard: true },
    );
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("claude-cloud.runs-not-carried", { cause })),
  );

  yield* followThreads.pipe(Effect.forkIn(scope));
  return { open, notice, carryRuns, setArchived, rename } as const;
});
