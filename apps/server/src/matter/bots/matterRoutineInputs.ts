import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { isMatterBotDirectChat } from "@t3tools/contracts/orchestrationV2";
import {
  MatterRoutineInputFiles,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskWithInputsUpsertInput,
} from "@t3tools/contracts/scheduledTask";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ServerConfig } from "../../config.ts";
import * as Claims from "../../orchestration-v2/AttachmentClaims.ts";
import {
  ThreadManagementService,
  type ThreadManagementSendInput,
} from "../../orchestration-v2/ThreadManagementService.ts";
import { sendClaimedToThread } from "../../orchestration-v2/ThreadMessageIntake.ts";
import { ensureRoutineInputGuard } from "./MatterBotDatabase.ts";
import { MatterBotService } from "./MatterBotService.ts";
import { MatterBotArtifacts } from "./artifacts/MatterBotArtifacts.ts";
import { artifactReplyFile } from "./artifacts/artifactReplyFile.ts";
import { stageArtifactFile } from "./artifacts/stageArtifactFile.ts";

export type Selection = Omit<ScheduledTaskWithInputsUpsertInput, "task">;
type Inputs = NonNullable<ScheduledTask["matterInputs"]>;
const isInputFiles = Schema.is(MatterRoutineInputFiles);
const encodeFiles = Schema.encodeSync(Schema.fromJsonString(MatterRoutineInputFiles));
export const changed = "This automation changed. Reopen it to review its saved inputs.";
const unavailable =
  "A saved input is unavailable. Replace or remove it in Automations before running again.";
const invalidTarget = "Saved inputs require a timed automation in the original bot’s main chat.";
const stagingFailed =
  "Could not copy the saved inputs into the bot’s main chat. Check the host and try again.";
export const hasInputs = (task: Pick<ScheduledTask, "matterInputs"> | null) =>
  !!(task?.matterInputs?.files.length || task?.matterInputs?.invalid);

export function selectionError(
  input: ScheduledTaskUpsertInput,
  prior: ScheduledTask | null,
  selection: Selection | undefined,
) {
  if (!selection)
    return hasInputs(prior)
      ? "Use a current Automations editor to update an automation with saved inputs."
      : null;
  const { files, expected } = selection;
  if (
    !isInputFiles(files) ||
    input.commandId ||
    !input.botId ||
    !input.threadId ||
    input.unbindThread ||
    (input.threadMode && input.threadMode !== "continue") ||
    input.matterTrigger ||
    input.schedule.type === "webhook"
  )
    return invalidTarget;
  if (!prior)
    return expected || input.id || input.requireExisting || !files.length ? changed : null;
  if (
    !expected ||
    input.id !== prior.id ||
    !input.requireExisting ||
    prior.botId !== input.botId ||
    prior.projectId !== input.projectId ||
    prior.threadId !== input.threadId ||
    prior.matterTrigger ||
    prior.schedule.type === "webhook" ||
    expected.createdAt !== prior.createdAt ||
    expected.updatedAt !== prior.updatedAt ||
    expected.revision !== (prior.matterInputs?.revision ?? 0) ||
    (prior.matterInputs?.invalid && files.length > 0) ||
    (!hasInputs(prior) && !files.length)
  )
    return changed;
  return null;
}

