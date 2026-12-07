import {
  matterAttentionQueue,
  nextAttentionKey,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCrewBots } from "./MatterRailParts";
import { BellIcon } from "lucide-react";
import { msg } from "gt-react";
import { useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "../../../commandPaletteBus";
import { m } from "../../../i18n/messages";
import { registerCommands } from "../../../shortcuts/dispatcher";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../../CommandPalette.logic";
import { toastManager } from "../../ui/toast";
import { indexChildrenByParent, parentsWithNeedsChild } from "./matterFinalSidebar.logic";
import { useMatterTimelineSort } from "./matterSidebarStore";
import { type MatterSidebarModel, useMatterSidebarModel } from "./useMatterSidebarModel";

// Module state: the palette entry runs the mounted cycler without mounting its own model.
let cycleAttention: (() => void) | null = null;

/** Opens the next chat in the Timeline's Needs you order, then unseen finished chats. */
export function openNextAttentionThread(
  model: Pick<MatterSidebarModel, "items" | "children" | "activeThreadKey" | "actions">,
  sort: Parameters<typeof matterAttentionQueue>[1]["sort"],
  computers?: {
    ids: string[];
    activePath: string;
    computerTab: boolean;
    open: (id: string) => void;
  },
): void {
  const needsChildParents = parentsWithNeedsChild(indexChildrenByParent(model.children));
  const routes = new Map(
    computers?.ids.map((id) => ["/bots/matter/" + encodeURIComponent(id), id]),
  );
  const active =
    computers?.computerTab && routes.has(computers.activePath)
      ? computers.activePath
      : model.activeThreadKey;
  const queue = [
    ...routes.keys(),
    ...matterAttentionQueue(model.items, { needsChildParents, sort }),
  ];
  const nextKey = nextAttentionKey(queue, active);
  const bot = nextKey && routes.get(nextKey);
  if (bot && nextKey !== active) return computers?.open(bot);
  const next = model.items.find((item) => item.key === nextKey);
  if (next === undefined || next.key === active) {
    toastManager.add({
      id: "matter-attention-cycle",
      type: "info",
      title: queue.length === 0 ? m(msg("Nothing needs you")) : m(msg("Nothing else needs you")),
      timeout: 1500,
    });
    return;
  }
  model.actions.openThread(next);
}

/** Mounted once in the app layout, so the shortcut works whatever sidebar shows, open or closed. */
export function MatterAttentionCycling() {
  const model = useMatterSidebarModel();
  const [sort] = useMatterTimelineSort();
  const { bots } = useCrewBots();
  const navigate = useNavigate();
  const location = useLocation({
    select: ({ pathname, searchStr }) => ({
      activePath: pathname,
      computerTab: new URLSearchParams(searchStr).get("tab") === "computer",
    }),
  });
  const cycle = useEffectEvent(() =>
    openNextAttentionThread(model, sort, {
      ids: bots
        .filter((bot) => bot.providerId === "matter" && bot.metadata["signInSite"])
        .map((bot) => bot.remoteBotId),
      ...location,
      open: (botId) =>
        void navigate({
          to: "/bots/matter/$botId",
          params: { botId },
          search: { tab: "computer" },
        }),
    }),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the global shortcut with the keyboard dispatcher
  useEffect(() => {
    const run = () => cycle();
    cycleAttention = run;
    const dispose = registerCommands(
      {
        "thread.nextAttention": (event) => {
          if (event.isComposing || isCommandPaletteOpen()) return false;
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) run();
        },
      },
      {
        when: (event) =>
          !(event.target instanceof Element && event.target.closest("[data-keybinding-capture]")),
      },
    );
    return () => {
      dispose();
      if (cycleAttention === run) cycleAttention = null;
    };
  }, []);
  return null;
}

/** The palette's entry for the same jump; it shows the shortcut and says when nothing waits. */
export function matterAttentionPaletteItem(): CommandPaletteActionItem {
  return {
    kind: "action",
    value: "action:matter-next-attention",
    searchTerms: ["needs you", "attention", "next", "unread", "waiting", "inbox", "review"],
    title: m(msg("Next thread that needs you")),
    icon: <BellIcon className={ITEM_ICON_CLASS} />,
    shortcutCommand: "thread.nextAttention",
    run: async () => {
      cycleAttention?.();
    },
  };
}
