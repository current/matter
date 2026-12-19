import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-sidebar-button.json";

export type SidebarButtonStyle = "sidebar" | "morph";

type Snapshot = { readonly loaded: boolean; readonly value: SidebarButtonStyle };

let snapshot: Snapshot = { loaded: false, value: "sidebar" };
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(next: Snapshot) {
  snapshot = next;
  for (const listener of listeners) listener();
}

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

function load() {
  loading ??= storeFile()
    .then(async (file): Promise<SidebarButtonStyle> => {
      if (!file.exists) return "sidebar";
      const saved: unknown = JSON.parse(await file.text());
      return saved === "morph" ? "morph" : "sidebar";
    })
    .catch((): SidebarButtonStyle => "sidebar")
    .then((value) => {
      // A choice made before the file was read wins over the file.
      if (!snapshot.loaded) emit({ loaded: true, value });
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

export function setSidebarButtonStyle(value: SidebarButtonStyle) {
  if (snapshot.loaded && snapshot.value === value) return;
  emit({ loaded: true, value });
  const text = JSON.stringify(value);
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

export function useSidebarButtonStyle(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
