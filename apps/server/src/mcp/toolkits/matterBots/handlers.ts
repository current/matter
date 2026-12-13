import type * as Addons from "../../../bots/AddonConfigService.ts";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Schema from "effect/Schema";
import {
  CommandId,
  MATTER_ROOM_THREAD_PREFIX,
  type MatterBot,
  MatterBotCreateRequest,
  matterRoomThreadBinding,
  type OrchestrationV2Run,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import * as Artifacts from "../../../matter/bots/artifacts/MatterBotArtifacts.ts";
import { BotComputer } from "../../../matter/bots/computer/BotComputer.ts";
import { loadCaller } from "../../threadAccess.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Tasks from "../../../scheduledTasks/ScheduledTaskService.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Input from "../../McpClientInput.ts";
import { directChatRun, discussionRun, readActiveRun } from "./activeRun.ts";
import { captureRoomFileTurn } from "../../../matter/bots/matterRoomFileTurn.ts";
import { deliverReplyFile, stageArtifactCopy } from "./replyFile.ts";
import {
  DesktopToolkit,
  MatterBotRoutineCreateRequest,
  MatterBotsToolkit,
  type RoomReplyFileInput,
} from "./tools.ts";

const deny = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const failure = (error: Store.MatterBotError) =>
  new OrchestratorMcpFailure({
    code:
      error.reason === "forbidden"
        ? "capability_denied"
        : error.reason === "disabled"
          ? "provider_unavailable"
          : "invalid_request",
    message: `Matter Bot: ${error.reason}.`,
  });
const caller = Effect.gen(function* () {
  const service = yield* Service.MatterBotService;
  yield* service.requireEnabled.pipe(Effect.mapError(failure));
  const scope = yield* Invocation.McpInvocationContext;
  const { thread } = yield* Invocation.requireThreadScope(scope, "Matter Bots");
  const bot = yield* service.botForThread(thread.threadId).pipe(Effect.mapError(failure));
  if (bot && (!bot.enabled || bot.archivedAt)) return yield* deny("This bot is disabled.");
  const binding = matterRoomThreadBinding(thread.threadId);
  if (thread.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX) && (!bot || binding?.botId !== bot.id))
    return yield* deny("This discussion is unavailable.");
  return { service, thread, bot, binding, environmentId: scope.environmentId };
});
export const own = caller.pipe(
  Effect.flatMap((c) =>
    c.bot
      ? Effect.succeed({ ...c, bot: c.bot })
      : Effect.fail(deny("This operation requires a bot-owned thread.")),
  ),
);
const outsideDiscussion = Effect.gen(function* () {
  const { thread } = yield* Invocation.McpInvocationContext;
  if (thread?.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX))
    return yield* deny("This tool is unavailable in a discussion.");
});
const personalBot = outsideDiscussion.pipe(Effect.andThen(own));

const discussionRoom = Effect.fn("MatterBots.discussionRoom")(function* (
  service: Service.MatterBotService["Service"],
  bot: MatterBot,
  roomId: string,
) {
  // A zero-length transcript checks membership without loading previews from other rooms.
  const rooms = yield* service.rooms;
  const { room } = yield* rooms.read(roomId, 0, 0, bot.id).pipe(Effect.mapError(failure));
  if (room.id !== roomId || !room.memberIds.includes(bot.id))
    return yield* deny("Your bot is not a member of this room.");
  return room;
});

export const activeBot = Effect.fn("MatterBots.activeBot")(function* (
  service: Service.MatterBotService["Service"],
) {
  const scope = Option.getOrUndefined(yield* Effect.serviceOption(Invocation.McpInvocationContext));
  if (!scope?.thread) return null;
  const bot = yield* service
    .botForThread(scope.thread.threadId)
    .pipe(Effect.orElseSucceed(() => null));
  if (!bot?.enabled || bot.archivedAt) return null;
  if (!scope.thread.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)) return bot;
  const binding = matterRoomThreadBinding(scope.thread.threadId);
  if (binding?.botId !== bot.id) return null;
  return yield* discussionRoom(service, bot, binding.roomId).pipe(
    Effect.as(bot),
    Effect.orElseSucceed(() => null),
  );
});

export const canUseDesktop = (
  service: Service.MatterBotService["Service"],
  bot: MatterBot | null,
) =>
  bot?.grants.browser && bot.grants.desktopApps
    ? service.desktopAppsAvailable
    : Effect.succeed(false);

