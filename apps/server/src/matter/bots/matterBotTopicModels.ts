// oxlint-disable effecttsgo/node-builtin-import -- Bind each review and its idempotency key synchronously to the same shell snapshot.
import * as NodeCrypto from "node:crypto";

import { CommandId, type EnvironmentId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotMainThreadId,
  MatterBotTopicCreateRequest,
  type MatterBot,
  type MatterBotApplyTopicModels,
  type MatterBotTopicModels,
  type MatterBotTopicModelsResult,
} from "@t3tools/contracts/matterNativeBots";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  isListedThreadLineage,
  isMatterBotDirectChat,
  type OrchestrationV2ThreadShell as Shell,
} from "@t3tools/contracts/orchestrationV2";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { botChatBusy } from "../../orchestration-v2/matterBotModelChange.ts";
import { MatterBotModelChange } from "../../orchestration-v2/Orchestrator.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { MatterBotError } from "./MatterBotStore.ts";
import { makeBotModelCatalog } from "./matterBotModelCatalog.ts";

type Row = MatterBotTopicModels["topics"][number];
type Outcome = MatterBotTopicModelsResult["results"][number];
type Family = { main: Shell; family: readonly Shell[] };
const isNonce = Schema.is(MatterBotTopicCreateRequest.fields.clientNonce);
const encodeFamily = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const hash = (values: readonly unknown[]) =>
  NodeCrypto.createHash("sha256").update(JSON.stringify(values)).digest("hex");
const failure = (cause: unknown) => new MatterBotError({ reason: "thread", cause });

const settled = (thread: Shell) =>
  thread.settledAt !== null || thread.settledOverride === "settled";
const moving = (thread: Shell) => !!thread.handoff && thread.handoff.state !== "failed";

