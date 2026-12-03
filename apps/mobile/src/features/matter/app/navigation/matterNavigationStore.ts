import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

/** Sidebar: Home with the push-reveal drawer and no nav. Tabs: Dockside's nav, no drawer. */
export type MatterNavigationMode = "sidebar" | "tabs";

export const MATTER_NAVIGATION_STORAGE_KEY = "mattr:mobile-navigation:v1";
// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-navigation.json";

export function parseStoredMatterNavigation(raw: string | null): MatterNavigationMode {
  if (raw === null) return "sidebar";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return "sidebar";
    return (parsed as Record<string, unknown>)[MATTER_NAVIGATION_STORAGE_KEY] === "tabs"
      ? "tabs"
      : "sidebar";
  } catch {
    return "sidebar";
  }
}

type Snapshot = { readonly loaded: boolean; readonly value: MatterNavigationMode };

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
    .then(async (file) =>
      file.exists ? parseStoredMatterNavigation(await file.text()) : "sidebar",
    )
    .catch((): MatterNavigationMode => "sidebar")
    .then((value) => {
      // A choice made before the file was read wins over the file.
      if (!snapshot.loaded) emit({ loaded: true, value });
    });
}

// Read at import, so the shell rarely waits on the file before its first frame.
load();

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

export function setMatterNavigationMode(value: MatterNavigationMode) {
  if (snapshot.loaded && snapshot.value === value) return;
  emit({ loaded: true, value });
  const text = JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: value });
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

/** This device's navigation; `loaded` is false until the stored choice has been read. */
export function useMatterNavigationMode(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** The choice outside React; Sidebar until the stored one is read. */
export function readMatterNavigationMode(): MatterNavigationMode {
  return snapshot.value;
}
