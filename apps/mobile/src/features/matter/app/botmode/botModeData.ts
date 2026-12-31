import {
  botPinKey,
  pinnedBotsFirst,
  primaryBotsFirst,
} from "@t3tools/client-runtime/matter/bot-pins";
import {
  botRestingLine,
  type BotRestingLine,
} from "@t3tools/client-runtime/matter/bot-resting-line";
import { roomGroups } from "@t3tools/client-runtime/matter/room-discussions";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  matterBotRoleKey,
  type MatterBotActivity,
  type MatterBotAvatar,
} from "@t3tools/contracts/matterNativeBots";

import type { MachineBot } from "../api/matterBots";
import type { MachineRoom } from "../api/matterBotRooms";
import { botColorHex, botEyeInk, shippedBotAvatarShapePath } from "../bots/avatar/spec";
import { botLastLine } from "../bots/botLastLine";
import type { LatestReply } from "../drawer/chatPreview";
import { CHATS, groupZenChats } from "../zen/zenChats";
import type {
  BotModeBot,
  BotModeChat,
  BotModeData,
  BotModeFace,
  BotModeResult,
  BotModeRoom,
} from "./botModeTypes";

const RECENTS = 12;
const RESULTS = 20;

/** Within each pin group, bots that need you come first, as the Bots roster ranks them. */
const RANK: Record<MatterBotActivity, number> = {
  "needs-you": 0,
  failed: 1,
  working: 2,
  waiting: 3,
  idle: 4,
  offline: 5,
};

/** The grounds `MatterBotAvatar` cuts eyes from by default, so the bar's faces match the app's. */
const GROUNDS = {
  light: { background: "#FFFFFF", foreground: "#000000" },
  dark: { background: "#1C1C1E", foreground: "#FFFFFF" },
} as const;

export function botModeFace(avatar: MatterBotAvatar, ground: "light" | "dark"): BotModeFace | null {
  if (avatar.kind !== "mascot") return null;
  const color = botColorHex(avatar.color, ground === "dark");
  return {
    path: shippedBotAvatarShapePath(avatar.shape),
    color,
    eyes: botEyeInk(color, GROUNDS[ground]),
  };
}

export interface BotModeInput {
  /** The roster, already narrowed to the machines this device lists. */
  readonly bots: readonly MachineBot[];
  /** Machines connected and answering. */
  readonly online: ReadonlySet<EnvironmentId>;
  /** Machines this launch is still connecting to: their bots rest until one answers. */
  readonly connecting?: ReadonlySet<EnvironmentId>;
  /** Machines this device may operate. */
  readonly writable: ReadonlySet<EnvironmentId>;
  /** A connected bot's live activity (`liveBotActivity`). */
  readonly activity: (entry: MachineBot) => MatterBotActivity;
  /** Since when a working bot has sent nothing (`botQuietSince`). */
  readonly quietSince?: (entry: MachineBot) => string | null;
  readonly items: readonly MatterThreadItem[];
  readonly shellByKey: ReadonlyMap<string, EnvironmentThreadShell>;
  /** Connected, readable machines by id, as Zen groups chats. */
  readonly labels: ReadonlyMap<EnvironmentId, string>;
  /** Every listed machine's name, connected or not. */
  readonly machineNames: ReadonlyMap<EnvironmentId, string>;
  readonly replies: ReadonlyMap<string, LatestReply>;
  readonly rooms: readonly MachineRoom[];
  readonly pins: readonly string[];
  readonly ground: "light" | "dark";
  readonly loaded: boolean;
  readonly canAddBot: boolean;
  /** The activity in words, localized by the caller. */
  readonly status: (activity: MatterBotActivity, online: boolean, quiet: boolean) => string;
  readonly text: {
    readonly main: string;
    readonly chats: string;
    readonly untitled: string;
    readonly resting: (line: BotRestingLine) => string;
    readonly signIn: (site: string) => string;
  };
}

