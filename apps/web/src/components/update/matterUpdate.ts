// What opens the update dialog, the choice to update when the chats finish, and what the last
// update brought. Apart from the dialog, which loads after the first screen.
import { MatterWhatsNewEntry } from "@t3tools/contracts/matterWhatsNew";
import { type MatterWhatsNew } from "@t3tools/shared/matterWhatsNew";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { APP_VERSION } from "../../branding";
import { isElectron } from "../../env";
import {
  getLocalStorageItem,
  removeLocalStorageItem,
  setLocalStorageItem,
  useLocalStorage,
} from "../../hooks/useLocalStorage";

import { randomUUID } from "../../lib/utils";

/** `notes` shows what the last update brought, with nothing to install. */
export type MatterUpdateView = "update" | "notes";

let open: MatterUpdateView | null = null;
const listeners = new Set<() => void>();
const setOpen = (next: MatterUpdateView | null) => {
  open = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Tests keep upstream's own dialogs, which their suites assert on. */
export const HAS_MATTER_UPDATE = import.meta.env.MODE !== "test";

/** Opens the dialog in the main window, also when Settings asks from its own. */
export function openMatterUpdate(view: MatterUpdateView = "update"): boolean {
  if (!HAS_MATTER_UPDATE) return false;
  setOpen(view);
  if (!document.hasFocus()) void window.desktopBridge?.revealWindow?.();
  return true;
}
export const closeMatterUpdate = () => setOpen(null);
/** The open dialog tells how an update went, so nothing else needs to. */
export const isMatterUpdateOpen = () => open === "update";
export const useMatterUpdateView = () =>
  useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );

const WAIT_KEY = "matter:update-wait:v1";
const WaitingLaunch = Schema.NullOr(Schema.String);
// A desktop shell from before launch ids: the page's own id, so a reload forgets the choice.
const pageId = randomUUID();
const launchId = () => window.desktopBridge?.matterLaunchId ?? pageId;

/**
 * The choice to update when this computer's chats finish. It survives a reload and not a quit:
 * the saved launch has to be the one still running.
 */
export function useMatterUpdateWait(): readonly [boolean, (waits: boolean) => void] {
  const [launch, setLaunch] = useLocalStorage(WAIT_KEY, null, WaitingLaunch);
  return [
    isElectron && launch !== null && launch === launchId(),
    (waits) => setLaunch(waits ? launchId() : null),
  ];
}

const NOTES_KEY = "matter:update-notes:v1";
const SEEN_KEY = "matter:update-seen:v1";
const SavedNotes = Schema.Struct({
  version: Schema.String,
  main: Schema.NullOr(MatterWhatsNewEntry),
  changes: Schema.Array(Schema.Struct({ key: Schema.String, title: Schema.String })),
});

const quietly = <T>(read: () => T): T | null => {
  try {
    return read();
  } catch {
    return null;
  }
};

/** Kept before the restart: a build that is up to date no longer hears what is new in it. */
export function saveMatterUpdateNotes(version: string, notes: MatterWhatsNew): void {
  quietly(() => setLocalStorageItem(NOTES_KEY, { version, ...notes }, SavedNotes));
}

/** What this build brought, once per version. Null on a first install and after a plain restart. */
function takeMatterUpdateNews(): MatterWhatsNew | null {
  if (!isElectron || !HAS_MATTER_UPDATE) return null;
  const seen = quietly(() => getLocalStorageItem(SEEN_KEY, Schema.String));
  if (seen === APP_VERSION) return null;
  quietly(() => setLocalStorageItem(SEEN_KEY, APP_VERSION, Schema.String));
  const notes = quietly(() => getLocalStorageItem(NOTES_KEY, SavedNotes));
  if (notes === null || notes.version !== APP_VERSION) return null;
  quietly(() => removeLocalStorageItem(NOTES_KEY));
  return seen !== null && (notes.main !== null || notes.changes.length > 0) ? notes : null;
}

let news: MatterWhatsNew | null | undefined;

/** The same answer for the whole run of the page. */
export const matterUpdateNews = () => (news === undefined ? (news = takeMatterUpdateNews()) : news);
