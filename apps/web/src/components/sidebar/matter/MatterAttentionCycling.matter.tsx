import {
  matterAttentionQueue,
  nextAttentionKey,
} from "@t3tools/client-runtime/matter/timeline-feed";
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
): void {
  const needsChildParents = parentsWithNeedsChild(indexChildrenByParent(model.children));
  const queue = matterAttentionQueue(model.items, { needsChildParents, sort });
  const nextKey = nextAttentionKey(queue, model.activeThreadKey);
  const next = model.items.find((item) => item.key === nextKey);
  if (next === undefined || next.key === model.activeThreadKey) {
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
  const cycle = useEffectEvent(() => openNextAttentionThread(model, sort));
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
