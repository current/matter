import { fetchWeb, searchWeb } from "../../../matter/bots/botWeb.ts";
import { outsideChannel } from "../../../orchestration-v2/BotProviderToolPolicy.ts";
import { CardSendFailed } from "../../../matter/bots/cards/cardActions.ts";
import * as Layer from "effect/Layer";
import { readMemoryArchiveEntries } from "../../../matter/bots/memory/memoryEdit.ts";
import { maskMemoryCredentials } from "../../../matter/bots/memory/credentials.ts";
import { searchMemoryNotes } from "../../../matter/bots/memory/memoryQuery.ts";
import type * as Addons from "../../../bots/AddonConfigService.ts";
import { fromJsonStringPretty } from "@t3tools/shared/schemaJson";
import * as Schema from "effect/Schema";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotMemoryLine } from "@t3tools/contracts/matterBotCards";
import {
  MATTER_ROOM_THREAD_PREFIX,
  matterRoomThreadBinding,
} from "@t3tools/contracts/matterBotRooms";
import {
  type MatterBot,
  type MatterBotRecallHit,
  MatterBotCreateRequest,
  MatterBotRememberRequest,
} from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Option from "effect/Option";
import * as Effect from "effect/Effect";
import {
  artifactPage,
  botArtifactFiles,
  foldPage,
  unfoldPage,
} from "../../../matter/artifacts/artifactPage.ts";
import * as Artifacts from "../../../matter/bots/artifacts/MatterBotArtifacts.ts";
import { BotComputer } from "../../../matter/bots/computer/BotComputer.ts";
import { loadCaller } from "../../threadAccess.ts";
import * as Service from "../../../matter/bots/MatterBotService.ts";
import * as Store from "../../../matter/bots/MatterBotStore.ts";
import * as Access from "../../McpToolAccess.ts";
import * as Invocation from "../../McpInvocationContext.ts";
import * as Cards from "../matterBotCards/handlers.ts";
import * as CardService from "../../../matter/bots/cards/MatterBotCardService.ts";
import { ownerChatRun, directChatRun, discussionRun, readActiveRun } from "./activeRun.ts";
import { captureRoomFileTurn } from "../../../matter/bots/matterRoomFileTurn.ts";
import { deliverReplyFile, stageArtifactCopy } from "./replyFile.ts";
import {
  DesktopToolkit,
  MatterBotRoutineCreateRequest,
  MatterBotsToolkit,
  type RoomReplyFileInput,
} from "./tools.ts";

const decodeMemoryChange = Schema.decodeUnknownEffect(MatterBotRememberRequest);
const encodeMemoryChange = Schema.encodeSync(Schema.fromJsonString(MatterBotRememberRequest));
const encodeBotRequest = Schema.encodeEffect(MatterBotCreateRequest);
const encodeRoutineRequest = Schema.encodeEffect(MatterBotRoutineCreateRequest);
const encodeRoutineProposal = Schema.encodeEffect(
  fromJsonStringPretty(MatterBotRoutineCreateRequest),
);
const webFailure = (error: { message: string }) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message: error.message });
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
    message:
      error.reason === "invalid_request" && typeof error.cause === "string"
        ? error.cause
        : error.reason === "limit"
          ? "This bot is at a limit, such as 64 MB for all versions of its artifacts."
          : `Matter Bot: ${error.reason}.`,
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
/**
 * What a search found, shown to the user as a memory card in place of the tool's row, each
 * passage linking to its source. Not in a run nobody watches (upkeep, routines); a card that
 * can't be made leaves the search's answer as it is.
 */
