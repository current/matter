import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  TurnItemId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  MatterBotAssignment,
  matterBotMainThreadId,
  matterBotTopicThreadId,
  type MatterBot,
} from "@t3tools/contracts/matterNativeBots";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2ThreadShell,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerEnvironmentIdentity } from "../../environment/ServerEnvironment.ts";
import { idleThreadProjection, liveThreadShell } from "../../mcp/McpToolAccess.testkit.ts";
import * as Receipts from "../../orchestration-v2/CommandReceiptStore.ts";
import * as Projection from "../../orchestration-v2/ProjectionStore.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as Assignments from "./MatterBotAssignments.ts";
import * as Database from "./MatterBotDatabase.ts";
import { MatterBotError } from "./MatterBotStore.ts";

const isAssignment = Schema.is(MatterBotAssignment);
const environmentId = EnvironmentId.make("host");
const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId: providerInstanceId, model: "test", options: [] };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const bot = (n: number, handle: string): MatterBot => ({
  id: uuid(n),
  name: handle.toUpperCase(),
  handle,
  rolePrompt: "test",
  avatar: { kind: "mascot", shape: 2, color: "cyan" },
  providerInstanceId,
  model: "test",
  options: [],
  mainThreadId: matterBotMainThreadId(uuid(n)),
  projectId: ProjectId.make("project-" + handle),
  grants: { delegate: true, messageBots: true, createBots: false, browser: false },
  createdBy: "user",
  createdAt: "2026-12-01T00:00:00.000Z",
  enabled: true,
  archivedAt: null,
  usageCap: null,
});
const ana = bot(1, "ana"),
  ben = bot(2, "ben"),
  cy = bot(3, "cy");
const main = ana.mainThreadId!,
  inbox = ben.mainThreadId!;
const x = matterBotTopicThreadId(uuid(4)),
  y = matterBotTopicThreadId(uuid(5));
const scope = (threadId: ThreadId = x) => ({ environmentId, botId: ana.id, threadId });
const db = Layer.mergeAll(
  Database.layer,
  Receipts.layer,
  Projection.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
  Layer.mock(ServerEnvironmentIdentity)({ getEnvironmentId: Effect.succeed(environmentId) }),
  ServerSettingsService.layerTest(),
).pipe(Layer.provideMerge(Sqlite.layerMemory));
const reason = <A>(effect: Effect.Effect<A, MatterBotError>) =>
  Effect.match(effect, { onFailure: (e) => e.reason, onSuccess: () => "accepted" });
type Message = OrchestrationV2ConversationMessage;
type Run = OrchestrationV2Run;
type Assistant = Extract<OrchestrationV2TurnItem, { type: "assistant_message" }>;

