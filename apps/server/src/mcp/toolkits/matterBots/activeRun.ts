import {
  isMatterBotDirectChat,
  isMatterRoomThread,
  type MatterBot,
  matterBotMainThreadId,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { McpClientInput } from "../../McpClientInput.ts";
import { type Caller, loadCaller, unavailable } from "../../threadAccess.ts";

export const readActiveRun = Effect.fn("MatterBots.readActiveRun")(function* ({
  caller,
  threads,
}: Caller) {
  if (!caller?.activeRunId) return undefined;
  const { runs } = yield* threads
    .getProjectThreadRecords({ projectId: caller.projectId, threadId: caller.id }, ["runs"], {
      runIds: [caller.activeRunId],
    })
    .pipe(Effect.mapError(unavailable));
  const run = runs.find((r) => r.id === caller.activeRunId && r.threadId === caller.id);
  if (!run) return yield* unavailable();
  return run;
});

export const inactive = () =>
  new OrchestratorMcpFailure({
    code: "capability_denied",
    message: "This tool requires an active reply in this bot's own direct chat.",
  });

const chatRun = Effect.fn("MatterBots.chatRun")(function* (bot: MatterBot, roomId?: string) {
  const context = yield* loadCaller();
  const { scope, threads, caller } = context;
  const main = bot.mainThreadId;
  if (
    !caller?.activeRunId ||
    !caller.activeProviderThreadId ||
    scope.client ||
    !scope.thread ||
    scope.thread.subagent ||
    scope.thread.threadId !== caller.id ||
    scope.thread.providerInstanceId !== caller.providerInstanceId ||
    !bot.enabled ||
    bot.archivedAt ||
    main !== matterBotMainThreadId(bot.id) ||
    (bot.projectId !== null && bot.projectId !== caller.projectId) ||
    caller.handoff?.state === "departing" ||
    (roomId === undefined
      ? !isMatterBotDirectChat(caller, main)
      : !scope.capabilities.has("orchestration") ||
        !isMatterRoomThread(caller, roomId, bot.id) ||
        caller.settledAt !== null ||
        caller.settledOverride === "settled")
  )
    return yield* inactive();
  if (caller.id !== main) {
    const parent = yield* threads.getThreadShell(main).pipe(Effect.mapError(unavailable));
    if (
      (roomId === undefined && !caller.id.startsWith("matter-topic-")) ||
      !parent ||
      parent.id !== main ||
      parent.projectId !== caller.projectId ||
      parent.handoff?.state === "departing" ||
      !isMatterBotDirectChat(parent, main)
    )
      return yield* inactive();
  }
  const sessions = Option.getOrUndefined(yield* Effect.serviceOption(McpClientInput))?.sessions;
  if (!sessions) return yield* inactive();
  const session = yield* sessions.read(caller.id);
  if (
    !session?.botScoped ||
    session.environmentId !== scope.environmentId ||
    session.threadId !== caller.id ||
    session.providerSessionId !== scope.thread.providerSessionId ||
    session.providerInstanceId !== scope.thread.providerInstanceId
  )
    return yield* inactive();
  const run = yield* readActiveRun(context);
  if (
    !run ||
    run.providerThreadId !== caller.activeProviderThreadId ||
    run.providerInstanceId !== scope.thread.providerInstanceId ||
    run.unattended ||
    (roomId !== undefined && (run.delegatedTaskId || run.delegatedCompletion)) ||
    run.activeAttemptId === null ||
    run.completedAt !== null ||
    (run.status !== "running" && run.status !== "waiting")
  )
    return yield* inactive();
  return run;
});

export const directChatRun = (bot: MatterBot) => chatRun(bot);
export const discussionRun = (bot: MatterBot, roomId: string) => chatRun(bot, roomId);
