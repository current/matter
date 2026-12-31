import { roomDisplayTitle } from "@t3tools/client-runtime/matter/room-discussions";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { MatterBotRoom } from "@t3tools/contracts/matterBotRooms";
import type { BotIdentity } from "@t3tools/contracts/matterBots";
import {
  MatterBot,
  MatterBotTopicCreateRequest,
  matterBotMainThreadId,
  type MatterBotWithActivity,
} from "@t3tools/contracts/matterNativeBots";
import * as Schema from "effect/Schema";
import * as Atom from "effect/reactivity/Atom";

import type { IslandBot, IslandBotCommand } from "../../../../matter/island/types";
import { matterApiConfigFor } from "../addons/matterApi";
import { matterBotRoomsApi } from "../components/bots/matter/matterBotRoomsApi";
import {
  botChatBelongsTo,
  botTopicActivity,
} from "../components/bots/matter/matterBotTopics.logic";

type BotTarget = Pick<
  BotIdentity,
  "providerId" | "accountScopeId" | "remoteBotId" | "defaultConversationId"
>;

export function islandBotKey(environmentId: EnvironmentId, bot: BotTarget) {
  return JSON.stringify([
    environmentId,
    bot.providerId,
    bot.accountScopeId,
    bot.remoteBotId,
    bot.defaultConversationId,
  ]);
}

const isBotId = Schema.is(MatterBot.fields.id);
const isTopicNonce = Schema.is(MatterBotTopicCreateRequest.fields.clientNonce);
const isRoom = Schema.is(MatterBotRoom);

export function islandBotHostMatches(environmentId: EnvironmentId, prepared: PreparedConnection) {
  return (
    prepared.environmentId === environmentId &&
    prepared.target.environmentId === environmentId &&
    (!prepared.descriptor || prepared.descriptor.environmentId === environmentId) &&
    !!prepared.httpBaseUrl.trim()
  );
}

// Rooms have no shell stream. Read once on focus or a room write, dropping the old
// list immediately when the host, read permission or prepared connection changes.
export function createIslandBotHost(
  environmentId: EnvironmentId,
  access: Atom.Atom<PreparedConnection | null>,
) {
  return Atom.make((get) => {
    const prepared = get(access);
    if (!prepared || !islandBotHostMatches(environmentId, prepared)) return null;
    let live = true;
    get.addFinalizer(() => {
      live = false;
    });
    void matterBotRoomsApi
      .list(matterApiConfigFor(prepared))
      .then((rooms) => {
        if (live) get.setSelf({ prepared, rooms: islandBotRooms(environmentId, rooms) });
      })
      .catch(() => undefined);
    return { prepared, rooms: [] as ReturnType<typeof islandBotRooms> };
  });
}

export function islandBotMain(bot: BotTarget, shell: EnvironmentThreadShell | null) {
  if (
    !shell ||
    bot.providerId !== "matter" ||
    !isBotId(bot.remoteBotId) ||
    bot.accountScopeId !== shell.environmentId ||
    bot.defaultConversationId !== matterBotMainThreadId(bot.remoteBotId) ||
    shell.id !== bot.defaultConversationId ||
    shell.handoff?.state === "pending"
  )
    return false;
  return botChatBelongsTo(shell, { environmentId: shell.environmentId, threadId: shell.id }, null);
}

export function islandBotTopic(
  bot: BotTarget,
  main: EnvironmentThreadShell,
  shell: EnvironmentThreadShell,
) {
  if (
    !islandBotMain(bot, main) ||
    !shell.id.startsWith("matter-topic-") ||
    !isTopicNonce(shell.id.slice("matter-topic-".length)) ||
    shell.settledOverride === "settled" ||
    shell.handoff?.state === "pending" ||
    !botChatBelongsTo(
      shell,
      { environmentId: main.environmentId, threadId: main.id },
      main.projectId,
    )
  )
    return null;
  const activity = botTopicActivity(shell);
  const state = activity === "failed" ? "error" : activity;
  return {
    key: JSON.stringify(["topic", main.environmentId, bot.remoteBotId, shell.id]),
    title: shell.title,
    state,
    updatedAt: shell.updatedAt,
    link: {
      to: "/bots/matter/$botId",
      params: { botId: bot.remoteBotId },
      search: { environmentId: main.environmentId, topic: shell.id },
    },
  } as const;
}

