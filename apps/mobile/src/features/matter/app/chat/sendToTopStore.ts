import {
  DEFAULT_SEND_TO_TOP,
  SEND_TO_TOP_STORAGE_KEY,
  parseStoredSendToTop,
} from "@t3tools/client-runtime/matter/send-to-top";
import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-chat-send-to-top.json";

type Snapshot = { readonly loaded: boolean; readonly value: boolean };

let snapshot: Snapshot = { loaded: false, value: DEFAULT_SEND_TO_TOP };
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
    .then(async (file) => parseStoredSendToTop(file.exists ? await file.text() : null))
    .catch(() => DEFAULT_SEND_TO_TOP)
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

export function setSendToTop(value: boolean) {
  if (snapshot.loaded && snapshot.value === value) return;
  emit({ loaded: true, value });
  const text = JSON.stringify({ [SEND_TO_TOP_STORAGE_KEY]: value });
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

/** This device's "New messages scroll to top"; `loaded` is false until the file has been read. */
export function useSendToTopSetting(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