export const desktopLayer = Access.toLayer(DesktopToolkit, {
  matter_bot_desktop: Access.actsAsCaller(({ action }) =>
    Effect.gen(function* () {
      const { bot, service } = yield* own;
      if (!(yield* canUseDesktop(service, bot)))
        return yield* deny(
          "This bot needs an available desktop and permission to use desktop apps.",
        );
      const computer = yield* BotComputer;
      return yield* computer.desktopAction(bot, action).pipe(
        Effect.mapError((error) => {
          if (error._tag === "BrowserControlInterrupted")
            return deny("A person has control. Wait for Give back, then view the screen.");
          if (error.reason === "forbidden")
            return deny("Desktop access is unavailable for this bot.");
          return new OrchestratorMcpFailure({
            code: "provider_unavailable",
            message:
              "The desktop could not confirm that action. Check the screen before taking another action.",
          });
        }),
      );
    }),
  ),
});

/** Asks the user in the calling thread to approve `proposal` exactly; fails until they do. */
const approve = Effect.fn("MatterBots.approve")(function* (
  key: string,
  state: string,
  message: string,
  refused: string,
) {
  const { thread } = yield* own;
  const sessions = Option.getOrUndefined(
    yield* Effect.serviceOption(Input.McpClientInput),
  )?.sessions;
  if (!sessions || !(yield* sessions.areApprovalRequestsShown(thread.providerInstanceId)))
    return yield* deny("This provider cannot show an approval in the calling thread.");
  const answer = yield* Input.askApproval({ key, state, message });
  if (answer !== "accepted")
    return yield* deny(answer === "asked" ? "Waiting for your approval." : refused);
});
const assignmentCaller = Effect.gen(function* () {
  const { bot, service, environmentId } = yield* personalBot;
  if (!bot.grants.messageBots || !bot.grants.delegate)
    return yield* deny("This bot needs both messageBots and delegate grants.");
  const run = yield* directChatRun(bot);
  return {
    assignments: yield* service.assignments,
    source: { environmentId, botId: bot.id, threadId: run.threadId },
    run,
  };
});

const checkOutboundMessage = Effect.fn("MatterBots.checkOutboundMessage")(function* (
  service: Service.MatterBotService["Service"],
  verified?: OrchestrationV2Run,
) {
  const run = verified ?? (yield* readActiveRun(yield* loadCaller()));
  if (!run) return;
  const assignments = yield* service.assignments;
  if (yield* assignments.isAssignedRun(run.threadId, run).pipe(Effect.mapError(failure)))
    return yield* deny(
      "Finish the assignment with a final reply here. Do not message other bots or post to rooms.",
    );
  return run;
});

const currentDiscussion = Effect.fn("MatterBots.currentDiscussion")(function* (
  service: Service.MatterBotService["Service"],
  bot: MatterBot,
  roomId: string,
) {
  const run = yield* discussionRun(bot, roomId);
  return { room: yield* discussionRoom(service, bot, roomId), run };
});
const roomCaller = Effect.gen(function* () {
  const c = yield* caller;
  if (c.bot && !c.bot.grants.messageBots)
    return yield* deny("This bot needs the messageBots grant.");
  const discussion =
    c.binding && c.bot ? yield* currentDiscussion(c.service, c.bot, c.binding.roomId) : null;
  return { ...c, rooms: yield* c.service.rooms, discussion };
});
const memberOf = Effect.fn("MatterBotsMcp.roomMember")(function* (roomId: string) {
  const c = yield* roomCaller;
  if (!c.bot) return c;
  const mine = c.discussion
    ? [c.discussion.room]
    : yield* c.rooms.roomsFor(c.bot.id).pipe(Effect.mapError(failure));
  if (!mine.some((room) => room.id === roomId))
    return yield* deny("Your bot is not a member of this room.");
  return c;
});
const deliverRoomFile = Effect.fn("MatterBots.deliverRoomFile")(function* (
  input: typeof RoomReplyFileInput.Type,
) {
  const { roomId, messageSeq, artifactId, version, text, format } = input;
  const { bot, rooms, service, discussion } = yield* memberOf(roomId);
  if (!bot) return yield* deny("Only a bot answering this request can return a room file.");
  const run = discussion?.run ?? (yield* directChatRun(bot));
  const outbound = yield* checkOutboundMessage(service);
  if (
    (discussion ? version !== 1 : run.threadId !== bot.mainThreadId) ||
    outbound?.id !== run.id ||
    outbound.activeAttemptId !== run.activeAttemptId
  )
    return yield* deny("Open the original group request.");
  const proof = yield* captureRoomFileTurn({ botId: bot.id, run, artifactId, version }).pipe(
    Effect.mapError(failure),
  );
  const target = { roomId, messageSeq, proof };
  const revision = yield* rooms.prepareFileReply(target).pipe(Effect.mapError(failure));
  return yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const { attachment, rollback } = yield* stageArtifactCopy(bot, "matter-room-" + roomId, {
        artifactId,
        version,
        format,
      });
      yield* restore(
        Effect.gen(function* () {
          const { bot: live, discussion: latest } = yield* memberOf(roomId);
          if (!live || live.id !== bot.id)
            return yield* deny("This room request is no longer active.");
          const current = latest?.run ?? (yield* directChatRun(live));
          if (
            current.threadId !== run.threadId ||
            current.id !== run.id ||
            current.activeAttemptId !== run.activeAttemptId
          )
            return yield* deny("This room request is no longer active.");
        }),
      ).pipe(Effect.onError(() => rollback));
      const message = yield* rooms
        .postFileReply({ ...target, revision, text, attachment }, rollback)
        .pipe(Effect.mapError(failure));
      return { message };
    }),
  );
});