export function problem(error: unknown) {
  return error === changed ||
    error === unavailable ||
    error === stagingFailed ||
    error === invalidTarget
    ? error
    : null;
}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagementService;
  const bots = Option.getOrUndefined(yield* Effect.serviceOption(MatterBotService));
  const artifacts = Option.getOrUndefined(yield* Effect.serviceOption(MatterBotArtifacts));
  const fs = Option.getOrUndefined(yield* Effect.serviceOption(FileSystem.FileSystem));
  const config = Option.getOrUndefined(yield* Effect.serviceOption(ServerConfig));

  const read = Effect.fn("MatterRoutineInputs.read")(function* (
    task: Pick<ScheduledTask, "botId" | "projectId" | "threadId" | "enabled">,
    refs: Inputs,
  ) {
    const { botId, threadId, projectId } = task;
    if (
      refs.invalid ||
      !refs.files.length ||
      !botId ||
      !threadId ||
      !bots ||
      !artifacts ||
      threadId !== matterBotMainThreadId(botId)
    )
      return yield* Effect.fail(unavailable);
    const bot = yield* bots.get(botId).pipe(Effect.mapError(() => unavailable));
    if (
      bot.id !== botId ||
      bot.mainThreadId !== threadId ||
      (task.enabled && !bot.enabled) ||
      (bot.projectId != null && bot.projectId !== projectId)
    )
      return yield* Effect.fail(invalidTarget);
    const main = yield* threads.getThreadShell(threadId).pipe(Effect.mapError(() => invalidTarget));
    if (
      !main ||
      main.id !== threadId ||
      main.projectId !== projectId ||
      !isMatterBotDirectChat(main, threadId)
    )
      return yield* Effect.fail(invalidTarget);
    return yield* Effect.forEach(refs.files, ({ artifactId, version }) =>
      Effect.gen(function* () {
        const artifact = yield* artifacts
          .read(botId, artifactId, version)
          .pipe(Effect.mapError(() => unavailable));
        const file = artifactReplyFile(artifact, "source");
        if (
          !file ||
          artifact.id !== artifactId ||
          artifact.botId !== botId ||
          artifact.version !== version
        )
          return yield* Effect.fail(unavailable);
        return file;
      }),
    );
  });

  // Run this check in the task write transaction, including saves from pre-input clients.
  const checkSave = Effect.fn("MatterRoutineInputs.checkSave")(function* (
    task: ScheduledTask,
    prior: ScheduledTask | null,
    selection?: Selection,
  ) {
    if (!selection && !prior?.matterInputs && !task.botId) {
      const [pin] =
        yield* sql`SELECT 1 FROM matter_routine_inputs WHERE task_id=${task.id} AND files_json<>'[]'`;
      if (pin) return yield* Effect.fail(changed);
      return;
    }
    const [row] = yield* sql<{
      created_at: string;
      updated_at: string;
      revision: number;
      last_run_status: string;
      bot_id: string | null;
      project_id: string;
      thread_id: string | null;
    }>`
      SELECT s.created_at,s.updated_at,s.last_run_status,s.project_id,s.thread_id,b.bot_id,COALESCE(i.revision,0) AS revision
      FROM scheduled_tasks s LEFT JOIN matter_routine_inputs i USING(task_id)
      LEFT JOIN matter_bot_routines b USING(task_id) WHERE s.task_id=${task.id}`;
    if ((row?.revision ?? 0) !== (prior?.matterInputs?.revision ?? 0))
      return yield* Effect.fail(changed);
    if (!selection) return;
    if (
      prior
        ? !row ||
          row.created_at !== prior.createdAt ||
          row.updated_at !== prior.updatedAt ||
          row.last_run_status === "running" ||
          row.bot_id !== prior.botId ||
          row.thread_id !== prior.threadId ||
          row.project_id !== prior.projectId
        : !!row
    )
      return yield* Effect.fail(changed);
    if (task.matterInputs?.files.length) yield* read(task, task.matterInputs);
  });

  const save = Effect.fn("MatterRoutineInputs.save")(function* (task: ScheduledTask) {
    const inputs = task.matterInputs;
    if (!inputs || !task.botId || !task.threadId) return yield* Effect.fail(invalidTarget);
    if (inputs.files.length) yield* ensureRoutineInputGuard(sql);
    yield* sql`INSERT INTO matter_routine_inputs(task_id,revision,created_at,bot_id,project_id,thread_id,files_json)
      VALUES(${task.id},${inputs.revision},${task.createdAt},${task.botId},${task.projectId},${task.threadId},${encodeFiles(inputs.files)})
      ON CONFLICT(task_id) DO UPDATE SET revision=excluded.revision,created_at=excluded.created_at,
        bot_id=excluded.bot_id,project_id=excluded.project_id,thread_id=excluded.thread_id,files_json=excluded.files_json,dispatch_at=NULL`;
  });

  const send = Effect.fn("MatterRoutineInputs.send")(function* (
    task: ScheduledTask,
    message: ThreadManagementSendInput,
    current: Effect.Effect<boolean>,
  ) {
    if (
      !fs ||
      !config ||
      !task.matterInputs ||
      task.matterTrigger ||
      task.schedule.type === "webhook" ||
      message.threadId !== task.threadId
    )
      return yield* Effect.fail(unavailable);
    const inputs = task.matterInputs;
    const files = yield* read({ ...task, enabled: true }, inputs);
    // Source versions are immutable, but Trash can remove one while copies are being written.
    const check = Effect.gen(function* () {
      if (!(yield* current)) return yield* Effect.fail(changed);
      const [found] = yield* sql<{ count: number }>`
        SELECT count(*) AS count FROM json_each(${encodeFiles(inputs.files)}) f
        JOIN matter_bot_artifacts a ON a.id=json_extract(f.value,'$.artifactId')
        JOIN matter_bot_artifact_versions v ON v.artifact_id=a.id AND v.version=json_extract(f.value,'$.version')
        WHERE a.bot_id=${task.botId ?? null}`.pipe(Effect.mapError(() => unavailable));
      if (found?.count !== inputs.files.length) return yield* Effect.fail(unavailable);
    });
    const stage = Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const claimedPaths: string[] = [];
        const attachments = yield* Effect.forEach(files, (file) =>
          stageArtifactFile(message.threadId, file).pipe(
            Effect.map((copy) => {
              claimedPaths.push(copy.path);
              return copy.attachment;
            }),
          ),
        ).pipe(
          Effect.tap(Claims.validateAttachmentLimits),
          Effect.mapError(() => stagingFailed),
          Effect.tap(() => restore(check)),
          Effect.onError(() => Claims.releaseClaimedAttachments(claimedPaths)),
        );
        return yield* sendClaimedToThread(message, { claimedPaths, attachments });
      }),
    );
    return yield* stage.pipe(
      Effect.provideService(ServerConfig, config),
      Effect.provideService(FileSystem.FileSystem, fs),
      Effect.provideService(ThreadManagementService, threads),
    );
  });
  return { read, checkSave, save, send };
});
