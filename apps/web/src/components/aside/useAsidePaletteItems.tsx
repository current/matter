import { groupAsideSessions } from "@t3tools/client-runtime/matter/aside";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { GlobeIcon, MessageSquarePlusIcon } from "lucide-react";
import { useEffect } from "react";

import { useMatterApiConfig } from "../../addons/matterApi";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteSubmenuItem,
} from "../CommandPalette.logic";
import { ASIDE_ACTIVITY_LABELS } from "./asideChat.logic";
import { retainAsideSessions, useAsideSessionsState } from "./asideStore";

const RECENT_LIMIT = 20;

/** "New Aside chat" and "Aside chats…". Reads the chat list while the palette is open. */
export function useAsidePaletteItems(
  enabled: boolean,
): ReadonlyArray<CommandPaletteActionItem | CommandPaletteSubmenuItem> {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const config = useMatterApiConfig();
  const { sessions } = useAsideSessionsState();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the server's Aside chat list while the palette is open
  useEffect(() => {
    if (!enabled || config === null) return;
    return retainAsideSessions(config);
  }, [enabled, config]);
  if (!enabled) return [];
  const newChat: CommandPaletteActionItem = {
    kind: "action",
    value: "action:aside-new-chat",
    searchTerms: ["aside", "browser", "new", "chat", "web", "browse"],
    title: gt`New Aside chat`,
    icon: <MessageSquarePlusIcon className={ITEM_ICON_CLASS} />,
    run: async () => {
      await navigate({ to: "/aside/new" });
    },
  };
  if (!sessions || sessions.length === 0) return [newChat];
  const items: ReadonlyArray<CommandPaletteActionItem> = groupAsideSessions(sessions)
    .slice(0, RECENT_LIMIT)
    .map(({ session, activity }) => ({
      kind: "action",
      value: `aside-session:${session.id}`,
      searchTerms: [session.title, "aside"],
      title: session.title || gt`Untitled Aside chat`,
      description: m(ASIDE_ACTIVITY_LABELS[activity]),
      icon: <GlobeIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/aside/$sessionId", params: { sessionId: session.id } });
      },
    }));
  return [
    newChat,
    {
      kind: "submenu",
      value: "action:aside-chats",
      searchTerms: ["aside", "browser", "chats", "open"],
      title: gt`Aside chats…`,
      icon: <GlobeIcon className={ITEM_ICON_CLASS} />,
      addonIcon: <GlobeIcon className={ADDON_ICON_CLASS} />,
      groups: [{ value: "aside-chats", label: gt`Aside`, items }],
    },
  ];
}