// The rooms endpoint also returns a message preview. Keep only navigation metadata.
export function islandBotRooms(environmentId: EnvironmentId, rooms: readonly MatterBotRoom[]) {
  return rooms
    .filter((room) => isRoom(room) && room.archivedAt === null)
    .map((room) => {
      const state =
        room.state === "stopped"
          ? "stopped"
          : room.inFlight > 0
            ? "working"
            : room.state === "paused"
              ? "paused"
              : "idle";
      return {
        key: JSON.stringify(["room", environmentId, room.id]),
        title: roomDisplayTitle(room),
        state,
        updatedAt: room.lastMessageAt ?? room.createdAt,
        link: {
          to: "/bots/matter/rooms/$roomId",
          params: { roomId: room.id },
          search: { environmentId },
        },
      } as const;
    });
}

type BotShell = Pick<
  EnvironmentThreadShell,
  | "id"
  | "projectId"
  | "environmentId"
  | "archivedAt"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "hasActionableProposedPlan"
> & {
  runtime: Pick<NonNullable<EnvironmentThreadShell["runtime"]>, "activeRunId" | "status"> | null;
};

export function islandBotState(
  bot: Pick<BotIdentity, "status">,
  shell: BotShell | null,
  needsYou: boolean,
  offline: boolean,
): IslandBot["state"] {
  if (offline || bot.status === "offline") return "offline";
  if (
    needsYou ||
    shell?.hasPendingApprovals ||
    shell?.hasPendingUserInput ||
    shell?.pendingSubagentRequest ||
    shell?.hasActionableProposedPlan
  )
    return "needs-you";
  if (
    shell?.runtime?.status === "waiting" ||
    shell?.runtime?.status === "queued" ||
    bot.status === "suspended"
  )
    return "waiting";
  if (shell?.runtime?.activeRunId || bot.status === "working") return "working";
  if (bot.status === "error") return "error";
  return "idle";
}

// The roster can be a cached remote read. A fresh bot and a live main chat must still
// describe the same action, including the exact run the user chose to interrupt.
export function currentBotCommand(
  action: IslandBotCommand,
  environmentId: EnvironmentId,
  bot: BotTarget,
  fresh: Pick<
    MatterBotWithActivity,
    "id" | "projectId" | "enabled" | "archivedAt" | "mainThreadId" | "activity" | "signInSite"
  >,
  shell: BotShell | null,
) {
  if (
    bot.providerId !== "matter" ||
    bot.accountScopeId !== environmentId ||
    action.key !== islandBotKey(environmentId, bot) ||
    fresh.id !== bot.remoteBotId ||
    fresh.mainThreadId !== matterBotMainThreadId(bot.remoteBotId) ||
    !fresh.enabled ||
    fresh.archivedAt !== null ||
    fresh.signInSite ||
    fresh.mainThreadId !== bot.defaultConversationId ||
    !shell ||
    shell.archivedAt !== null ||
    shell.environmentId !== environmentId ||
    shell.id !== fresh.mainThreadId ||
    (fresh.projectId !== null && fresh.projectId !== shell.projectId) ||
    islandBotState({ status: "idle" }, shell, false, false) !== fresh.activity
  )
    return null;
  if (action.type === "stop-bot") {
    const runId = shell.runtime?.activeRunId;
    return fresh.activity === "working" && runId && runId === action.runId
      ? { type: "stop" as const, input: { threadId: shell.id, runId } }
      : null;
  }
  return fresh.activity === "idle" && typeof action.text === "string" && action.text.trim()
    ? { type: "reply" as const, text: action.text.trim() }
    : null;
}
