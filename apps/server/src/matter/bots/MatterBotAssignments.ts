// oxlint-disable effecttsgo/node-builtin-import -- Store SHA-256 fingerprints instead of copies of the brief and the delivered message.
import * as NodeCrypto from "node:crypto";
import {
  CommandId,
  MessageId,
  type EnvironmentId,
  type ProjectId,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  MATTER_BOT_ASSIGNMENT_INTRO,
  matterBotMainThreadId,
  MatterBotMessageRequest,
  type MatterBot,
  type MatterBotAssignment,
} from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  isMatterBotDirectChat,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { resolveProjectProviderInstanceEnabled } from "@t3tools/contracts/settings";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as KeyedLock from "@t3tools/shared/KeyedLock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerEnvironmentIdentity } from "../../environment/ServerEnvironment.ts";
import * as Threads from "../../orchestration-v2/ThreadManagementService.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { matterDelegationExcludes } from "../delegation/matterDelegationPolicy.ts";
import { isPass } from "./matterBotRoomLogic.ts";
import { MatterBotError } from "./MatterBotStore.ts";

interface Source {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
  readonly threadId: ThreadId;
}
interface AssignInput extends Source {
  readonly run: OrchestrationV2Run;
  readonly targetBotId: string;
  readonly text: string;
}
interface AssignmentRow {
  readonly id: string;
  readonly environment_id: EnvironmentId;
  readonly source_bot_id: string;
  readonly source_project_id: ProjectId;
  readonly source_thread_id: ThreadId;
  readonly source_message_id: MessageId;
  readonly source_run_id: RunId;
  readonly brief_digest: string;
  readonly target_bot_id: string;
  readonly target_name: string;
  readonly target_handle: string;
  readonly target_project_id: ProjectId;
  readonly target_thread_id: ThreadId;
  readonly target_instance_id: ProviderInstanceId;
  readonly message_id: MessageId;
  readonly delivery_digest: string;
  readonly target_run_id: RunId | null;
  readonly dispatch: "reserved" | "accepted" | "rejected";
  readonly created_at: string;
}

const MAX_HOPS = 16;
const validBrief = Schema.is(MatterBotMessageRequest.fields.text);
const digest = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");
const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
const threadError = (cause: unknown) => new MatterBotError({ reason: "thread", cause });
const forbidden = () => new MatterBotError({ reason: "forbidden" });
const parentOf = (run: OrchestrationV2Run) =>
  run.restartContinuationOfRunId ??
  run.usageLimitContinuationOfRunId ??
  run.manualContinuationOfRunId;

function automaticContinuation(
  run: OrchestrationV2Run,
  message: OrchestrationV2ConversationMessage,
) {
  if (
    run.manualContinuationOfRunId ||
    message.createdBy !== "agent" ||
    message.creationSource !== "server" ||
    message.senderThreadId ||
    message.context ||
    message.attachments.length
  )
    return false;
  if (run.restartContinuationOfRunId)
    return (
      !run.usageLimitContinuationOfRunId &&
      message.id === `message:restart-continuation:${run.restartContinuationOfRunId}` &&
      message.notification?.source.kind === "system" &&
      message.notification.detail === message.text
    );
  return (
    !!run.usageLimitContinuationOfRunId &&
    !message.notification &&
    message.text === "Continue where you left off." &&
    message.id.startsWith(`limit-resume:${run.threadId}:${run.usageLimitContinuationOfRunId}:`)
  );
}

function matchesDelivery(
  row: AssignmentRow,
  run: OrchestrationV2Run,
  message: OrchestrationV2ConversationMessage,
) {
  return (
    run.threadId === row.target_thread_id &&
    (!row.target_run_id || row.target_run_id === run.id) &&
    !parentOf(run) &&
    run.userMessageId === row.message_id &&
    run.providerInstanceId === row.target_instance_id &&
    message.id === row.message_id &&
    message.threadId === row.target_thread_id &&
    message.runId === run.id &&
    message.role === "user" &&
    message.createdBy === "agent" &&
    message.creationSource === "mcp" &&
    message.senderThreadId === row.source_thread_id &&
    !message.notification &&
    !message.context &&
    !message.attachments.length &&
    digest(message.text) === row.delivery_digest
  );
}