const showMemory = Effect.fn("MatterBots.showMemory")(function* (
  bot: MatterBot,
  threadId: ThreadId,
  query: string,
  hits: ReadonlyArray<MatterBotRecallHit>,
  run: OrchestrationV2Run | undefined,
) {
  if (hits.length === 0) return undefined;
  if (
    !run ||
    run.trigger === "routine" ||
    run.trigger === "webhook" ||
    run.unattended === true ||
    run.userMessageId.startsWith("scheduled-task:")
  )
    return undefined;
  const store = yield* Store.MatterBotStore;
  const files = new Map<string, readonly string[]>();
  const items: MatterBotMemoryLine[] = [];
  for (const hit of hits.slice(0, 8)) {
    let line = maskMemoryCredentials(hit.snippet);
    if (!hit.source.startsWith("message/")) {
      const fileKey = `${hit.scope ?? "personal"}:${hit.source}`;
      // The whole line, masked before splitting, as the memory prompt shows it.
      const lines =
        files.get(fileKey) ??
        (yield* (
          hit.scope === "shared"
            ? store.readSharedMemory(hit.source)
            : store.readMemory(bot.id, hit.source)
        ).pipe(
          Effect.map(({ content }) => maskMemoryCredentials(content).split("\n")),
          Effect.orElseSucceed(() => [] as const),
        ));
      files.set(fileKey, lines);
      line = lines[hit.part]?.trim() ? lines[hit.part]! : line;
    }
    items.push({
      id: `h${items.length + 1}`,
      path: hit.source,
      part: hit.part,
      version: hit.version,
      line: line.slice(0, 4000),
      link: hit.link,
      state: "open",
    });
  }
  const cards = yield* CardService.MatterBotCardService;
  const card = yield* cards
    .create({
      bot,
      threadId,
      title: null,
      content: { kind: "memory", payload: { query: query.slice(0, 2000), items } },
    })
    .pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("matter-bot.memory-card.failed", { cause }).pipe(Effect.as(undefined)),
      ),
    );
  return card && { cardId: card.id, kind: card.kind, revision: card.revision };
});

const outsideDiscussion = Effect.gen(function* () {
  const { thread } = yield* Invocation.McpInvocationContext;
  if (thread?.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX))
    return yield* deny("This tool is unavailable in a discussion.");
});
const personalBot = outsideDiscussion.pipe(Effect.andThen(own));

const ownerChat = Effect.gen(function* () {
  const context = yield* personalBot;
  const run = yield* ownerChatRun(context.bot);
  if (yield* context.service.hasOutsideContent(run.id).pipe(Effect.orElseSucceed(() => true)))
    return yield* deny(
      "This tool requires a direct request from the owner before reading outside content.",
    );
  return context;
});

