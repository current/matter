import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { writeFileAtomically } from "../../../lib/atomic-file";

export type MatterInterface = "matter" | "classic";

export const MATTER_INTERFACE_STORAGE_KEY = "mattr:mobile-interface:v1";
// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-interface.json";

/** The new app is iOS-only; Android always runs the classic interface. */
export const MATTER_INTERFACE_AVAILABLE = Platform.OS === "ios";

export function parseStoredMatterInterface(raw: string | null): MatterInterface {
  if (raw === null) return "matter";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return "matter";
    return (parsed as Record<string, unknown>)[MATTER_INTERFACE_STORAGE_KEY] === "classic"
      ? "classic"
      : "matter";
  } catch {
    return "matter";
  }
}

type Snapshot = { readonly loaded: boolean; readonly value: MatterInterface };

let snapshot: Snapshot = { loaded: false, value: "matter" };
let launched: MatterInterface | null = null;
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(next: Snapshot) {
  if (next.loaded) launched ??= next.value;
  snapshot = next;
  for (const listener of listeners) listener();
}

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

function load() {
  loading ??= storeFile()
    .then(async (file) => (file.exists ? parseStoredMatterInterface(await file.text()) : "matter"))
    .catch((): MatterInterface => "matter")
    .then((value) => {
      // A switch made before the file was read wins over the file.
      if (!snapshot.loaded) emit({ loaded: true, value });
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

export function setMatterInterface(value: MatterInterface) {
  if (snapshot.loaded && snapshot.value === value) return;
  emit({ loaded: true, value });
  const text = JSON.stringify({ [MATTER_INTERFACE_STORAGE_KEY]: value });
  // One write at a time, so quick toggles land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

/** The interface this launch opened in, once known; launch links belong to it alone. */
export function launchedMatterInterface(): MatterInterface | null {
  return launched;
}

/** This device's interface; `loaded` is false until the stored choice has been read. */
export function useMatterInterface(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Whether the new interface is the one showing. */
export function matterInterfaceShowing(): boolean {
  return MATTER_INTERFACE_AVAILABLE && snapshot.value === "matter";
}

/** Runs `run` with whether the new interface is showing, once the stored choice is known. */
export function whenMatterInterfaceKnown(run: (matter: boolean) => void) {
  if (!MATTER_INTERFACE_AVAILABLE) return run(false);
  if (snapshot.loaded) return run(snapshot.value === "matter");
  const listener = () => {
    if (!snapshot.loaded) return;
    listeners.delete(listener);
    const matter = snapshot.value === "matter";
    // Deferred, so a throwing `run` can't stop the other listeners (the gate among them).
    queueMicrotask(() => run(matter));
  };
  listeners.add(listener);
  load();
}
