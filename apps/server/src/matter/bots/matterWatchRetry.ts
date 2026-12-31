// oxlint-disable effecttsgo/node-builtin-import -- Bind the exact review to this host process and operator without persisting the prompt.
import * as NodeCrypto from "node:crypto";
import { CommandId, MessageId, type ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type {
  MatterRoutineRetryRequest,
  MatterRoutineRetryResponse,
} from "@t3tools/contracts/matterRoutineTriggers";
import {
  scheduledTaskThreadMode,
  type ScheduledTask,
  type ScheduledTaskError,
} from "@t3tools/contracts/scheduledTask";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import type { makeRoutineAccess } from "./matterBotRoutines.ts";
import { readWatchReplySource } from "./matterWatchReplySource.ts";
import * as WatchTurns from "./matterWatchTurns.ts";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

type Dependencies = {
  sql: SqlClient.SqlClient;
  load: (
    id: ScheduledTaskId,
  ) => Effect.Effect<ScheduledTask | null, ScheduledTaskError | SqlError.SqlError>;
  busy: (id: ScheduledTaskId) => Effect.Effect<boolean>;
  access: Effect.Success<typeof makeRoutineAccess>["check"];
  gmailGranted: (botId: string, email: string) => Effect.Effect<boolean>;
  send: ThreadManagementService["Service"]["sendToThread"];
  turns: Effect.Success<ReturnType<typeof WatchTurns.make>>;
  notify: Effect.Effect<void>;
};

export function makeWatchRetry({
  sql,
  load,
  busy,
  access,
  gmailGranted,
  send,
  turns,
  notify,
}: Dependencies) {
  const key = NodeCrypto.randomBytes(32);
  return Effect.fn("MatterWatchTurns.retry")(function* (
    request: MatterRoutineRetryRequest,
    viewer: string,
  ): Effect.fn.Return<MatterRoutineRetryResponse, SqlError.SqlError | ScheduledTaskError> {
    const { environmentId, taskId, botId, messageId } = request;
    const source = { environmentId, taskId, botId, messageId };
    const unavailable = { ...source, status: "unavailable" as const };
    const threadId = matterBotMainThreadId(botId);

    const lookup = Effect.gen(function* () {
      const task = yield* load(taskId);
      if (
        task?.botId !== botId ||
        task.threadId !== threadId ||
        task.matterWatch?.retry?.sourceMessageId !== messageId ||
        task.matterWatch.lastProblem?.messageId !== messageId
      )
        return null;
      return task;
    });
    const destination = Effect.fnUntraced(function* (task: ScheduledTask) {
      const trigger = task.matterTrigger;
      if (
        !task.enabled ||
        task.lastRunStatus === "running" ||
        task.matterWatch?.lastTurn?.status === "accepted" ||
        task.matterWatch?.lastTurn?.status === "dispatching" ||
        (trigger?.type !== "watch" && trigger?.type !== "gmail") ||
        (yield* busy(taskId)) ||
        (trigger.type === "gmail" && !(yield* gmailGranted(botId, trigger.email)))
      )
        return null;
      const current = yield* access(task, DateTime.toEpochMillis(yield* DateTime.now)).pipe(
        Effect.orElseSucceed(() => null),
      );
      return current?.modelSelection ?? null;
    });

    const task = yield* lookup;
    if (!task) return unavailable;
    const prior = task.matterWatch?.retry?.turn;
    if (prior) return { ...source, status: "recorded", turn: prior };
    const modelSelection = yield* destination(task);
    if (!modelSelection) return unavailable;

    const prepare = Effect.gen(function* () {
      const live = yield* lookup;
      if (!live) return unavailable;
      const turn = live.matterWatch?.retry?.turn;
      if (turn) return { ...source, status: "recorded" as const, turn };
      if (
        live.createdAt !== task.createdAt ||
        live.updatedAt !== task.updatedAt ||
        live.projectId !== task.projectId ||
        !live.enabled ||
        live.lastRunStatus === "running"
      )
        return unavailable;
      const text = yield* readWatchReplySource(sql, live, messageId);
      if (!text) return unavailable;
      const reviewKey = NodeCrypto.createHmac("sha256", key)
        .update(
          encode([
            viewer,
            source,
            live.createdAt,
            live.updatedAt,
            live.projectId,
            live.matterTrigger,
            live.matterWatch?.lastProblem,
            modelSelection,
            text,
          ]),
        )
        .digest("hex");
      if (request.action === "review")
        return { ...source, status: "ready" as const, text, reviewKey };
      if (request.reviewKey !== reviewKey) return unavailable;

      // Both rows commit before dispatch. A restart can only reconcile this attempt.
      const now = yield* DateTime.now;
      const fire = WatchTurns.retryFireKey(taskId, DateTime.toEpochMillis(now), messageId);
      const commandId = CommandId.make(`scheduled-task:${fire}`);
      const retryId = MessageId.make(`scheduled-task-message:${fire}`);
      yield* sql`INSERT INTO matter_routine_watch_turns
        (task_id,bot_id,project_id,thread_id,task_updated_at,started_at,command_id,message_id,status)
        VALUES(${taskId},${botId},${live.projectId},${threadId},${live.updatedAt},
          ${DateTime.formatIso(now)},${commandId},${retryId},'dispatching')`;
      yield* sql`INSERT INTO matter_routine_reply_retries(source_id,retry_id) VALUES(${messageId},${retryId})`;
      return { status: "reserved" as const, text, commandId, retryId };
    });

    return yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const result = yield* sql.withTransaction(prepare);
        if (result.status !== "reserved") return result;
        const dispatch = yield* Effect.exit(
          restore(
            Effect.gen(function* () {
              const live = yield* lookup;
              if (
                !live ||
                live.matterWatch?.retry?.turn?.messageId !== result.retryId ||
                live.updatedAt !== task.updatedAt ||
                live.createdAt !== task.createdAt ||
                live.projectId !== task.projectId ||
                encode(yield* destination(live)) !== encode(modelSelection) ||
                (yield* readWatchReplySource(sql, live, messageId)) !== result.text
              )
                return false;
              yield* send({
                commandId: result.commandId,
                messageId: result.retryId,
                threadId,
                projectId: live.projectId,
                scheduledTaskId: taskId,
                ...WatchTurns.routineTurnFields(live),
                modelSelection,
                text: result.text,
                attachments: [],
                mode: "queue",
                refuseWhileRequestPending: { clearedRemoteTaskIds: [] },
                ...(scheduledTaskThreadMode(live) === "fresh_session"
                  ? { freshContext: true }
                  : {}),
                createdBy: live.createdBy,
                creationSource: live.creationSource,
              });
              return true;
            }),
          ),
        );
        const receipt = yield* sql.withTransaction(
          turns.dispatched(
            result.commandId,
            Exit.isFailure(dispatch) ? "interrupted" : dispatch.value ? "sent" : "failed",
          ),
        );
        // A schedule update can dismiss the review and abort its HTTP request.
        // Register the observer in the scheduler scope before publishing that update.
        if (receipt?.status === "accepted") yield* turns.observe(receipt);
        yield* notify;
        const turn = (yield* lookup)?.matterWatch?.retry?.turn;
        return turn?.messageId === result.retryId
          ? { ...source, status: "recorded" as const, turn }
          : unavailable;
      }),
    );
  });
}
