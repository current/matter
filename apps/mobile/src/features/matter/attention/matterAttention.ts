import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  matterAttentionQueue,
  nextAttentionKey,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m } from "../../../i18n/messages";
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
 * the Timeline's order, then finished chats nobody has opened, wrapping past the open one.
 */
export function matterNextAttention(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  activeKey: string | null,
  nowIso: string,
): MatterNextAttention {
  const items = buildMatterTimelineItems({ threads, projectNameByKey: new Map(), nowIso });
  const queue = matterAttentionQueueOf(items);
  const nextKey = nextAttentionKey(queue, activeKey);
  const next = nextKey === null || nextKey === activeKey ? null : (items.get(nextKey)?.ref ?? null);
  return {
    next,
    waiting: queue.filter((key) => key !== activeKey).length,
    empty: queue.length === 0,
  };
}

function matterAttentionQueueOf(items: ReturnType<typeof buildMatterTimelineItems>) {
  return matterAttentionQueue([...items.values()], {
    needsChildParents: parentsWithNeedsDescendant(items),
    sort: "updated",
  });
}

/** The queued chats' keys in visiting order, for counting what waits without picking the next. */
export function matterAttentionKeys(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  nowIso: string,
): ReadonlyArray<string> {
  return matterAttentionQueueOf(
    buildMatterTimelineItems({ threads, projectNameByKey: new Map(), nowIso }),
  );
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