export function buildBotModeData(input: BotModeInput): BotModeData {
  const ranked = input.bots
    .map((entry): BotModeBot => {
      const { bot, environmentId } = entry;
      const online = input.online.has(environmentId);
      const connecting = !online && bot.enabled && input.connecting?.has(environmentId) === true;
      const activity = online ? input.activity(entry) : connecting ? "idle" : "offline";
      const main = bot.mainThreadId;
      const lastLine = botLastLine(entry, input.replies);
      const quietSince = activity === "working" ? (input.quietSince?.(entry) ?? null) : null;
      const status = input.status(activity, online || connecting, quietSince !== null);
      return {
        key: botPinKey(environmentId, bot.id),
        entry,
        name: bot.name,
        face: botModeFace(bot.avatar, input.ground),
        activity,
        quietSince,
        status,
        lastLine,
        detail:
          activity !== "idle"
            ? activity === "needs-you" && bot.signInSite
              ? input.text.signIn(bot.signInSite)
              : status
            : input.text.resting(botRestingLine(lastLine, matterBotRoleKey(bot.rolePrompt))!),
        chat: main === null ? null : { environmentId, threadId: main },
        online,
        writable: online && bot.enabled && input.writable.has(environmentId),
      };
    })
    .sort(
      (left, right) =>
        RANK[left.activity] - RANK[right.activity] || left.name.localeCompare(right.name),
    );
  const crew = primaryBotsFirst(
    pinnedBotsFirst(ranked, input.pins).map(({ pinned: _, ...bot }) => bot),
    (bot) => bot.entry.bot.primary === true,
  );
  const byKey = new Map(crew.map((bot) => [bot.key, bot]));

  const { recent } = groupZenChats({
    items: input.items,
    shellByKey: input.shellByKey,
    bots: input.bots,
    labels: input.labels,
    online: new Set(input.labels.keys()),
    writable: input.writable,
    main: input.text.main,
    chats: input.text.chats,
    untitled: input.text.untitled,
    canStartChat: false,
  });
  const chats = recent
    .filter((chat) => chat.group !== CHATS && byKey.has(chat.group))
    .map((chat): BotModeChat => {
      const bot = byKey.get(chat.group)!;
      return {
        key: chat.key,
        ref: chat.ref,
        title: chat.title,
        botKey: bot.key,
        botName: bot.name,
        face: bot.face,
        time: chat.time,
      };
    });

  const recents = chats.slice(0, RECENTS);

  const nameOf = (title: string) => title.trim().normalize().toLowerCase();
  const groups = roomGroups(input.rooms);
  const rooms = groups.map(({ main, target }): BotModeRoom => {
    const { environmentId, room } = main;
    const sharesName = groups.some(
      (other) =>
        other.main.environmentId !== environmentId &&
        nameOf(other.main.room.title) === nameOf(room.title),
    );
    return {
      key: `${environmentId}:${room.id}`,
      params: { environmentId: target.environmentId, roomId: target.room.id },
      title: room.title,
      members: room.memberIds
        .flatMap((id) => {
          const member = input.bots.find(
            (entry) => entry.environmentId === environmentId && entry.bot.id === id,
          );
          return member ? [member.bot.name] : [];
        })
        .join(", "),
      machine: sharesName ? (input.machineNames.get(environmentId) ?? null) : null,
    };
  });

  return { crew, recents, chats, rooms, loaded: input.loaded, canAddBot: input.canAddBot };
}

export function searchBotMode(data: BotModeData, query: string): BotModeResult[] {
  const term = query.trim().toLocaleLowerCase();
  if (!term) return [];
  const has = (...texts: string[]) => texts.some((text) => text.toLocaleLowerCase().includes(term));
  const bots = data.crew
    .filter((bot) => has(bot.name, `@${bot.entry.bot.handle}`))
    .map((bot): BotModeResult => ({
      key: `bot:${bot.key}`,
      title: bot.name,
      subtitle: `@${bot.entry.bot.handle}`,
      face: bot.face,
      symbol: null,
      target: { kind: "bot", botKey: bot.key },
    }));
  const rooms = data.rooms
    .filter((room) => has(room.title, room.members))
    .map((room): BotModeResult => ({
      key: `room:${room.key}`,
      title: room.title,
      subtitle: [room.machine, room.members].filter(Boolean).join(" · ") || null,
      face: null,
      symbol: "bubble.left.and.bubble.right",
      target: { kind: "room", params: room.params },
    }));
  const chats = (data.chats ?? data.recents)
    .filter((chat) => has(chat.title))
    .map((chat): BotModeResult => ({
      key: `chat:${chat.key}`,
      title: chat.title,
      subtitle: chat.botName,
      face: chat.face,
      symbol: null,
      target: { kind: "chat", ref: chat.ref },
    }));
  return [...bots, ...rooms, ...chats].slice(0, RESULTS);
}
