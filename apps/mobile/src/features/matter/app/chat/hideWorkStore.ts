import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-chat-hide-work.json";
const STORAGE_KEY = "mattr:chat-hide-work:v1";
const DEFAULT_HIDE_WORK = false;

type Snapshot = { readonly loaded: boolean; readonly value: boolean };

let snapshot: Snapshot = { loaded: false, value: DEFAULT_HIDE_WORK };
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

function parseStored(text: string | null): boolean {
  if (text === null) return DEFAULT_HIDE_WORK;
  const value: unknown = (JSON.parse(text) as Record<string, unknown> | null)?.[STORAGE_KEY];
  return typeof value === "boolean" ? value : DEFAULT_HIDE_WORK;
}

function load() {
  loading ??= storeFile()
    .then(async (file) => parseStored(file.exists ? await file.text() : null))
    .catch(() => DEFAULT_HIDE_WORK)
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

export function setHideWork(value: boolean) {
  if (snapshot.loaded && snapshot.value === value) return;
  emit({ loaded: true, value });
  const text = JSON.stringify({ [STORAGE_KEY]: value });
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

/** This device's "Hide Work Details"; `loaded` is false until the file has been read. */
export function useHideWorkSetting(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
