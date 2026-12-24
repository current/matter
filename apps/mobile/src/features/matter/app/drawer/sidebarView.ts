import {
  MATTER_PROJECT_SORTS,
  type MatterProjectSort,
  type MatterTimelineGrouping,
} from "@t3tools/client-runtime/matter/timeline-feed";

import { createDeviceChoice } from "../ui/deviceChoice";

const STORAGE_KEY = "mattr:sidebar-view:v1";

export const DRAWER_GROUPINGS = [
  "activity",
  "project",
  "status",
  "machine",
] as const satisfies ReadonlyArray<MatterTimelineGrouping>;
export type DrawerGrouping = (typeof DRAWER_GROUPINGS)[number];

export interface SidebarView {
  /** Null until someone chooses here, which leaves the older by-project choice in force. */
  readonly grouping: DrawerGrouping | null;
  readonly projectSort: MatterProjectSort;
  /** The order set by hand, as project section ids. */
  readonly projectOrder: ReadonlyArray<string>;
}

const DEFAULT_VIEW: SidebarView = { grouping: null, projectSort: "recent", projectOrder: [] };

export function parseSidebarView(text: string | null): SidebarView {
  if (text === null) return DEFAULT_VIEW;
  try {
    const stored = (JSON.parse(text) as Record<string, Partial<SidebarView>> | null)?.[STORAGE_KEY];
    const order: unknown = stored?.projectOrder;
    return {
      grouping: DRAWER_GROUPINGS.find((grouping) => grouping === stored?.grouping) ?? null,
      projectSort: MATTER_PROJECT_SORTS.find((sort) => sort === stored?.projectSort) ?? "recent",
      projectOrder: Array.isArray(order)
        ? order.filter((id): id is string => typeof id === "string")
        : [],
    };
  } catch {
    return DEFAULT_VIEW;
  }
}

const sidebarView = createDeviceChoice<SidebarView>({
  fileName: "matter-sidebar-view.json",
  parse: parseSidebarView,
  serialize: (value) => JSON.stringify({ [STORAGE_KEY]: value }),
  fallback: DEFAULT_VIEW,
});

export function setSidebarView(next: Partial<SidebarView>) {
  sidebarView.set({ ...sidebarView.get().value, ...next });
}

/** How this device files the sidebar's chats. */
export function useSidebarView(): SidebarView {
  return sidebarView.useChoice().value;
}