// Real projection writes and filtered reads, with only the send to a provider replaced.
const harness = Effect.gen(function* () {
  const store = yield* Projection.ProjectionStoreV2;
  const commands = yield* Receipts.CommandReceiptStoreV2;
  const sql = yield* SqlClient.SqlClient;
  const roster = new Map([ana, ben, cy].map((b) => [b.id, b]));
  const sends: Threads.ThreadManagementSendInput[] = [];
  const delivered: Array<{ run: Run; message: Message }> = [];
  const now = yield* DateTime.now;
  let sequence = 0;
  const event = (threadId: ThreadId) => ({
    id: EventId.make("event-" + ++sequence),
    threadId,
    occurredAt: now,
  });
  const shell = (
    id: ThreadId,
    owner: MatterBot,
    patch: Partial<OrchestrationV2ThreadShell> = {},
  ) => {
    const live = liveThreadShell(id);
    return store.apply({
      ...event(id),
      type: "thread.created",
      payload: idleThreadProjection({
        ...live,
        projectId: owner.projectId!,
        modelSelection,
        activeProviderThreadId: ProviderThreadId.make("provider-" + id),
        lineage: { ...live.lineage, rootThreadId: owner.mainThreadId! },
        ...patch,
      }).thread,
    });
  };
  for (const id of [main, x, y]) yield* shell(id, ana);
  yield* shell(inbox, ben);
  yield* shell(cy.mainThreadId!, cy);
  const message = (payload: Message) =>
    store.apply({ ...event(payload.threadId), type: "message.updated", payload });
  const status = (run: Run, state: Run["status"]) =>
    store.apply({
      ...event(run.threadId),
      type: "run.updated",
      payload: {
        ...run,
        status: state,
        completedAt: Threads.isTerminalRunStatus(state) ? now : null,
      },
    });
  const add = Effect.fn("AssignmentsTest.add")(function* (
    threadId: ThreadId,
    fields: Partial<Message> = {},
    patch: Partial<Run> = {},
  ) {
    const ordinal = ++sequence;
    const run: Run = {
      threadId,
      id: RunId.make("run-" + ordinal),
      ordinal,
      providerInstanceId,
      modelSelection,
      providerThreadId: ProviderThreadId.make("provider-" + threadId),
      activeAttemptId: RunAttemptId.make("attempt-" + ordinal),
      rootNodeId: NodeId.make("node-" + ordinal),
      userMessageId: fields.id ?? MessageId.make("message-" + ordinal),
      status: "running",
      requestedAt: now,
      startedAt: now,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
      ...patch,
    };
    const input: Message = {
      id: run.userMessageId,
      threadId,
      runId: run.id,
      nodeId: run.rootNodeId,
      role: "user",
      createdBy: "user",
      creationSource: "web",
      text: "Ask Ben",
      attachments: [],
      streaming: false,
      createdAt: now,
      updatedAt: now,
      ...fields,
    };
    yield* store.apply({ ...event(threadId), type: "run.created", payload: run });
    yield* message(input);
    return { run, message: input };
  });
  const answer = (run: Run, text: string, patch: Partial<Assistant> = {}) =>
    store.apply({
      ...event(run.threadId),
      type: "turn-item.updated",
      payload: {
        type: "assistant_message",
        id: TurnItemId.make("answer-" + sequence),
        messageId: MessageId.make("answer-" + sequence),
        threadId: run.threadId,
        runId: run.id,
        nodeId: run.rootNodeId,
        providerThreadId: run.providerThreadId,
        providerTurnId: null,
        parentItemId: null,
        nativeItemRef: null,
        ordinal: sequence,
        title: null,
        startedAt: now,
        completedAt: now,
        updatedAt: now,
        status: "completed",
        text,
        streaming: false,
        ...patch,
      },
    });
  const request = Effect.fn("AssignmentsTest.request")(function* (threadId = x) {
    const { run } = yield* add(threadId);
    return { ...scope(threadId), run, text: "Review the draft", targetBotId: ben.id };
  });
  const mode = { fail: "" as "" | "before" | "after" | "rejected" };
  const mock = Layer.mock(Threads.ThreadManagementService)({
    getThreadShell: (id) => store.getThreadShell(id).pipe(Effect.orDie),
    getThreadRecords: (id, fields, filter) =>
      store.getThreadRecords(id, fields, filter).pipe(Effect.orDie),
    getProjectThreadRecords: ({ projectId, threadId }, fields, filter) =>
      store.getThreadRecords(threadId, fields, filter).pipe(
        Effect.orDie,
        Effect.tap((p) => Effect.sync(() => expect(p.thread.projectId).toBe(projectId))),
      ),
    sendToThread: (input) =>
      Effect.gen(function* () {
        sends.push(input);
        const { commandId, threadId, messageId } = input;
        const lost = new Threads.ThreadManagementDurableRunProjectionError({ threadId, messageId });
        if (mode.fail === "before") return yield* lost;
        yield* commands
          .upsert({
            commandId,
            threadId,
            commandType: "message.dispatch",
            resultSequence: sequence,
            status: mode.fail === "rejected" ? "rejected" : "accepted",
            acceptedAt: now,
            error: null,
          })
          .pipe(Effect.orDie);
        if (mode.fail === "rejected") return yield* lost;
        const sent = yield* add(
          threadId,
          {
            id: messageId,
            createdBy: input.createdBy,
            creationSource: input.creationSource,
            senderThreadId: input.senderThreadId,
            text: input.text,
            attachments: input.attachments,
          },
          { status: "queued", startedAt: null },
        ).pipe(Effect.orDie);
        delivered.push(sent);
        if (mode.fail === "after") return yield* lost;
        return {
          ...sent,
          turnItem: null,
          delivery: "queued" as const,
          dispatch: { sequence, storedEvents: [] },
        };
      }),
  });
  const open = Assignments.makeAssignments({
    get: (id) =>
      Effect.suspend(() => {
        const found = roster.get(id);
        return found
          ? Effect.succeed(found)
          : Effect.fail(new MatterBotError({ reason: "not_found" }));
      }),
    modelFor: (b) => ({ instanceId: b.providerInstanceId, model: b.model, options: b.options }),
    attributedText: (label, text) => `From ${label}\n\n${text}`,
  }).pipe(Effect.provide(mock));
  return {
    open,
    service: yield* open,
    roster,
    shell,
    sql,
    mode,
    sends,
    delivered,
    add,
    status,
    message,
    request,
    answer,
  };
});

