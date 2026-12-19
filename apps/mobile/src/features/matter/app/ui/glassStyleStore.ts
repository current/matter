import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-glass-style.json";

export type GlassStyle = "custom" | "regular";

type Snapshot = { readonly loaded: boolean; readonly value: GlassStyle };

let snapshot: Snapshot = { loaded: false, value: "custom" };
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
    .then(async (file): Promise<GlassStyle> => {
      if (!file.exists) return "custom";
      const saved: unknown = JSON.parse(await file.text());
      return saved === "regular" ? "regular" : "custom";
    })
    .catch((): GlassStyle => "custom")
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

export function setGlassStyle(value: GlassStyle) {
  if (snapshot.loaded && snapshot.value === value) return;
  emit({ loaded: true, value });
  const text = JSON.stringify(value);
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

export function useGlassStyle(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