const refuseDailyCheckIns = (bot: MatterBot, wanted: boolean | undefined) =>
  wanted === true && bot.dailyCheckIns !== true
    ? Effect.fail(
        deny("Only the user can turn daily check-ins on, in this bot's settings. Nothing changed."),
      )
    : Effect.void;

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
      const { bot, service, thread } = yield* own;
      if (!(yield* canUseDesktop(service, bot)))
        return yield* deny(
          "This bot needs an available desktop and permission to use desktop apps.",
        );
      const computer = yield* BotComputer;
      return yield* computer.desktopAction(bot, action, thread.threadId).pipe(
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

const clip = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;
const SECRET_KEYS = new Set(["secret", "bearerSecret", "secretRef"]);
/** A schedule or trigger as the card shows it; secrets never reach the chat. */
const shown = (value: unknown) =>
  JSON.stringify(value, (key, v) => (SECRET_KEYS.has(key) ? "(hidden)" : v));
type PreviewRow = { label: string; value: string };
const ROW_MAX = 4000;
/** A value in whole, split over rows when long: the user confirms exactly what runs. */
const rows = (label: string, value: string): PreviewRow[] => {
  const out: PreviewRow[] = [];
  for (let at = 0; at < value.length || at === 0; at += ROW_MAX)
    out.push({
      label: at === 0 ? label : `${label} (${at / ROW_MAX + 1})`,
      value: value.slice(at, at + ROW_MAX),
    });
  return out;
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const scheduleText = (schedule: (typeof MatterBotRoutineCreateRequest.Type)["schedule"]) => {
  switch (schedule.type) {
    case "interval":
      return schedule.everyMs % 60_000 === 0
        ? `Every ${schedule.everyMs / 60_000} min`
        : `Every ${schedule.everyMs / 1000} s`;
    case "fixed_time":
      return `At ${schedule.timeOfDay}, ${schedule.weekdays?.length ? schedule.weekdays.map((d) => DAYS[d]).join(", ") : "every day"}`;
    case "once":
      return `Once, at ${schedule.runAt}`;
    default:
      return `On each webhook request ${shown(schedule)}`;
  }
};
const routinePreview = (input: typeof MatterBotRoutineCreateRequest.Type) => [
  ...rows("Schedule", scheduleText(input.schedule)),
  ...(input.matterTrigger ? rows("Trigger", shown(input.matterTrigger)) : []),
  ...rows("Prompt", input.prompt),
  { label: "Runs", value: "In this bot's chat, asking before it acts" },
];
const hatchPreview = (input: MatterBotCreateRequest) => {
  const grants = Object.entries(input.grants ?? {})
    .filter(([, on]) => on === true)
    .map(([name]) => name);
  return [
    { label: "Name", value: input.name },
    ...(input.handle ? [{ label: "Handle", value: `@${input.handle}` }] : []),
    ...rows("Model", `${input.providerInstanceId} · ${input.model}`),
    ...(input.options ? rows("Model options", shown(input.options)) : []),
    ...rows("Avatar", shown(input.avatar)),
    { label: "Project", value: input.projectId ?? "None" },
    { label: "Grants", value: grants.length ? grants.join(", ") : "None" },
    ...(input.usageCap ? [{ label: "Usage cap", value: `${input.usageCap} turns a day` }] : []),
    { label: "Starts", value: input.enabled === false ? "Paused" : "On" },
    ...rows("Role", input.rolePrompt),
  ];
};
const PREVIEW_ROWS_MAX = 20;
/** A proposal as a confirm card; `effect` runs only when the user confirms it. */
const proposeOnCard = Effect.fn("MatterBots.proposeOnCard")(function* (
  title: string,
  body: string,
  confirmLabel: string,
  preview: ReadonlyArray<PreviewRow>,
  effect: { type: string; input: unknown },
) {
  if (preview.length > PREVIEW_ROWS_MAX)
    return yield* deny("This proposal is too long to show on one card. Shorten it.");
  const { card, result } = yield* Cards.post(
    {
      kind: "confirm",
      payload: { body, confirmLabel, cancelLabel: "Not now", tone: "default", preview },
    },
    clip(title, 200),
    "Nothing is saved yet. The proposal is a card in your chat and takes effect only if the user confirms it. End your turn now; their answer arrives as a message starting [card].",
    effect,
  );
  return { status: "confirm_card" as const, cardId: card.id, ...result };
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
export const memoryReview = Layer.effectDiscard(
  Effect.gen(function* () {
    const cards = yield* CardService.MatterBotCardService;
    const store = yield* Store.MatterBotStore;
    yield* cards.registerEffect("memory_write", (raw, card, bot) =>
      Effect.gen(function* () {
        if (!bot.enabled || bot.archivedAt || bot.id !== card.botId || card.revision !== 1)
          return yield* deny("Memory review is no longer available.");
        const input = yield* decodeMemoryChange(raw);
        const result = yield* store.remember(bot.id, input, {
          threadId: card.threadId,
          runId: card.runId ?? undefined,
        });
        if ("error" in result) return yield* deny(result.error);
        return "Memory saved.";
      }).pipe(
        Effect.mapError(
          (cause) =>
            new CardSendFailed({
              cause,
              message: "Could not save the reviewed memory.",
              uncertain: false,
            }),
        ),
      ),
    );
  }),
);

export const layer = Access.toLayer(MatterBotsToolkit, {
  ...roomHandlers,
  matter_bot_web_search: Access.readsAsCaller(({ query, limit }) =>
    personalBot.pipe(
      Effect.andThen(searchWeb(query, limit).pipe(Effect.mapError(webFailure))),
      Effect.map((results) => ({ results })),
    ),
  ),
  matter_bot_web_fetch: Access.readsAsCaller(({ url }) =>
    personalBot.pipe(Effect.andThen(fetchWeb(url).pipe(Effect.mapError(webFailure)))),
  ),
  matter_bot_message_user: Access.actsAsCaller(({ message }) =>
    personalBot.pipe(
      Effect.as({ sentMessage: message, message: "Shown in your chat. Don't repeat it." }),
    ),
  ),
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
    ({ botId, text, intent = "request" }) =>
      Effect.gen(function* () {
        yield* outsideDiscussion;
        const { bot, thread, service } = yield* caller;
        if (bot && !bot.grants.messageBots)
          return yield* deny("This bot needs the messageBots grant.");
        const previous = bot ? (yield* checkOutboundMessage(service))?.botPeer : undefined;
        return yield* service
          .message(botId, text, {
            threadId: thread.threadId,
            ...(bot
              ? {
                  peer: {
                    intent,
                    sender: thread.threadId,
                    confirmedRequestReply:
                      previous?.sender === Service.mainThreadIdFor(botId) &&
                      (previous.intent === "request" || previous.intent === "question"),
                  },
                }
              : {}),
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
  matter_bot_scratchpad_list: Access.readsAsCaller(({ status }) =>
    Effect.gen(function* () {
      const { bot, service } = yield* personalBot;
      return {
        items: yield* (yield* service.scratchpad)
          .list(bot.id, status)
          .pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_scratchpad_add: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, service } = yield* personalBot;
      return yield* (yield* service.scratchpad).add(bot.id, input).pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_scratchpad_update: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, service } = yield* personalBot;
      return yield* (yield* service.scratchpad)
        .update(bot.id, input)
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_scratchpad_remove: Access.actsAsCaller(({ id }) =>
    Effect.gen(function* () {
      const { bot, service } = yield* personalBot;
      return yield* (yield* service.scratchpad).remove(bot.id, id).pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_search_history: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, service, thread } = yield* ownerChat;
      return {
        hits: yield* service.history(bot, thread.threadId, input).pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_read_history: Access.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, service, thread } = yield* ownerChat;
      return {
        messages: yield* service
          .history(bot, thread.threadId, input)
          .pipe(Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_update_self: Access.actsAsCaller(({ instructions, notifyOnFinish, ...fields }) =>
    Effect.gen(function* () {
      const { bot, service } = yield* ownerChat;
      yield* refuseDailyCheckIns(bot, fields.dailyCheckIns);
      return yield* service
        .selfSettings(
          bot.id,
          { ...fields, ...(instructions !== undefined ? { rolePrompt: instructions } : {}) },
          notifyOnFinish,
        )
        .pipe(Effect.mapError(failure));
    }),
  ),
  matter_bot_update: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, service } = yield* ownerChat;
      yield* refuseDailyCheckIns(bot, input.dailyCheckIns);
      const updated = yield* service.update(bot.id, input).pipe(Effect.mapError(failure));
      return { name: updated.name };
    }),
  ),
  matter_bot_memory_search: Access.readsAsCaller(({ query = "", past }) =>
    Effect.gen(function* () {
      const { bot, service, environmentId, thread } = yield* personalBot;
      const run = yield* readActiveRun(yield* loadCaller()).pipe(
        Effect.orElseSucceed(() => undefined),
      );
      const store = yield* Store.MatterBotStore;
      const docs = [
        ...(yield* store.documents(bot.id).pipe(Effect.mapError(failure))),
        ...(yield* store.documents(bot.id, true).pipe(Effect.mapError(failure))),
      ];
      if (past)
        return {
          hits: [],
          ...readMemoryArchiveEntries(
            docs.filter((d) => d.path === "ARCHIVE.md"),
            query,
          ),
        };
      if (!query) return { hits: [], note: "Supply a query to search active memory." };
      const notes = searchMemoryNotes(
        docs.filter((d) => d.path !== "ARCHIVE.md"),
        query,
      );
      // The message that asked is no memory of its answer.
      const hits = yield* service
        .searchMemory(bot, query, environmentId, run?.userMessageId)
        .pipe(Effect.mapError(failure));
      const matterCard = yield* showMemory(bot, thread.threadId, query, hits, run);
      return { hits, notes, ...(matterCard ? { matterCard } : {}) };
    }),
  ),
  matter_bot_memory_read: Access.readsAsCaller(({ path, shared }) =>
    Effect.gen(function* () {
      const { bot } = yield* personalBot;
      const result = yield* (yield* Store.MatterBotStore)
        .readMemory(bot.id, path, shared)
        .pipe(Effect.mapError(failure));
      return { ...result, content: maskMemoryCredentials(result.content) };
    }),
  ),
  matter_bot_remember: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot, thread, service } = yield* personalBot;
      const context = yield* loadCaller();
      const { caller } = context;
      if (!caller) return yield* deny("Memory requires a bot chat.");
      if (caller.activeRunId) {
        const run = yield* readActiveRun(context);
        const origin = run?.channelOrigin;
        if (
          outsideChannel(origin) ||
          (caller.runtimeMode === "auto" &&
            (yield* service
              .hasOutsideContent(caller.activeRunId)
              .pipe(Effect.orElseSucceed(() => true))))
        ) {
          const body = encodeMemoryChange(input);
          if (body.length > 7900)
            return yield* deny("Shorten this memory change so it can be reviewed.");
          const { card, result } = yield* Cards.post(
            {
              kind: "confirm",
              payload: { body, confirmLabel: "Save", cancelLabel: "Skip", tone: "default" },
            },
            "Save this memory after reading outside content?",
            "Memory awaits approval. End this turn without retrying.",
            { type: "memory_write", input },
          );
          return { status: "confirm_card" as const, cardId: card.id, ...result };
        }
      }
      return yield* (yield* Store.MatterBotStore)
        .remember(bot.id, input, {
          threadId: thread.threadId,
          runId: caller.activeRunId ?? undefined,
        })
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
      const { caller } = yield* loadCaller();
      const runId = binding
        ? (yield* currentDiscussion(service, bot, binding.roomId)).run.id
        : caller?.activeRunId;
      const { kind, title } = input;
      const content = yield* artifactPage(input, yield* botArtifactFiles(bot.id, caller)).pipe(
        Effect.flatMap((page) => unfoldPage(page, 0, () => Effect.die("no versions"))),
      );
      return {
        artifact: yield* artifacts
          .write(bot.id, { kind, title, content }, runId)
          .pipe(Effect.mapError(failure)),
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
        artifact: yield* artifacts
          .read(bot.id, artifactId, version)
          .pipe(Effect.map(foldPage), Effect.mapError(failure)),
      };
    }),
  ),
  matter_bot_artifact_update: Access.actsAsCaller((input) =>
    Effect.gen(function* () {
      const { bot } = yield* personalBot;
      const artifacts = yield* Artifacts.MatterBotArtifacts;
      const { caller } = yield* loadCaller();
      const { artifactId, title, expectedVersion } = input;
      const read = (version?: number) =>
        artifacts.read(bot.id, artifactId, version).pipe(Effect.mapError(failure));
      const { kind, version } = yield* read();
      const content = yield* artifactPage(
        { ...input, kind },
        yield* botArtifactFiles(bot.id, caller),
      ).pipe(Effect.flatMap((page) => unfoldPage(page, version, read)));
      return {
        artifact: yield* artifacts
          .write(bot.id, { artifactId, title, content, expectedVersion }, caller?.activeRunId)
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
      const { bot, thread, environmentId } = yield* personalBot;
      if (!bot.grants.createBots) return yield* deny("This bot needs the createBots grant.");
      const request = yield* encodeBotRequest(input).pipe(
        Effect.mapError(() => deny("Invalid bot proposal.")),
      );
      // Nothing is created until the user confirms this exact proposal on the card.
      return yield* proposeOnCard(
        `Hatch @${input.handle ?? input.name}?`,
        `@${bot.handle} wants to create a new Matter Bot. It is created only if you confirm.`,
        "Create bot",
        hatchPreview(input),
        {
          type: "bot_create",
          input: { environmentId, threadId: thread.threadId, request },
        },
      );
    }),
  ),
  matter_bot_routine_create: Access.writes((input) =>
    Effect.gen(function* () {
      const { bot, thread } = yield* personalBot;
      const proposal = yield* encodeRoutineProposal(input).pipe(
        Effect.mapError(() => deny("Invalid routine proposal.")),
      );
      const request = yield* encodeRoutineRequest(input).pipe(
        Effect.mapError(() => deny("Invalid routine proposal.")),
      );
      // One proposal makes one routine, however often its confirm is replayed.
      const state = `matter-bot-routine-create/${bot.id}/${thread.threadId}/${proposal}`;
      const digest = yield* Effect.promise(() =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(state)),
      );
      const key = Buffer.from(digest).toString("hex").slice(0, 32);
      return yield* proposeOnCard(
        `Add the automation "${input.title}"?`,
        `@${bot.handle} wants to add an automation to its chat. It is saved only if you confirm.`,
        "Add automation",
        routinePreview(input),
        { type: "routine_create", input: { key, request } },
      );
    }),
  ),
});

export const toolVisible =
  (addons: Pick<Addons.AddonConfigService["Service"], "isEnabled">) => () =>
    addons.isEnabled("matter-bots");