const roomHandlers = {
  matter_room_reply_file: Access.writes(deliverRoomFile),
  matter_room_list: Access.readsAsCaller(() =>
    Effect.gen(function* () {
      const { bot, rooms, discussion } = yield* roomCaller;
      if (discussion) return { rooms: [discussion.room] };
      return {
        rooms: yield* (bot ? rooms.roomsFor(bot.id) : rooms.list()).pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_room_read: Access.readsAsCaller(
    ({ roomId, afterSeq, limit }: { roomId: string; afterSeq?: number; limit?: number }) =>
      Effect.gen(function* () {
        const { rooms, bot } = yield* memberOf(roomId);
        return yield* rooms
          .read(roomId, afterSeq ?? 0, limit ?? 40, bot?.id)
          .pipe(Effect.mapError(failure));
      }),
  ),
  matter_room_post: Access.writes(({ roomId, text }: { roomId: string; text: string }) =>
    Effect.gen(function* () {
      const { bot, rooms, service, discussion } = yield* memberOf(roomId);
      if (!bot) return yield* deny("Only a bot that belongs to this room can post to it.");
      const run = yield* checkOutboundMessage(service, discussion?.run);
      return {
        message: yield* rooms.post(roomId, bot.id, text, run).pipe(Effect.mapError(failure)),
      };
    }),
  ),
};
export const layer = Access.toLayer(MatterBotsToolkit, {
  ...roomHandlers,
  matter_bot_list: Access.reads(() =>
    Effect.gen(function* () {
      yield* outsideDiscussion;
      const service = yield* Service.MatterBotService;
      return {
        bots: (yield* service.list().pipe(Effect.mapError(failure))).map(
          ({ id, name, handle, mainThreadId, activity }) => ({
            id,
            name,
            handle,
            mainThreadId,
            activity,
          }),
        ),
      };
    }),
  ),
  matter_bot_message: Access.writesThreads(
    ({ botId }) => [Service.mainThreadIdFor(botId)],
    ({ botId, text }) =>
      Effect.gen(function* () {
        yield* outsideDiscussion;
        const { bot, thread, service } = yield* caller;
        if (bot && !bot.grants.messageBots)
          return yield* deny("This bot needs the messageBots grant.");
        if (bot) yield* checkOutboundMessage(service);
        return yield* service
          .message(botId, text, {
            threadId: thread.threadId,
            label: bot ? `@${bot.handle}` : `thread ${thread.threadId}`,
          })
          .pipe(Effect.mapError(failure));
      }),
  ),
  matter_bot_assign: Access.writesThreads(
    ({ botId }) => [Service.mainThreadIdFor(botId)],
    ({ botId, text }) =>
      Effect.gen(function* () {
        const { assignments, source, run } = yield* assignmentCaller;
        const receipt = yield* assignments
          .assign({ ...source, run, targetBotId: botId, text })
          .pipe(Effect.mapError(failure));
        return {
          assignmentId: receipt.id,
          botId: receipt.botId,
          targetThreadId: receipt.threadId,
          state: receipt.status,
        };
      }),
  ),
  matter_bot_assignment_status: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { assignments, source } = yield* assignmentCaller;
      return {
        assignments: yield* assignments
          .list({ ...input, ...source })
          .pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_memory_search: Access.readsAsCaller(({ query }) =>
    Effect.gen(function* () {
      const { bot, service, environmentId } = yield* personalBot;
      return {
        hits: yield* service.searchMemory(bot, query, environmentId).pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_memory_read: Access.readsAsCaller(({ path }) =>
    Effect.gen(function* () {
      const { bot } = yield* personalBot;
      return yield* (yield* Store.MatterBotStore)
        .readMemory(bot.id, path)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_memory_write: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* personalBot;
      return yield* (yield* Store.MatterBotStore)
        .writeMemory(bot.id, input)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_attach_file: Access.actsAsCaller((input) =>
    personalBot.pipe(Effect.flatMap(({ bot }) => deliverReplyFile(bot, input))),
  ),
  matter_bot_artifact_create: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, binding, service } = yield* own;
      const artifacts = yield* Artifacts.MatterBotArtifacts;
      const runId = binding
        ? (yield* currentDiscussion(service, bot, binding.roomId)).run.id
        : (yield* loadCaller()).caller?.activeRunId;
      return {
        artifact: yield* artifacts.write(bot.id, input, runId).pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_artifact_list: Access.readsAsCaller(() =>
    Effect.gen(function* () {
      const { bot } = yield* personalBot;
      const artifacts = yield* Artifacts.MatterBotArtifacts;
      return { artifacts: yield* artifacts.list(bot.id).pipe(Effect.mapError(failure)) };
    }),
  ),
  matter_bot_artifact_read: Access.readsAsCaller(({ artifactId, version }) =>
    Effect.gen(function* () {
      const { bot } = yield* personalBot;
      const artifacts = yield* Artifacts.MatterBotArtifacts;
      return {
        artifact: yield* artifacts.read(bot.id, artifactId, version).pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_artifact_update: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* personalBot;
      const artifacts = yield* Artifacts.MatterBotArtifacts;
      const { caller } = yield* loadCaller();
      return {
        artifact: yield* artifacts
          .write(bot.id, input, caller?.activeRunId)
          .pipe(
            Effect.mapError((error) =>
              error.reason === "forbidden"
                ? deny("This artifact is read-only for bots. You can suggest edits in chat.")
                : failure(error),
            ),
          ),
      };
    }),
  ),
  matter_bot_create: Access.writes((input) =>
    Effect.gen(function* () {
      const { bot, thread, service, environmentId } = yield* personalBot;
      if (!bot.grants.createBots) return yield* deny("This bot needs the createBots grant.");
      const sessions = Option.getOrUndefined(
        yield* Effect.serviceOption(Input.McpClientInput),
      )?.sessions;
      if (!sessions || !(yield* sessions.areApprovalRequestsShown(thread.providerInstanceId)))
        return yield* deny(
          "This provider cannot show a bot creation approval in the calling thread.",
        );
      const proposal = yield* Schema.encodeEffect(fromJsonStringPretty(MatterBotCreateRequest))(
        input,
      ).pipe(Effect.mapError(() => deny("Invalid bot proposal.")));
      const state = `matter-bot-create/${bot.id}/${thread.threadId}/${proposal}`;
      const answer = yield* Input.askApproval({
        key: "matter_bot_create",
        state,
        message: `Allow @${bot.handle} to create this Matter Bot?\n\n${proposal}`,
      });
      if (answer !== "accepted")
        return yield* deny(
          answer === "asked"
            ? "Waiting for your approval."
            : "Bot creation requires user approval.",
        );
      const current = yield* own;
      if (!current.bot.grants.createBots || current.bot.id !== bot.id)
        return yield* deny("Bot creation permission changed.");
      return {
        bot: yield* service
          .create(input, { environmentId, threadId: thread.threadId })
          .pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_routine_create: Access.writes((input) =>
    Effect.gen(function* () {
      const { bot, thread, service } = yield* personalBot;
      const proposal = yield* Schema.encodeEffect(
        fromJsonStringPretty(MatterBotRoutineCreateRequest),
      )(input).pipe(Effect.mapError(() => deny("Invalid routine proposal.")));
      const state = `matter-bot-routine-create/${bot.id}/${thread.threadId}/${proposal}`;
      yield* approve(
        "matter_bot_routine_create",
        state,
        `Allow @${bot.handle} to add this routine to its chat?\n\n${proposal}`,
        "A routine needs user approval.",
      );
      const current = yield* own;
      if (current.bot.id !== bot.id) return yield* deny("The calling bot changed.");
      const mainThreadId = yield* service.ensureMainThread(bot.id).pipe(Effect.mapError(failure));
      const shell = yield* (yield* Threads.ThreadManagementService)
        .getThreadShell(mainThreadId)
        .pipe(Effect.mapError(() => deny("The bot's chat is unavailable.")));
      if (!shell) return yield* deny("The bot's chat is unavailable.");
      // One approval makes one routine, however often the tool call is replayed.
      const digest = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(state)),
      );
      const key = Buffer.from(digest).toString("hex").slice(0, 32);
      const { task } = yield* (yield* Tasks.ScheduledTaskService)
        .upsert({
          commandId: CommandId.make(`matter-bot-routine:${key}`),
          title: input.title,
          prompt: input.prompt,
          enabled: true,
          schedule: input.schedule,
          projectId: shell.projectId,
          botId: bot.id,
          ...(input.matterTrigger ? { matterTrigger: input.matterTrigger } : {}),
          workspaceStrategy: { type: "root" },
          modelSelection: { instanceId: bot.providerInstanceId, model: bot.model },
          runtimeMode: "approval-required",
          interactionMode: "default",
          createdBy: "agent",
          creationSource: "mcp",
        })
        .pipe(
          Effect.mapError(
            (error) =>
              new OrchestratorMcpFailure({ code: "invalid_request", message: error.message }),
          ),
        );
      return { task };
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    addons.isEnabled("matter-bots");
