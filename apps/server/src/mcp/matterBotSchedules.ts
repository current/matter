import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { isMatterBotFamilyThread } from "@t3tools/contracts/orchestrationV2";
import {
  type OrchestratorMcpSaveScheduledTaskInput,
  OrchestratorMcpFailure,
} from "@t3tools/contracts/orchestratorMcp";
import * as Effect from "effect/Effect";

import { type Caller, loadCaller, unavailable } from "./threadAccess.ts";

/** A bot thread this machine may know only by id, such as a linked machine's. */
const namesBotThread = (id: ThreadId) =>
  id.startsWith("matter-topic-") || isMatterBotFamilyThread({ id, lineage: { rootThreadId: id } });

/** The agent thread that sent the message the caller is answering, if one did. */
const turnSender = Effect.fn("matterBotSchedules.turnSender")(function* (
  threads: Caller["threads"],
  caller: NonNullable<Caller["caller"]>,
) {
  if (!caller.activeRunId) return undefined;
  const { runs } = yield* threads.getThreadRecords(caller.id, ["runs"], {
    runIds: [caller.activeRunId],
  });
  const run = runs.find((candidate) => candidate.id === caller.activeRunId);
  if (!run) return undefined;
  const { messages } = yield* threads.getThreadRecords(caller.id, ["messages"], {
    messageIds: [run.userMessageId],
  });
  const message = messages.find((candidate) => candidate.id === run.userMessageId);
  return message?.senderThreadId ?? message?.linkedSender?.threadId;
});

/**
 * Whether a bot is behind the caller: it is one of the bot's chats or their subagents, was launched
 * from one (at any remove), or is answering a message one sent.
 */
const actsForBot = Effect.fn("matterBotSchedules.actsForBot")(function* ({
  threads,
  caller,
}: Caller) {
  if (caller === undefined) return false;
  const sender = yield* turnSender(threads, caller);
  const pending: ThreadId[] = [caller.id, ...(sender === undefined ? [] : [sender])];
  // `for..of` also visits what the loop appends.
  const seen = new Set<ThreadId>();
  for (const id of pending) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (namesBotThread(id)) return true;
    // A thread since deleted, or on another machine, has nothing more to say.
    if ((yield* threads.getThreadShell(id)) === null) continue;
    const { thread } = yield* threads.getThreadRecords(id, []);
    const origin = thread.launchedFrom ?? thread.delegatedFrom;
    pending.push(thread.lineage.rootThreadId, ...(origin ? [origin.threadId] : []));
  }
  return false;
});

/** Saves only a new name or a pause, neither of which makes anything run. */
const onlyPausesOrRenames = (input: OrchestratorMcpSaveScheduledTaskInput) =>
  input.scheduledTaskId !== undefined &&
  input.enabled !== true &&
  input.prompt === undefined &&
  input.schedule === undefined &&
  input.bindToCurrentThread === undefined &&
  input.freshSession === undefined &&
  input.sendMode === undefined;

/** A bot's schedule needs the user's Confirm, which only `matter_bot_routine_create` asks for. */
export const refuseBotSchedule = Effect.fn("matterBotSchedules.refuse")(function* (
  input: OrchestratorMcpSaveScheduledTaskInput,
) {
  if (onlyPausesOrRenames(input)) return;
  if (yield* actsForBot(yield* loadCaller()).pipe(Effect.mapError(unavailable)))
    return yield* new OrchestratorMcpFailure({
      code: "capability_denied",
      message:
        "A bot needs the user's Confirm to add, change or turn on a schedule. In the bot's own chat, propose it with `matter_bot_routine_create` and end your turn; to change one, propose the new version and delete the old one once the user confirms. Anywhere else, tell the user or the bot what to schedule. Pausing with `enabled: false` alone and `delete_scheduled_task` still work.",
    });
});
