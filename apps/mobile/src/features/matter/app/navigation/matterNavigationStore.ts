import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

/** Sidebar: Home with the push-reveal drawer and no nav. Tabs: Dockside's nav, no drawer. */
export type MatterNavigationMode = "sidebar" | "tabs";

export const MATTER_NAVIGATION_STORAGE_KEY = "mattr:mobile-navigation:v1";
// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-navigation.json";

type NavigationChoice = {
  readonly value: MatterNavigationMode;
  readonly zen: boolean;
  /** Bot Mode: the bots' own shell. Never on with Zen. */
  readonly bot: boolean;
};
type Snapshot = NavigationChoice & { readonly loaded: boolean };

const DEFAULT: NavigationChoice = { value: "sidebar", zen: false, bot: false };

export function parseStoredMatterNavigation(raw: string | null): NavigationChoice {
  if (!raw) return DEFAULT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return DEFAULT;
    const settings = parsed as Record<string, unknown>;
    return {
      value: settings[MATTER_NAVIGATION_STORAGE_KEY] === "tabs" ? "tabs" : "sidebar",
      zen: settings.zen === true,
      bot: settings.bot === true && settings.zen !== true,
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

export function loadMatterNavigation() {
  loading ??= storeFile()
    .then(async (file) => (file.exists ? parseStoredMatterNavigation(await file.text()) : DEFAULT))
    .catch(() => DEFAULT)
    .then((value) => {
      // A choice made before the file was read wins over the file.
      if (!snapshot.loaded) emit({ loaded: true, ...value });
    });
  return loading;
}

// Read at import, so the shell rarely waits on the file before its first frame.
void loadMatterNavigation();

function subscribe(listener: () => void) {
  listeners.add(listener);
  void loadMatterNavigation();
  return () => listeners.delete(listener);
}

export const getMatterNavigation = () => snapshot;

export function setMatterNavigationMode(value: MatterNavigationMode) {
  update({ value, zen: false, bot: false });
}

export function setZenMode(zen: boolean) {
  update({ value: snapshot.value, zen, bot: zen ? false : snapshot.bot });
}

export function setBotMode(bot: boolean) {
  update({ value: snapshot.value, zen: bot ? false : snapshot.zen, bot });
}

function update({ value, zen, bot }: NavigationChoice) {
  if (snapshot.loaded && snapshot.value === value && snapshot.zen === zen && snapshot.bot === bot)
    return;
  emit({ loaded: true, value, zen, bot });
  const text = JSON.stringify({ [MATTER_NAVIGATION_STORAGE_KEY]: value, zen, bot });
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

/** This device's navigation; `loaded` is false until the stored choice has been read. */
export function useMatterNavigationMode(): Snapshot {
  return useSyncExternalStore(subscribe, getMatterNavigation, getMatterNavigation);
}

/** The choice outside React; Sidebar until the stored one is read. */
export function readMatterNavigationMode(): MatterNavigationMode {
  return snapshot.zen ? "sidebar" : snapshot.value;
}

/** Bot Mode outside React: its chats push over the shell at every width. */
export function readBotMode(): boolean {
  return snapshot.bot;
}
