import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";
import {
  DEFAULT_INTERFACE_FONT,
  INTERFACE_FONT_STORAGE_KEY,
  interfaceFontFamilies,
  parseStoredInterfaceFont,
  type InterfaceFontId,
} from "@t3tools/client-runtime/matter/interface-font";

// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-ui-font.json";

type Snapshot = { readonly loaded: boolean; readonly value: InterfaceFontId };

let snapshot: Snapshot = { loaded: false, value: DEFAULT_INTERFACE_FONT };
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
      file.exists ? parseStoredInterfaceFont(await file.text()) : DEFAULT_INTERFACE_FONT,
    )
    .catch((): InterfaceFontId => DEFAULT_INTERFACE_FONT)
    .then((value) => {
      // A choice made before the file was read wins over the file.
      if (!snapshot.loaded) emit({ loaded: true, value });
    });
}

// Read at import, so text rarely draws in the system font before the stored face.
load();

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

export function setInterfaceFont(value: InterfaceFontId) {
  if (snapshot.loaded && snapshot.value === value) return;
  emit({ loaded: true, value });
  const text = JSON.stringify({ [INTERFACE_FONT_STORAGE_KEY]: value });
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

/** This device's interface font; `loaded` is false until the stored choice has been read. */
export function useInterfaceFontSetting(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** The interface font for drawing text; the system font until the stored one is read. */
export function useInterfaceFont(): InterfaceFontId {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot).value;
}

/** Regular and bold names of the interface font, for views that take one name per weight. */
export function useInterfaceFontFamilies() {
  return interfaceFontFamilies(useInterfaceFont());
}