export const makeTopicModels = Effect.fnUntraced(function* ({
  get,
  familyOf,
  modelFor,
}: {
  get: (id: string) => Effect.Effect<MatterBot, MatterBotError>;
  familyOf: (bot: MatterBot) => Effect.Effect<Family | null, MatterBotError>;
  modelFor: (bot: MatterBot) => ModelSelection;
}) {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagementService;
  const catalog = yield* makeBotModelCatalog;

  const plan = Effect.fn("MatterBotModels.review")(function* (
    environmentId: EnvironmentId,
    viewer: string,
    botId: string,
  ) {
    const bot = yield* get(botId);
    if (!bot.enabled || bot.archivedAt !== null)
      return yield* new MatterBotError({ reason: "disabled" });
    const target = modelFor(bot);
    const snapshot = yield* familyOf(bot);
    if (!snapshot) {
      if (bot.mainThreadId !== null) return yield* new MatterBotError({ reason: "conflict" });
      return {
        overview: {
          environmentId,
          botId,
          mainThreadId: null,
          projectId: bot.projectId,
          target,
          topics: [],
        },
        originals: new Map<ThreadId, Shell>(),
      };
    }
    const { main, family } = snapshot;
    if (main.id !== matterBotMainThreadId(botId) || settled(main) || moving(main))
      return yield* new MatterBotError({ reason: "conflict" });

    const originals = new Map<ThreadId, Shell>();
    const children = Map.groupBy(
      family.filter((thread) => !isListedThreadLineage(thread.lineage)),
      (thread) => thread.lineage.parentThreadId,
    );
    for (const thread of family) {
      if (
        !thread.id.startsWith("matter-topic-") ||
        !isNonce(thread.id.slice("matter-topic-".length)) ||
        thread.projectId !== main.projectId ||
        !isMatterBotDirectChat(thread, main.id)
      )
        continue;
      if (originals.has(thread.id)) return yield* new MatterBotError({ reason: "conflict" });
      originals.set(thread.id, thread);
    }
    const topics: Row[] = [];
    const overview: MatterBotTopicModels = {
      environmentId,
      botId,
      mainThreadId: main.id,
      projectId: main.projectId,
      target,
      topics,
    };
    if (!originals.size) return { overview, originals };
    const availability = yield* catalog(main.projectId, target);

    // A held or scheduled run can sit behind a completed one in the shell. Fetch only
    // unfinished IDs, including those of nested workers, never a transcript per chat.
    const familyIds = encodeFamily(family.map((thread) => thread.id));
    const unfinished = new Set(
      (yield* sql<{ thread_id: string }>`
        WITH family AS (SELECT value FROM json_each(${familyIds}))
        SELECT thread_id FROM orchestration_v2_projection_runs
        WHERE thread_id IN (SELECT value FROM family)
          AND status IN ('preparing','queued','starting','running','waiting')
        UNION
        SELECT thread_id FROM orchestration_v2_effect_outbox
        WHERE thread_id IN (SELECT value FROM family) AND status IN ('pending','running')
        UNION
        SELECT thread_id FROM orchestration_v2_projection_runtime_requests
        WHERE thread_id IN (SELECT value FROM family) AND status = 'pending'
        UNION
        SELECT thread_id FROM orchestration_v2_projection_turn_items
        WHERE thread_id IN (SELECT value FROM family)
          AND type = 'handoff_request' AND status IN ('pending','running','waiting')
        UNION
        SELECT source_thread_id FROM orchestration_v2_projection_context_transfers
        WHERE source_thread_id IN (SELECT value FROM family) AND status = 'pending'
        UNION
        SELECT target_thread_id FROM orchestration_v2_projection_context_transfers
        WHERE target_thread_id IN (SELECT value FROM family) AND status = 'pending'`.pipe(
        Effect.mapError(failure),
      )).map((row) => row.thread_id),
    );
    const context = [
      environmentId,
      viewer,
      bot.id,
      bot.createdAt,
      bot.lastRestore,
      main.id,
      main.projectId,
      target,
    ];
    for (const thread of originals.values()) {
      const selection = thread.modelSelection;
      const available = availability?.(thread.worktreePath);
      const related = [thread];
      for (const parent of related) related.push(...(children.get(parent.id) ?? []));
      const status: Row["status"] = settled(thread)
        ? "archived"
        : modelSelectionsEqual(selection, target)
          ? "current"
          : related.some((t) => unfinished.has(t.id) || botChatBusy(t))
            ? "busy"
            : selection.instanceId !== target.instanceId ||
                thread.providerInstanceId !== selection.instanceId ||
                moving(thread) ||
                (thread.activeProviderThreadId === null && thread.itemCount > 0)
              ? "review"
              : !available
                ? "unavailable"
                : available.canReplace(selection)
                  ? "eligible"
                  : "review";
      const token = hash([
        ...context,
        thread.id,
        thread.title,
        thread.worktreePath,
        thread.activeProviderThreadId,
        DateTime.formatIso(thread.updatedAt),
        selection,
        status,
      ]);
      topics.push({ threadId: thread.id, title: thread.title, selection, status, token });
    }
    topics.sort((a, b) => a.title.localeCompare(b.title) || a.threadId.localeCompare(b.threadId));
    return { overview, originals };
  });

  const review = (environmentId: EnvironmentId, viewer: string, id: string) =>
    plan(environmentId, viewer, id).pipe(Effect.map(({ overview }) => overview));
  const apply = Effect.fn("MatterBotModels.apply")(function* (
    environmentId: EnvironmentId,
    viewer: string,
    id: string,
    input: MatterBotApplyTopicModels,
  ) {
    if (
      input.environmentId !== environmentId ||
      input.botId !== id ||
      new Set(input.topics.map((item) => item.threadId)).size !== input.topics.length
    )
      return yield* new MatterBotError({ reason: "invalid_request" });
    const { overview, originals } = yield* plan(environmentId, viewer, id);
    const { mainThreadId, projectId, target } = overview;
    const rows = new Map(overview.topics.map((row) => [row.threadId, row]));
    if (!mainThreadId || !projectId || input.topics.some(({ threadId }) => !rows.has(threadId)))
      return yield* new MatterBotError({ reason: "conflict" });
    const results: Outcome[] = [];
    for (const { threadId, token } of input.topics) {
      const row = rows.get(threadId)!;
      const original = originals.get(threadId)!;
      if (row.status !== "eligible" || row.token !== token) {
        results.push({ threadId, status: row.status === "eligible" ? "changed" : row.status });
        continue;
      }
      const commandId = CommandId.make(`matter-topic-model:${hash([input.clientNonce, token])}`);
      const status = yield* threads
        .dispatch({
          type: "thread.model-selection.set",
          commandId,
          threadId,
          modelSelection: target,
        })
        .pipe(
          Effect.provideService(MatterBotModelChange, {
            threadId,
            commandId,
            mainThreadId,
            projectId,
            previous: original.modelSelection,
            target,
            updatedAt: DateTime.formatIso(original.updatedAt),
          }),
          Effect.andThen(() => threads.getThreadShell(threadId)),
          Effect.match({
            onFailure: (cause): Outcome["status"] =>
              cause._tag === "OrchestratorProviderSelectionBusyError"
                ? "busy"
                : cause._tag === "OrchestratorCommandRejectedError"
                  ? "changed"
                  : "unconfirmed",
            onSuccess: (after): Outcome["status"] =>
              after &&
              after.projectId === projectId &&
              isMatterBotDirectChat(after, mainThreadId) &&
              modelSelectionsEqual(after.modelSelection, target)
                ? "updated"
                : "unconfirmed",
          }),
        );
      results.push({ threadId, status });
    }
    return {
      environmentId,
      botId: id,
      clientNonce: input.clientNonce,
      results,
    } satisfies MatterBotTopicModelsResult;
  });
  return { review, apply };
});
