import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-react";

import { useLocalStorage } from "./hooks/useLocalStorage";

/** Matter: per device, when the turn ticks down the left edge of a chat show. */
const MATTER_CHAT_MINIMAP_STORAGE_KEY = "mattr:chat-minimap:v1";

export const MatterChatMinimapMode = Schema.Literals(["auto", "always", "hover", "hidden"]);
export type MatterChatMinimapMode = typeof MatterChatMinimapMode.Type;

/** Tests keep upstream's minimap ("always" renders it untouched). */
export const DEFAULT_MATTER_CHAT_MINIMAP: MatterChatMinimapMode =
  import.meta.env.MODE === "test" ? "always" : "hover";

export const MATTER_CHAT_MINIMAP_MODES: ReadonlyArray<{
  readonly id: MatterChatMinimapMode;
  readonly name: string | Msg;
  readonly caption: string | Msg;
}> = [
  {
    id: "always",
    name: msg({ context: "Chat minimap visibility" })`Always`,
    caption: msg`Always shown when there is room beside the chat.`,
  },
  {
    id: "auto",
    name: msg({ context: "Chat minimap visibility" })`Auto`,
    caption: msg`Shows while you scroll or point at the left edge, then fades after a moment.`,
  },
  {
    id: "hover",
    name: msg({ context: "Chat minimap visibility" })`On hover`,
    caption: msg`Shows while the pointer is at the left edge of the chat.`,
  },
  {
    id: "hidden",
    name: msg({ context: "Chat minimap visibility" })`Hidden`,
    caption: msg`Never shown.`,
  },
];

export function useMatterChatMinimapSetting() {
  return useLocalStorage(
    MATTER_CHAT_MINIMAP_STORAGE_KEY,
    DEFAULT_MATTER_CHAT_MINIMAP,
    MatterChatMinimapMode,
  );
}
