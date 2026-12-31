import type { MatterBotActivity } from "@t3tools/contracts/matterNativeBots";

import type { MachineBot } from "../api/matterBots";
import type { RoomParams } from "../bots/routes";
import type { ChatParams } from "../navigation/matterRoutes";

/** Bot Mode's own pages, shown in Home's place. Settings is the shell's section. */
export type BotModePage = "crew" | "rooms";

/** A mascot's still picture, drawn natively by the bar: its body path in the 259-unit box. */
export interface BotModeFace {
  readonly path: string;
  readonly color: string;
  readonly eyes: string;
}

export interface BotModeBot {
  /** `botPinKey(environmentId, bot.id)`. */
  readonly key: string;
  readonly entry: MachineBot;
  readonly name: string;
  /** Null for an image avatar, which the bar draws as a placeholder. */
  readonly face: BotModeFace | null;
  readonly activity: MatterBotActivity;
  /** Since when a working bot has sent nothing, once that is long enough to say so. */
  readonly quietSince: string | null;
  /** The activity in words: "Working", "No activity", "Needs you", "Idle"… */
  readonly status: string;
  /** Its conversation's newest line: its host's word, else the reply this device has read. */
  readonly lastLine: string | null;
  /** What its row says under the name: what it waits on or is doing, else its resting line. */
  readonly detail: string;
  /** The bot's main chat, or null while it is being set up. */
  readonly chat: ChatParams | null;
  /** Its machine is connected and readable. */
  readonly online: boolean;
  /** A new conversation can be started with it. */
  readonly writable: boolean;
}

export interface BotModeChat {
  readonly key: string;
  readonly ref: ChatParams;
  readonly title: string;
  /** The bot the conversation belongs to. */
  readonly botKey: string;
  readonly botName: string;
  readonly face: BotModeFace | null;
  readonly time: number;
}

export interface BotModeRoom {
  readonly key: string;
  readonly params: RoomParams;
  readonly title: string;
  /** Its members' names, joined for a subtitle. */
  readonly members: string;
  /** Its machine's name, only while another machine has a room of the same name. */
  readonly machine: string | null;
}

export type BotModeTarget =
  | { readonly kind: "bot"; readonly botKey: string }
  | { readonly kind: "chat"; readonly ref: ChatParams }
  | { readonly kind: "room"; readonly params: RoomParams };

export interface BotModeResult {
  readonly key: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly face: BotModeFace | null;
  /** Shown when there is no face: a room's glyph. */
  readonly symbol: string | null;
  readonly target: BotModeTarget;
}

export interface BotModeData {
  /** Needs you first, then working, then by name; pinned bots lead. */
  readonly crew: readonly BotModeBot[];
  /** Bot conversations, newest first. */
  readonly recents: readonly BotModeChat[];
  /** Every listed bot conversation, newest first, which search reads; recents when absent. */
  readonly chats?: readonly BotModeChat[];
  readonly rooms: readonly BotModeRoom[];
  /** False until the roster has loaded once. */
  readonly loaded: boolean;
  /** A connected machine can take a new bot. */
  readonly canAddBot: boolean;
}