it.effect(
  "queues once per human input and scopes each result to its exact source topic and target turn",
  () =>
    Effect.gen(function* () {
      const { service, request, sends, delivered, add, status, answer, open, sql } = yield* harness;
      const unrelated = yield* add(inbox, {
        id: MessageId.make("matter-room:other"),
        createdBy: "system",
      });
      const first = yield* request();
      const second = yield* request(y);
      const [a, replay] = yield* Effect.all([service.assign(first), service.assign(first)], {
        concurrency: 2,
      });
      expect(a).toEqual(replay);
      expect(isAssignment(a)).toBe(true);
      expect(a).toMatchObject({
        sourceRunId: first.run.id,
        sourceMessageId: first.run.userMessageId,
        status: "queued",
        answer: null,
      });
      expect(sends).toHaveLength(1);
      expect(sends[0]).toMatchObject({
        mode: "queue",
        threadId: inbox,
        projectId: ben.projectId,
        modelSelection,
        senderThreadId: x,
        createdBy: "agent",
        creationSource: "mcp",
        attachments: [],
        commandId: a.messageId,
        messageId: `matter-assignment:${a.id}`,
        text: expect.stringMatching(/^From @ana\n\n.*\n\nReview the draft$/),
      });
      expect(yield* reason(service.assign({ ...first, targetBotId: cy.id }))).toBe("conflict");
      expect(yield* reason(service.assign({ ...first, text: "Something else" }))).toBe("conflict");
      const b = yield* service.assign(second);
      expect(b.id).not.toBe(a.id);
      expect(yield* service.list({ ...scope(y), assignmentId: a.id })).toEqual([]);
      expect(yield* service.list(scope(main))).toEqual([]);
      yield* answer(unrelated.run, "Other room answer");
      yield* status(unrelated.run, "completed");
      const left = delivered[0]!.run,
        right = delivered[1]!.run;
      yield* status(left, "running");
      yield* status(right, "running");
      const store = yield* Projection.ProjectionStoreV2;
      const occurredAt = yield* DateTime.now;
      const nodeId = NodeId.make("question");
      const requestId = RuntimeRequestId.make("question");
      yield* store.apply({
        type: "node.updated",
        id: EventId.make("node"),
        threadId: inbox,
        occurredAt,
        payload: {
          id: nodeId,
          threadId: inbox,
          runId: left.id,
          parentNodeId: left.rootNodeId,
          rootNodeId: left.rootNodeId!,
          kind: "user_input_request",
          status: "waiting",
          countsForRun: false,
          providerThreadId: left.providerThreadId,
          providerTurnId: null,
          nativeItemRef: null,
          runtimeRequestId: requestId,
          checkpointScopeId: null,
          startedAt: occurredAt,
          completedAt: null,
        },
      });
      yield* store.apply({
        type: "runtime-request.updated",
        id: EventId.make("pending"),
        threadId: inbox,
        occurredAt,
        payload: {
          id: requestId,
          nodeId,
          providerTurnId: null,
          nativeRequestRef: null,
          kind: "user_input",
          status: "pending",
          responseCapability: { type: "message" },
          createdAt: occurredAt,
          resolvedAt: null,
        },
      });
      expect(yield* service.list(scope(y))).toMatchObject([
        { id: b.id, status: "running", answer: null },
      ]);
      yield* answer(right, "@all report B", { phase: "final_answer" });
      yield* status(right, "completed");
      expect(yield* service.list(scope())).toMatchObject([
        { id: a.id, status: "waiting", answer: null },
      ]);
      expect(yield* service.list(scope(y))).toMatchObject([
        { id: b.id, status: "completed", answer: "@all report B" },
      ]);
      yield* answer(left, "x".repeat(5000), { phase: "final_answer" });
      yield* status(left, "completed");
      const reopened = yield* open;
      expect(yield* reopened.assign(first)).toMatchObject({
        id: a.id,
        status: "completed",
        answer: "x".repeat(3999) + "…",
      });
      expect(sends).toHaveLength(2);
      expect(JSON.stringify(yield* sql`SELECT * FROM matter_bot_assignments`)).not.toMatch(
        /Review the draft|report B|xxxxxxxxx/,
      );
      yield* sql`DELETE FROM orchestration_v2_projection_messages WHERE message_id=${first.run.userMessageId}`;
      expect(yield* reopened.list(scope())).toEqual([]);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "bounds the recent list but keeps older receipts addressable only from the originating chat",
  () =>
    Effect.gen(function* () {
      const { service, request, status, sends } = yield* harness;
      const ids: string[] = [];
      for (let i = 0; i < 9; i++) {
        const input = yield* request();
        ids.push((yield* service.assign(input)).id);
        yield* status(input.run, "completed");
      }
      const recent = yield* service.list(scope());
      expect(recent.map((row) => row.id)).toEqual(ids.slice(1).reverse());
      const assignmentId = ids[0]!;
      expect(yield* service.list({ ...scope(), assignmentId })).toMatchObject([
        { id: assignmentId },
      ]);
      expect(yield* service.list({ ...scope(y), assignmentId })).toEqual([]);
      expect(sends).toHaveLength(9);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "requires both source grants, target consent, a live direct chat and an allowed local provider",
  () =>
    Effect.gen(function* () {
      const { service, request, roster, shell, sends, delivered, status, answer } = yield* harness;
      const input = yield* request();
      const denied = reason(service.assign(input));
      expect(
        yield* reason(service.assign({ ...input, environmentId: EnvironmentId.make("other") })),
      ).toBe("forbidden");
      expect(yield* reason(service.assign({ ...input, targetBotId: ana.id }))).toBe(
        "invalid_request",
      );
      expect(
        yield* reason(
          service.assign({
            ...input,
            run: { ...input.run, activeAttemptId: RunAttemptId.make("stale") },
          }),
        ),
      ).toBe("forbidden");
      for (const [owner, grant] of [
        [ana, "delegate"],
        [ana, "messageBots"],
        [ben, "messageBots"],
      ] as const) {
        roster.set(owner.id, { ...owner, grants: { ...owner.grants, [grant]: false } });
        expect(yield* denied).toBe("forbidden");
        roster.set(owner.id, owner);
      }
      roster.set(ben.id, { ...ben, mainThreadId: null });
      expect(yield* denied).toBe("forbidden");
      roster.set(ben.id, ben);
      yield* shell(x, ana, {
        lineage: { rootThreadId: main, parentThreadId: main, relationshipToParent: "subagent" },
      });
      expect(yield* denied).toBe("forbidden");
      yield* shell(x, ana);
      yield* shell(main, ana, { archivedAt: yield* DateTime.now });
      expect(yield* denied).toBe("forbidden");
      yield* shell(main, ana);
      yield* shell(inbox, ben, { linkOrigin: { label: "other", sessionId: "link" } });
      expect(yield* denied).toBe("forbidden");
      yield* shell(inbox, ben);
      const settings = yield* ServerSettingsService;
      yield* settings.updateSettings({
        mattrMultiProviderDelegation: true,
        mattrDelegationExcludedInstanceIds: [providerInstanceId],
      });
      expect(yield* denied).toBe("forbidden");
      expect(sends).toEqual([]);
      yield* settings.updateSettings({ mattrDelegationExcludedInstanceIds: [] });
      const receipt = yield* service.assign(input);
      const run = delivered[0]!.run;
      yield* answer(run, "Private answer");
      yield* status(run, "completed");
      const read = service.list({ ...scope(), assignmentId: receipt.id });
      expect(yield* read).toMatchObject([{ answer: "Private answer" }]);
      for (const patch of [
        { enabled: false },
        { archivedAt: "2026-12-12T00:00:00.000Z" },
        { grants: { ...ben.grants, messageBots: false } },
      ]) {
        roster.set(ben.id, { ...ben, ...patch });
        expect(yield* read).toMatchObject([{ status: "unavailable", answer: null }]);
      }
      roster.set(ben.id, ben);
      yield* shell(inbox, ben, { projectId: ana.projectId! });
      expect(yield* read).toMatchObject([{ status: "unavailable", answer: null }]);
      yield* shell(inbox, ben);
      yield* settings.updateSettings({ mattrDelegationExcludedInstanceIds: [providerInstanceId] });
      expect(yield* read).toMatchObject([{ status: "unavailable", answer: null }]);
      roster.set(ana.id, { ...ana, grants: { ...ana.grants, delegate: false } });
      expect(yield* reason(read)).toBe("forbidden");
      expect(sends).toHaveLength(1);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "uses the recorded human input and its original slot across restarts, and blocks incoming continuations",
  () =>
    Effect.gen(function* () {
      const { add, status, answer, service, delivered, sends } = yield* harness;
      const ask = (run: Run) =>
        service.assign({ ...scope(), run, targetBotId: ben.id, text: "Question" });
      const restart = (parent: Run) =>
        add(
          parent.threadId,
          {
            id: MessageId.make("message:restart-continuation:" + parent.id),
            text: "Continue",
            createdBy: "agent",
            creationSource: "server",
            notification: {
              source: { kind: "system" },
              outcome: "updated",
              summary: "Restarted",
              detail: "Continue",
            },
          },
          { restartContinuationOfRunId: parent.id },
        );
      for (const fields of [
        { createdBy: "agent", creationSource: "mcp", senderThreadId: inbox },
        { createdBy: "system", creationSource: "mcp" },
        {
          createdBy: "user",
          creationSource: "server",
          scheduledTaskId: ScheduledTaskId.make("routine"),
        },
      ] as const) {
        const { run } = yield* add(x, fields);
        expect(yield* reason(ask(run))).toBe("forbidden");
        yield* status(run, "cancelled");
        const resumed = yield* restart(run);
        expect(yield* reason(ask(resumed.run))).toBe("forbidden");
        yield* status(resumed.run, "completed");
      }
      const human = yield* add(x);
      const initial = yield* ask(human.run);
      yield* status(human.run, "cancelled");
      const resumed = yield* restart(human.run);
      expect(yield* ask(resumed.run)).toEqual(initial);
      expect(yield* service.isAssignedRun(x, resumed.run)).toBe(false);
      const incoming = delivered[0]!.run;
      expect(yield* service.isAssignedRun(inbox, incoming)).toBe(true);
      yield* status(incoming, "cancelled");
      const afterRestart = yield* restart(incoming);
      expect(yield* service.isAssignedRun(inbox, afterRestart.run)).toBe(true);
      const recursive = (run: Run) =>
        service.assign({
          environmentId,
          threadId: inbox,
          botId: ben.id,
          run,
          targetBotId: cy.id,
          text: "Pass it on",
        });
      expect(yield* reason(recursive(afterRestart.run))).toBe("forbidden");
      yield* status(afterRestart.run, "failed");
      const afterLimit = yield* add(
        inbox,
        {
          id: MessageId.make(`limit-resume:${inbox}:${afterRestart.run.id}:1000:legacy`),
          createdBy: "agent",
          creationSource: "server",
          text: "Continue where you left off.",
        },
        { usageLimitContinuationOfRunId: afterRestart.run.id },
      );
      expect(yield* service.isAssignedRun(inbox, afterLimit.run)).toBe(true);
      expect(yield* reason(recursive(afterLimit.run))).toBe("forbidden");
      yield* answer(afterLimit.run, "Recovered", { phase: "final_answer" });
      yield* status(afterLimit.run, "completed");
      expect(yield* service.list(scope())).toMatchObject([{ id: initial.id, answer: "Recovered" }]);
      const manual = yield* add(inbox, {}, { manualContinuationOfRunId: afterRestart.run.id });
      expect(yield* service.isAssignedRun(inbox, manual.run)).toBe(true);
      expect(yield* reason(recursive(manual.run))).toBe("forbidden");
      yield* answer(manual.run, "Private follow-up");
      yield* status(manual.run, "completed");
      expect(yield* service.list(scope())).toMatchObject([{ answer: "Recovered" }]);
      expect(sends).toHaveLength(1);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "reconciles lost acknowledgements only with matching receipts and never redispatches",
  () =>
    Effect.gen(function* () {
      const { service, request, open, sends, delivered, status, answer, mode, sql } =
        yield* harness;
      mode.fail = "before";
      const first = yield* request();
      const unknown = yield* service.assign(first);
      expect(unknown.status).toBe("unavailable");
      mode.fail = "";
      expect(yield* (yield* open).assign(first)).toEqual(unknown);
      expect(sends).toHaveLength(1);
      mode.fail = "rejected";
      const second = yield* request(y);
      expect((yield* service.assign(second)).status).toBe("failed");
      expect((yield* (yield* open).assign(second)).status).toBe("failed");
      mode.fail = "after";
      const third = yield* request(main);
      const sent = yield* service.assign(third);
      expect(sent.status).toBe("queued");
      const run = delivered[0]!.run;
      yield* answer(run, "Durable");
      yield* status(run, "completed");
      // What a process loss after the V2 commit but before recording the acknowledgement leaves.
      yield* sql`UPDATE matter_bot_assignments SET target_run_id=NULL,dispatch='reserved' WHERE id=${sent.id}`;
      yield* sql`UPDATE orchestration_command_receipts SET aggregate_id=${x} WHERE command_id=${sent.messageId}`;
      const restarted = yield* open;
      expect(yield* restarted.assign(third)).toMatchObject({ status: "unavailable", answer: null });
      yield* sql`UPDATE orchestration_command_receipts SET aggregate_id=${inbox} WHERE command_id=${sent.messageId}`;
      expect(yield* restarted.assign(third)).toMatchObject({
        id: sent.id,
        status: "completed",
        answer: "Durable",
      });
      expect(sends).toHaveLength(3);
    }).pipe(Effect.provide(db)),
);

it.effect(
  "withholds non-final output, mixed turns, edits, promotions and rolled-back answers",
  () =>
    Effect.gen(function* () {
      const { request, service, delivered, answer, message, status, add } = yield* harness;
      const first = yield* request();
      yield* service.assign(first);
      const sent = delivered[0]!;
      const { run } = sent;
      const read = service.list(scope());
      yield* status(run, "completed");
      for (const patch of [
        { phase: "commentary" },
        { phase: "partial_answer" },
        { delivery: "async" },
        { status: "failed" },
        { phase: "final_answer", streaming: true },
        { phase: "final_answer", status: "running" },
      ] as const) {
        yield* answer(run, "Private progress", patch);
        expect(yield* read).toMatchObject([{ status: "completed", answer: null }]);
      }
      yield* answer(run, "(pass)");
      expect(yield* read).toMatchObject([{ status: "completed", answer: null }]);
      yield* answer(run, "Final", { phase: "final_answer" });
      for (const state of ["failed", "interrupted", "cancelled", "rolled_back"] as const) {
        yield* status(run, state);
        expect(yield* read).toMatchObject([
          { status: state === "rolled_back" ? "unavailable" : state, answer: null },
        ]);
      }
      yield* status(run, "completed");
      yield* message({ ...sent.message, text: "Edited in the queue" });
      expect(yield* read).toMatchObject([{ status: "unavailable", answer: null }]);
      const other = yield* add(inbox);
      yield* message({ ...sent.message, runId: other.run.id });
      yield* answer(other.run, "Other conversation");
      expect(yield* service.isAssignedRun(inbox, other.run)).toBe(true);
      expect(yield* read).toMatchObject([{ status: "unavailable", answer: null }]);
      yield* message(sent.message);
      yield* message({ ...other.message, runId: run.id });
      expect(yield* read).toMatchObject([{ status: "unavailable", answer: null }]);
    }).pipe(Effect.provide(db)),
);
