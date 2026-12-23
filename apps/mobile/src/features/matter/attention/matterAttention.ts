import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  matterAttentionChats,
  nextAttentionKey,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { needsYouChats } from "@t3tools/client-runtime/matter/needs-you";
import type { MatterOrchestratorRowSummary } from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { mSource as m } from "gt-react-native";
import type { CommandPaletteItem } from "../../keyboard/commandPaletteItems";

import {
  buildMatterTimelineItems,
  parentsWithNeedsDescendant,
} from "../timeline/matterTimelineList";

export interface MatterNextAttention {
  /** The chat to open next, or null when nothing but the open chat is queued. */
  readonly next: ScopedThreadRef | null;
  /** Queued chats other than the open one. */
  readonly waiting: number;
  /** Nothing is queued at all, not even the open chat. */
  readonly empty: boolean;
}

/**
 * Desktop's Thread: Next That Needs You over the threads Home lists: the Needs you section in
 * the Timeline's order, then finished chats nobody has opened, wrapping past the open one. A bot's
 * conversations queue as the bot's chat they open in (Main, or a topic), once each.
 */
export function matterNextAttention(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  activeKey: string | null,
  nowIso: string,
  orchestrator?: OrchestratorSummaries,
): MatterNextAttention {
  const chats = matterAttentionChatsOf(itemsOf(threads, nowIso, orchestrator));
  const queue = chats.map((chat) => chat.key);
  const nextKey = nextAttentionKey(queue, activeKey);
  const next =
    nextKey === null || nextKey === activeKey
      ? null
      : (chats.find((chat) => chat.key === nextKey)?.ref ?? null);
  return {
    next,
    waiting: queue.filter((key) => key !== activeKey).length,
    empty: queue.length === 0,
  };
}

type OrchestratorSummaries = ReadonlyMap<string, MatterOrchestratorRowSummary>;

function itemsOf(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
  orchestrator: OrchestratorSummaries | undefined,
) {
  return buildMatterTimelineItems({
    threads,
    projectNameByKey: new Map(),
    nowIso,
    ...(orchestrator === undefined ? {} : { orchestrator }),
  });
}

function matterAttentionChatsOf(items: ReturnType<typeof buildMatterTimelineItems>) {
  return matterAttentionChats(items, {
    needsChildParents: parentsWithNeedsDescendant(items),
    sort: "updated",
  });
}

/** The queued chats' keys in visiting order, for counting what waits without picking the next. */
export function matterAttentionKeys(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
  orchestrator?: OrchestratorSummaries,
): ReadonlyArray<string> {
  return matterAttentionChatsOf(itemsOf(threads, nowIso, orchestrator)).map((chat) => chat.key);
}

export interface MatterNeedsYouChat {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly failed: boolean;
  /** A bot that waits; the list names it, not the thread. */
  readonly botId: string | null;
}

/** The chats that wait on the user, by the rule the Mac's Needs you page counts with. */
export function matterNeedsYouChats(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
  orchestrator?: OrchestratorSummaries,
): ReadonlyArray<MatterNeedsYouChat> {
  const items = itemsOf(threads, nowIso, orchestrator);
  return needsYouChats(items, parentsWithNeedsDescendant(items)).map(
    ({ key, ref, item, botId }) => ({ key, ref, title: item.title, failed: item.failed, botId }),
  );
}

export function matterNeedsYouCount(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
  orchestrator?: OrchestratorSummaries,
): number {
  return matterNeedsYouChats(threads, nowIso, orchestrator).length;
}

export function matterActiveThreadKey(ref: ScopedThreadRef | null): string | null {
  return ref === null ? null : scopedThreadKey(ref);
}

/** The palette's entry; it runs the same command as ⌘⇧U, which says when nothing waits. */
export function matterNextAttentionPaletteItem(run: () => void): CommandPaletteItem {
  return {
    key: "matterNextAttention",
    kind: "action",
    title: m(msg("Next thread that needs you")),
    searchTerms: ["needs you", "attention", "next", "unread", "waiting", "inbox", "review"],
    run,
  };
}
