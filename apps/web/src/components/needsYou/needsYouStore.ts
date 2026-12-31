import type { buildNeedsYou } from "@t3tools/client-runtime/matter/needs-you";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useSyncExternalStore } from "react";

import type { BotInboxItem } from "../bots/matter/inbox/botInbox";
import type { CrewRow } from "../sidebar/matter/MatterCrewBots";
import type { MatterChildItem } from "../sidebar/matter/matterFinalSidebar.logic";
import type { MatterSidebarProject } from "../sidebar/matter/useMatterSidebarModel";
import type { MatterThreadItem } from "../sidebar/matter/matterSidebar.logic";

export interface NeedsYouWebBot {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly row: CrewRow;
}

export type NeedsYouWebFeed = ReturnType<
  typeof buildNeedsYou<MatterThreadItem, BotInboxItem, NeedsYouWebBot>
>;
export type NeedsYouWebEntry = NeedsYouWebFeed["waiting"][number];

export interface NeedsYouProblem {
  readonly environmentId: EnvironmentId;
  readonly name: string;
  /** `outdated`: it answers, but is too old to say everything that waits there. */
  readonly kind: "unreachable" | "outdated";
}

export interface NeedsYouSnapshot {
  readonly feed: NeedsYouWebFeed;
  /** Subagents, for the one that asks under a chat. */
  readonly children: ReadonlyArray<MatterChildItem>;
  readonly projects: ReadonlyArray<MatterSidebarProject>;
  readonly openChat: (item: MatterThreadItem) => void;
  /** Computers whose waiting things may be missing here. */
  readonly problems: ReadonlyArray<NeedsYouProblem>;
  /** A computer hasn't answered yet. */
  readonly loading: boolean;
}

// One feed for every surface: the app layout publishes it, so the sidebar, its rail, the page and
// the Dock badge can't disagree.
let snapshot: NeedsYouSnapshot | null = null;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function publishNeedsYou(next: NeedsYouSnapshot | null): void {
  if (next === snapshot) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

/** Everything that waits, or null before the app layout has read it. */
export function useNeedsYou(): NeedsYouSnapshot | null {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** How many things wait on the user, the same number on every surface. */
export function useNeedsYouCount(): number {
  return useSyncExternalStore(subscribe, () => snapshot?.feed.waiting.length ?? 0);
}
