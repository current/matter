import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

const STORAGE_KEY = "matter:connect-sign-in:v1";
const FILE_NAME = "matter-connect-sign-in.json";

let ended = false;
/** What happens now wins over a file that is still being read. */
let touched = false;
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

function show(next: boolean) {
  if (ended === next) return;
  ended = next;
  for (const listener of listeners) listener();
}

function save(next: boolean) {
  touched = true;
  show(next);
  const text = JSON.stringify({ [STORAGE_KEY]: next ? "ended" : "none" });
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  loading ??= storeFile()
    .then(async (file) => {
      if (!file.exists) return;
      const stored: unknown = JSON.parse(await file.text());
      const value = stored && typeof stored === "object" ? Reflect.get(stored, STORAGE_KEY) : null;
      if (!touched && value === "ended") show(true);
    })
    .catch(() => undefined);
  return () => listeners.delete(listener);
}

/** The account was deleted or signed out elsewhere, so nobody here asked to sign out. */
export const noteConnectSignInEnded = () => save(true);
export const clearConnectSignInEnded = () => save(false);
/** Kept on the device, so an account that ended is still explained after a relaunch. */
export const useConnectSignInEnded = () => useSyncExternalStore(subscribe, () => ended);
