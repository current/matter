import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

/** Sidebar: Home with the push-reveal drawer and no nav. Tabs: Dockside's nav, no drawer. */
export type MatterNavigationMode = "sidebar" | "tabs";

export const MATTER_NAVIGATION_STORAGE_KEY = "mattr:mobile-navigation:v1";
// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-navigation.json";

type NavigationChoice = { readonly value: MatterNavigationMode; readonly zen: boolean };
type Snapshot = NavigationChoice & { readonly loaded: boolean };

const DEFAULT: NavigationChoice = { value: "sidebar", zen: false };

export function parseStoredMatterNavigation(raw: string | null): NavigationChoice {
  if (!raw) return DEFAULT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT;
    const settings = parsed as Record<string, unknown>;
    return {
      value: settings[MATTER_NAVIGATION_STORAGE_KEY] === "tabs" ? "tabs" : "sidebar",
      zen: settings.zen === true,
    };
  } catch {
    return DEFAULT;
  }
}

let snapshot: Snapshot = { ...DEFAULT, loaded: false };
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
    .then(async (file) => (file.exists ? parseStoredMatterNavigation(await file.text()) : DEFAULT))
    .catch(() => DEFAULT)
    .then((value) => {
      // A choice made before the file was read wins over the file.
      if (!snapshot.loaded) emit({ loaded: true, ...value });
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
  update({ value, zen: false });
}

export function setZenMode(zen: boolean) {
  update({ value: snapshot.value, zen });
}

function update({ value, zen }: NavigationChoice) {
  if (snapshot.loaded && snapshot.value === value && snapshot.zen === zen) return;
  emit({ loaded: true, value, zen });
  const text = JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: value, zen });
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
  return snapshot.zen ? "sidebar" : snapshot.value;
}