export const makeAssignments = Effect.fn("MatterBotAssignments.make")(function* (bots: {
  readonly get: (id: string) => Effect.Effect<MatterBot, MatterBotError>;
  readonly modelFor: (bot: MatterBot) => ModelSelection;
  readonly attributedText: (label: string, text: string) => string;
}) {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* Threads.ThreadManagementService;
  const identity = Option.getOrUndefined(yield* Effect.serviceOption(ServerEnvironmentIdentity));
  const settings = Option.getOrUndefined(yield* Effect.serviceOption(ServerSettingsService));
  const lock = yield* KeyedLock.make<ThreadId>();

  const chat = Effect.fn("MatterBotAssignments.chat")(function* (
    botId: string,
    threadId: ThreadId,
  ) {
    const bot = yield* bots.get(botId);
    const main = bot.mainThreadId;
    if (
      bot.id !== botId ||
      !bot.enabled ||
      bot.archivedAt ||
      !bot.grants.messageBots ||
      main !== matterBotMainThreadId(botId)
    )
      return yield* forbidden();
    const shell = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(threadError));
    if (
      !shell ||
      shell.id !== threadId ||
      !isMatterBotDirectChat(shell, main) ||
      shell.handoff?.state === "departing" ||
      (bot.projectId !== null && shell.projectId !== bot.projectId)
    )
      return yield* forbidden();
    if (threadId !== main) {
      const parent = yield* threads.getThreadShell(main).pipe(Effect.mapError(threadError));
      if (
        !threadId.startsWith("matter-topic-") ||
        !parent ||
        parent.id !== main ||
        parent.projectId !== shell.projectId ||
        parent.handoff?.state === "departing" ||
        !isMatterBotDirectChat(parent, main)
      )
        return yield* forbidden();
    }
    return { bot, shell };
  });

  const source = Effect.fn("MatterBotAssignments.source")(function* (input: Source) {
    if (!identity || (yield* identity.getEnvironmentId) !== input.environmentId)
      return yield* forbidden();
    const origin = yield* chat(input.botId, input.threadId);
    if (!origin.bot.grants.delegate) return yield* forbidden();
    return origin;
  });
  const target = Effect.fn("MatterBotAssignments.target")(function* (
    id: string,
    expected?: AssignmentRow,
  ) {
    const peer = yield* chat(id, matterBotMainThreadId(id));
    if (
      !settings ||
      (expected &&
        (peer.shell.id !== expected.target_thread_id ||
          peer.shell.projectId !== expected.target_project_id ||
          peer.bot.providerInstanceId !== expected.target_instance_id))
    )
      return yield* forbidden();
    const current = yield* settings.getSettings.pipe(Effect.mapError(storage));
    const instance = peer.bot.providerInstanceId;
    if (
      matterDelegationExcludes(current, instance) ||
      !resolveProjectProviderInstanceEnabled(current, peer.shell.projectId, instance)
    )
      return yield* forbidden();
    return peer;
  });

  // A promoted queue entry can keep its message id but become a steer in someone else's run.
  const isAssignedRun = Effect.fn("MatterBotAssignments.isAssignedRun")(function* (
    threadId: ThreadId,
    run: OrchestrationV2Run,
  ): Effect.fn.Return<boolean, MatterBotError> {
    let current = run;
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      if (current.threadId !== threadId) return yield* forbidden();
      const [assigned] = yield* sql`SELECT 1 FROM matter_bot_assignments
        WHERE message_id=${current.userMessageId} AND target_thread_id=${threadId}
          AND (target_run_id IS NULL OR target_run_id=${current.id})
        UNION ALL
        SELECT 1 FROM orchestration_v2_projection_messages m
        WHERE m.thread_id=${threadId} AND m.run_id=${current.id} AND m.role='user'
          AND m.message_id GLOB 'matter-assignment:*'
          AND json_extract(m.payload_json,'$.createdBy')='agent'
          AND json_extract(m.payload_json,'$.creationSource')='mcp'
          AND json_extract(m.payload_json,'$.senderThreadId') IS NOT NULL LIMIT 1`.pipe(
        Effect.mapError(storage),
      );
      if (assigned) return true;
      const parent = parentOf(current);
      if (!parent) return false;
      const { runs } = yield* threads
        .getThreadRecords(threadId, ["runs"], { runIds: [parent] })
        .pipe(Effect.mapError(threadError));
      const ancestor = runs.find((r) => r.id === parent);
      if (!ancestor) return yield* forbidden();
      current = ancestor;
    }
    return yield* forbidden();
  });

  // Only a sole, unchanged input can own a result. An unread steer may have moved to another run.
  const turn = Effect.fn("MatterBotAssignments.turn")(function* (
    projectId: ProjectId,
    threadId: ThreadId,
    key: { runId: RunId } | { messageId: MessageId },
  ) {
    const { runs, messages } = yield* threads
      .getProjectThreadRecords(
        { projectId, threadId },
        ["runs", "messages"],
        "runId" in key
          ? {
              runIds: [key.runId],
              messageRunIds: [key.runId],
              messageRoles: ["user"],
              recentMessageLimit: 1,
            }
          : { runForMessageId: key.messageId, messageIds: [key.messageId] },
      )
      .pipe(Effect.mapError(threadError));
    const [run] = runs;
    const [message] = messages;
    if (
      !run ||
      runs.length !== 1 ||
      run.threadId !== threadId ||
      run.unattended ||
      run.delegatedTaskId ||
      run.steerWhenReadyRunId ||
      !message ||
      messages.length !== 1 ||
      message.role !== "user" ||
      message.streaming ||
      message.threadId !== threadId ||
      message.runId !== run.id ||
      message.id !== run.userMessageId ||
      ("runId" in key ? run.id !== key.runId : message.id !== key.messageId) ||
      message.scheduledTaskId ||
      message.linkedSender ||
      message.idleCompaction ||
      message.workflowScript ||
      message.delegatedCompletion ||
      message.context?.guest
    )
      return yield* forbidden();
    const [mixed] = yield* sql`SELECT 1 FROM orchestration_v2_projection_messages
      WHERE run_id=${run.id} AND thread_id=${threadId} AND role='user' AND message_id<>${run.userMessageId}
      UNION ALL
      SELECT 1 FROM orchestration_v2_projection_turn_items
      WHERE run_id=${run.id} AND thread_id=${threadId} AND type='user_message'
        AND (json_extract(payload_json,'$.messageId') IS NOT ${run.userMessageId}
          OR json_extract(payload_json,'$.inputIntent') NOT IN ('turn_start','queued_turn'))
      LIMIT 1`.pipe(Effect.mapError(storage));
    if (mixed) return yield* forbidden();
    return { run, message };
  });

  const humanRequest = Effect.fn("MatterBotAssignments.humanRequest")(function* (
    input: AssignInput,
  ) {
    const { bot, shell } = yield* source(input);
    if (
      input.run.threadId !== shell.id ||
      shell.activeRunId !== input.run.id ||
      !shell.activeProviderThreadId
    )
      return yield* forbidden();
    let id = input.run.id;
    let child: OrchestrationV2Run | undefined;
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      const { run, message } = yield* turn(shell.projectId, shell.id, { runId: id });
      if (
        child &&
        (run.ordinal >= child.ordinal ||
          run.status === "rolled_back" ||
          !Threads.isTerminalRunStatus(run.status))
      )
        return yield* forbidden();
      if (
        hop === 0 &&
        (!run.activeAttemptId ||
          run.activeAttemptId !== input.run.activeAttemptId ||
          run.providerThreadId !== shell.activeProviderThreadId ||
          run.providerThreadId !== input.run.providerThreadId ||
          run.providerInstanceId !== shell.providerInstanceId ||
          run.providerInstanceId !== input.run.providerInstanceId ||
          run.userMessageId !== input.run.userMessageId ||
          run.completedAt !== null ||
          (run.status !== "running" && run.status !== "waiting"))
      )
        return yield* forbidden();
      const parent = parentOf(run);
      if (!parent) {
        if (
          message.createdBy !== "user" ||
          message.senderThreadId ||
          message.notification ||
          !["web", "mobile", "server"].includes(message.creationSource)
        )
          return yield* forbidden();
        return { bot, projectId: shell.projectId, messageId: message.id };
      }
      if (!automaticContinuation(run, message)) return yield* forbidden();
      child = run;
      id = parent;
    }
    return yield* forbidden();
  });

  // Restart and reset-time recovery have server-issued message ids. Look them up by key,
  // then check the actual parent edge. A manual resume never supplies an assignment result.
  const continuation = Effect.fn("MatterBotAssignments.continuation")(function* (
    run: OrchestrationV2Run,
  ) {
    const prefix = `limit-resume:${run.threadId}:${run.id}`;
    const children = yield* sql<{ message_id: MessageId }>`
      SELECT message_id FROM orchestration_v2_projection_messages
      WHERE +thread_id=${run.threadId} AND (message_id=${`message:restart-continuation:${run.id}`}
        OR (message_id>=${prefix + ":"} AND message_id<${prefix + ";"}))
      LIMIT 2`.pipe(Effect.mapError(storage));
    if (children.length > 1) return yield* forbidden();
    return children[0]?.message_id;
  });

  const answer = Effect.fn("MatterBotAssignments.answer")(function* (run: OrchestrationV2Run) {
    // Providers that omit phase can still finish with text. Later work makes that text a progress note.
    const [last] = yield* sql<{ text: string | null }>`
      SELECT CASE WHEN type='assistant_message' AND status='completed' AND parent_item_id IS NULL
            AND provider_thread_id IS ${run.providerThreadId}
            AND json_extract(payload_json,'$.streaming')=0
            AND json_extract(payload_json,'$.delivery') IS NULL
            AND coalesce(json_extract(payload_json,'$.phase'),'final_answer')='final_answer'
          THEN substr(json_extract(payload_json,'$.text'),1,4001) END AS text
      FROM orchestration_v2_projection_turn_items
      WHERE run_id=${run.id} AND thread_id=${run.threadId}
        AND type NOT IN ('checkpoint','notification','system_notice','compaction')
      ORDER BY ordinal DESC,turn_item_id DESC LIMIT 1`.pipe(Effect.mapError(storage));
    const text = last?.text?.trim();
    if (!text || isPass(text)) return null;
    return text.length <= 4000 ? text : text.slice(0, 3999).toWellFormed() + "…";
  });

  const bind = Effect.fn("MatterBotAssignments.bind")(function* (
    row: AssignmentRow,
    run: OrchestrationV2Run,
  ) {
    const [bound] =
      yield* sql`UPDATE matter_bot_assignments SET target_run_id=${run.id}, dispatch='accepted'
      WHERE id=${row.id} AND (dispatch='reserved' OR target_run_id=${run.id}) RETURNING id`.pipe(
        Effect.mapError(storage),
      );
    if (!bound) return yield* forbidden();
  });

  const outcome = Effect.fn("MatterBotAssignments.outcome")(function* (
    row: AssignmentRow,
  ): Effect.fn.Return<Pick<MatterBotAssignment, "status" | "answer">, MatterBotError> {
    if (row.dispatch === "rejected") return { status: "failed", answer: null };
    if (!row.target_run_id) {
      const [receipt] = yield* sql<{
        status: string;
      }>`SELECT status FROM orchestration_command_receipts
        WHERE command_id=${row.message_id} AND aggregate_kind='thread'
          AND aggregate_id=${row.target_thread_id} AND command_type='message.dispatch'`.pipe(
        Effect.mapError(storage),
      );
      if (receipt?.status === "rejected") return { status: "failed", answer: null };
      if (receipt?.status !== "accepted") return yield* forbidden();
    }
    const root = yield* turn(
      row.target_project_id,
      row.target_thread_id,
      row.target_run_id ? { runId: row.target_run_id } : { messageId: row.message_id },
    );
    if (!matchesDelivery(row, root.run, root.message)) return yield* forbidden();
    if (!row.target_run_id) yield* bind(row, root.run);
    let current = root.run;
    for (let hop = 0; hop < MAX_HOPS; hop++) {
      if (current.status === "rolled_back") return yield* forbidden();
      if (current.status === "queued" || current.status === "waiting")
        return { status: current.status, answer: null };
      if (!Threads.isTerminalRunStatus(current.status)) {
        // The run can still be running while one of its nodes waits for approval.
        const [pending] = yield* sql`SELECT 1 FROM orchestration_v2_projection_runtime_requests r
          JOIN orchestration_v2_projection_nodes n ON n.node_id=r.node_id
          WHERE r.thread_id=${current.threadId} AND r.status='pending' AND r.kind<>'auth_refresh'
            AND n.thread_id=r.thread_id AND n.run_id=${current.id} LIMIT 1`.pipe(
          Effect.mapError(storage),
        );
        return { status: pending ? "waiting" : "running", answer: null };
      }
      const messageId = yield* continuation(current);
      if (!messageId)
        return {
          status: current.status,
          answer: current.status === "completed" ? yield* answer(current) : null,
        };
      const next = yield* turn(row.target_project_id, row.target_thread_id, { messageId });
      if (
        parentOf(next.run) !== current.id ||
        next.run.ordinal <= current.ordinal ||
        next.run.providerInstanceId !== row.target_instance_id ||
        !automaticContinuation(next.run, next.message)
      )
        return yield* forbidden();
      current = next.run;
    }
    return yield* forbidden();
  });

  const receipt = Effect.fn("MatterBotAssignments.receipt")(function* (
    row: AssignmentRow,
  ): Effect.fn.Return<MatterBotAssignment, MatterBotError> {
    const result = yield* Effect.gen(function* () {
      yield* target(row.target_bot_id, row);
      const state = yield* outcome(row);
      if (state.answer !== null) yield* target(row.target_bot_id, row);
      return state;
    }).pipe(Effect.orElseSucceed(() => ({ status: "unavailable" as const, answer: null })));
    return {
      id: row.id,
      sourceThreadId: row.source_thread_id,
      sourceRunId: row.source_run_id,
      sourceMessageId: row.source_message_id,
      botId: row.target_bot_id,
      name: row.target_name,
      handle: row.target_handle,
      threadId: row.target_thread_id,
      messageId: row.message_id,
      createdAt: row.created_at,
      ...result,
    };
  });

  const list = Effect.fn("MatterBotAssignments.list")(function* (
    input: Source & { readonly assignmentId?: string },
  ): Effect.fn.Return<readonly MatterBotAssignment[], MatterBotError> {
    const { shell } = yield* source(input);
    const rows = yield* sql<AssignmentRow>`SELECT * FROM matter_bot_assignments
      WHERE environment_id=${input.environmentId} AND source_bot_id=${input.botId}
        AND source_thread_id=${input.threadId} AND source_project_id=${shell.projectId}
        ${input.assignmentId === undefined ? sql`` : sql`AND id=${input.assignmentId}`}
      ORDER BY created_at DESC,rowid DESC LIMIT 8`.pipe(Effect.mapError(storage));
    const results = yield* Effect.forEach(rows, receipt);
    if (rows.length && (yield* source(input)).shell.projectId !== shell.projectId)
      return yield* forbidden();
    return results;
  });

  // Only the inserter may send. A lost acknowledgement is reconciled from V2, never retried.
  const reserve = Effect.fn("MatterBotAssignments.reserve")(
    function* (candidate: AssignmentRow) {
      const [inserted] =
        yield* sql`INSERT INTO matter_bot_assignments ${sql.insert({ ...candidate })}
      ON CONFLICT(source_message_id,environment_id,source_thread_id) DO NOTHING RETURNING id`;
      if (inserted) return { row: candidate, reserved: true };
      const [row] = yield* sql<AssignmentRow>`SELECT * FROM matter_bot_assignments
      WHERE environment_id=${candidate.environment_id} AND source_bot_id=${candidate.source_bot_id}
        AND source_thread_id=${candidate.source_thread_id} AND source_message_id=${candidate.source_message_id}
        AND source_project_id=${candidate.source_project_id}`;
      return { row, reserved: false };
    },
    (effect) => sql.withTransaction(effect).pipe(Effect.mapError(storage)),
  );

  const assign = Effect.fn("MatterBotAssignments.assign")(
    function* (input: AssignInput): Effect.fn.Return<MatterBotAssignment, MatterBotError> {
      const text = input.text.trim();
      if (!validBrief(text) || input.botId === input.targetBotId)
        return yield* new MatterBotError({ reason: "invalid_request" });
      const origin = yield* humanRequest(input);
      const peer = yield* target(input.targetBotId);
      const id = yield* randomUuidV4;
      const messageId = MessageId.make(`matter-assignment:${id}`);
      const body = bots.attributedText(`@${origin.bot.handle}`, MATTER_BOT_ASSIGNMENT_INTRO + text);
      const brief = digest(text);
      const { row, reserved } = yield* reserve({
        id,
        environment_id: input.environmentId,
        source_bot_id: input.botId,
        source_project_id: origin.projectId,
        source_thread_id: input.threadId,
        source_message_id: origin.messageId,
        source_run_id: input.run.id,
        brief_digest: brief,
        target_bot_id: peer.bot.id,
        target_name: peer.bot.name,
        target_handle: peer.bot.handle,
        target_project_id: peer.shell.projectId,
        target_thread_id: peer.shell.id,
        target_instance_id: peer.bot.providerInstanceId,
        message_id: messageId,
        delivery_digest: digest(body),
        target_run_id: null,
        dispatch: "reserved",
        created_at: DateTime.formatIso(yield* DateTime.now),
      });
      if (!row || row.target_bot_id !== input.targetBotId || row.brief_digest !== brief)
        return yield* new MatterBotError({ reason: "conflict" });
      if (reserved) {
        const reject = sql`UPDATE matter_bot_assignments SET dispatch='rejected'
          WHERE id=${id} AND dispatch='reserved'`.pipe(Effect.mapError(storage));
        const { bot, shell } = yield* Effect.gen(function* () {
          const live = yield* humanRequest(input);
          if (
            live.projectId !== origin.projectId ||
            live.messageId !== origin.messageId ||
            live.bot.handle !== origin.bot.handle
          )
            return yield* forbidden();
          return yield* target(input.targetBotId, row);
        }).pipe(Effect.tapError(() => reject));
        const sent = yield* Effect.result(
          threads.sendToThread({
            threadId: shell.id,
            projectId: shell.projectId,
            commandId: CommandId.make(messageId),
            messageId,
            modelSelection: bots.modelFor(bot),
            mode: "queue",
            createdBy: "agent",
            creationSource: "mcp",
            senderThreadId: input.threadId,
            attachments: [],
            text: body,
          }),
        );
        if (sent._tag === "Success") {
          if (!matchesDelivery(row, sent.success.run, sent.success.message))
            return yield* forbidden();
          yield* bind(row, sent.success.run);
        } else {
          switch (sent.failure._tag) {
            case "OrchestratorThreadAboveModeLimitError":
            case "OrchestratorRuntimeModeAboveCeilingError":
              // The MCP access guard translates a commit-time mode refusal on the error path.
              yield* reject;
              return yield* forbidden();
            case "ThreadManagementProviderInstanceDisabledError":
            case "ThreadManagementWorktreeRestoreError":
            case "ThreadManagementThreadArchivedError":
              yield* reject;
              break;
          }
        }
      }
      const [result] = yield* list({ ...input, assignmentId: row.id });
      if (!result) return yield* forbidden();
      return result;
    },
    (effect, input) => lock.withLock(input.threadId, effect),
  );

  return { assign, list, isAssignedRun };
});
