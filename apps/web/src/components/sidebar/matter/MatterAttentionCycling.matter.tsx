import { DecisionHosts } from "../../decisions/decisionHosts";
import {
  matterAttentionChats,
  nextAttentionKey,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useCrewBots } from "./MatterRailParts";
import { BellIcon } from "lucide-react";
import { msg } from "gt-react";
import { useEffect, useEffectEvent, useSyncExternalStore } from "react";

import { isCommandPaletteOpen } from "../../../commandPaletteBus";
import { mSource as m } from "gt-react";
import { registerCommands } from "../../../shortcuts/dispatcher";
import { usePrimaryEnvironmentId } from "../../../state/environments";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../../CommandPalette.logic";
import { matterBotLink, type NativeCrewBot } from "../../bots/matter/matterBotHosts";
import { toastManager } from "../../ui/toast";
import { indexChildrenByParent, parentsWithNeedsChild } from "./matterFinalSidebar.logic";
import { useMatterInboxProjectFilter, useMatterTimelineSort } from "./matterSidebarStore";
import { needsYouRows } from "./matterTimelineSidebar.logic";
import { type MatterSidebarModel, useMatterSidebarModel } from "./useMatterSidebarModel";

// Module state: the palette entry and the closed sidebar's rail use the mounted cycler's model
// rather than mounting their own.
let cycleAttention: (() => void) | null = null;
let startNewThread: (() => void) | null = null;
let needsYouCount = 0;
const needsYouListeners = new Set<() => void>();

/** Runs Thread: Next That Needs You, as the shortcut does. */
export function runNextAttention(): void {
  cycleAttention?.();
}

/** Starts a thread where the Timeline's New thread row would. */
export function startMatterNewThread(): void {
  startNewThread?.();
}

/** The Timeline's Needs you count: threads that raise a hand plus bots that wait. */
export function useMatterNeedsYouCount(): number {
  return useSyncExternalStore(
    (listener) => {
      needsYouListeners.add(listener);
      return () => needsYouListeners.delete(listener);
    },
    () => needsYouCount,
  );
}

type WaitingComputer = Pick<NativeCrewBot, "environmentId" | "remoteBotId">;

/** Opens the next chat in the Timeline's Needs you order, then unseen finished chats. */
export function openNextAttentionThread(
  model: Pick<MatterSidebarModel, "items" | "children" | "activeThreadKey" | "actions">,
  sort: Parameters<typeof matterAttentionChats>[1]["sort"],
  computers?: {
    bots: readonly WaitingComputer[];
    activePath: string;
    environmentId: string | null;
    computerTab: boolean;
    open: (bot: WaitingComputer) => void;
  },
): void {
  const needsChildParents = parentsWithNeedsChild(indexChildrenByParent(model.children));
  const routes = new Map(
    computers?.bots.map((bot) => [
      JSON.stringify([bot.environmentId, "/bots/matter/" + encodeURIComponent(bot.remoteBotId)]),
      bot,
    ]),
  );
  const current = computers?.computerTab
    ? JSON.stringify([computers.environmentId, computers.activePath])
    : null;
  const active = current && routes.has(current) ? current : model.activeThreadKey;
  // A bot's conversations queue under the chat its page opens, once each.
  const chats = new Map(
    matterAttentionChats(new Map(model.items.map((item) => [item.key, item])), {
      needsChildParents,
      sort,
    }).map((chat) => [chat.key, chat.item]),
  );
  const queue = [...routes.keys(), ...chats.keys()];
  const nextKey = nextAttentionKey(queue, active);
  const bot = nextKey && routes.get(nextKey);
  if (bot && nextKey !== active) return computers?.open(bot);
  const next = nextKey === null || nextKey === active ? undefined : chats.get(nextKey);
  if (next === undefined) {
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
  const { native, rows, needsCount: crewNeedsCount } = useCrewBots();
  const [projectFilter] = useMatterInboxProjectFilter();
  const primaryId = usePrimaryEnvironmentId();
  const navigate = useNavigate();
  const location = useLocation({
    select: ({ pathname, search }) => ({
      activePath: pathname,
      environmentId: search.environmentId === undefined ? primaryId : search.environmentId,
      computerTab: search.tab === "computer",
    }),
  });
  const cycle = useEffectEvent(() =>
    openNextAttentionThread(model, sort, {
      bots: rows.flatMap(({ bot }) =>
        "environmentId" in bot &&
        bot.metadata["signInSite"] &&
        native.writable.has(bot.environmentId)
          ? [bot]
          : [],
      ),
      ...location,
      open: (bot) => void navigate(matterBotLink(bot, "computer")),
    }),
  );
  const needsCount =
    needsYouRows(model.items, parentsWithNeedsChild(indexChildrenByParent(model.children))).length +
    crewNeedsCount;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the count to the module store the closed sidebar's rail reads
  useEffect(() => {
    if (needsYouCount === needsCount) return;
    needsYouCount = needsCount;
    for (const listener of needsYouListeners) listener();
  }, [needsCount]);
  const newThread = useEffectEvent(() => {
    const scoped =
      projectFilter !== null && model.projects.some((project) => project.key === projectFilter)
        ? projectFilter
        : null;
    const active =
      model.items.find((item) => item.key === model.activeThreadKey) ??
      model.children.find((child) => child.key === model.activeThreadKey);
    model.actions.newThread(scoped ?? active?.projectKey ?? null);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the global shortcut with the keyboard dispatcher
  useEffect(() => {
    const run = () => cycle();
    const create = () => newThread();
    cycleAttention = run;
    startNewThread = create;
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
      if (startNewThread === create) startNewThread = null;
    };
  }, []);
  return <DecisionHosts />;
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
      runNextAttention();
    },
  };
}
