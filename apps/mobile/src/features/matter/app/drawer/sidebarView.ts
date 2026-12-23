import {
  MATTER_PROJECT_SORTS,
  type MatterProjectSort,
  type MatterTimelineGrouping,
} from "@t3tools/client-runtime/matter/timeline-feed";
import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-sidebar-view.json";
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

let view = DEFAULT_VIEW;
let changed: Partial<SidebarView> = {};
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(next: SidebarView) {
  view = next;
  for (const listener of listeners) listener();
}

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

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

function load() {
  loading ??= storeFile()
    .then(async (file) => parseSidebarView(file.exists ? await file.text() : null))
    .catch(() => DEFAULT_VIEW)
    // A choice made before the file was read wins over the file.
    .then((stored) => emit({ ...stored, ...changed }));
  return loading;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => listeners.delete(listener);
}

const getView = () => view;

export function setSidebarView(next: Partial<SidebarView>) {
  changed = { ...changed, ...next };
  emit({ ...view, ...next });
  // Written after the read, so an early choice keeps the rest of the file; one write at a time.
  writing = writing
    .then(load)
    .then(storeFile)
    .then((file) => writeFileAtomically(file, JSON.stringify({ [STORAGE_KEY]: view })))
    .catch(() => undefined);
}

/** How this device files the sidebar's chats. */
export function useSidebarView(): SidebarView {
  return useSyncExternalStore(subscribe, getView, getView);
}
