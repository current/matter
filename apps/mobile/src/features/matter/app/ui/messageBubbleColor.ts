import { useSyncExternalStore } from "react";

import { useControlTheme } from "../../../../components/ui/useControlTheme";
import { writeFileAtomically } from "../../../../lib/atomic-file";
import { readableTint } from "./metrics";

// Its own file, like the other per-device Matter choices, so no upstream preferences field.
const FILE_NAME = "matter-sent-bubble-color.json";
const STORAGE_KEY = "mattr:sent-bubble-color:v1";

export const SENT_BUBBLE_COLORS = ["default", "blue", "green"] as const;
export type SentBubbleColor = (typeof SENT_BUBBLE_COLORS)[number];
const DEFAULT_COLOR: SentBubbleColor = "default";

// UIKit's systemBlue and systemGreen, darkened only as far as white words need 4.5:1.
const SYSTEM_HEX = {
  blue: { light: "#007AFF", dark: "#0A84FF" },
  green: { light: "#34C759", dark: "#30D158" },
} as const;

type Snapshot = { readonly loaded: boolean; readonly value: SentBubbleColor };

let snapshot: Snapshot = { loaded: false, value: DEFAULT_COLOR };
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

function parseStored(text: string | null): SentBubbleColor {
  if (text === null) return DEFAULT_COLOR;
  const value: unknown = (JSON.parse(text) as Record<string, unknown> | null)?.[STORAGE_KEY];
  return SENT_BUBBLE_COLORS.find((color) => color === value) ?? DEFAULT_COLOR;
}

function load() {
  loading ??= storeFile()
    .then(async (file) => parseStored(file.exists ? await file.text() : null))
    .catch(() => DEFAULT_COLOR)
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

export function setSentBubbleColor(value: SentBubbleColor) {
  if (snapshot.loaded && snapshot.value === value) return;
  emit({ loaded: true, value });
  const text = JSON.stringify({ [STORAGE_KEY]: value });
  // One write at a time, so quick switches land in order.
  writing = writing
    .then(() => storeFile())
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}

/** This device's sent message color; `loaded` is false until the file has been read. */
export function useSentBubbleColorSetting(): Snapshot {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** The fill a color choice gives a sent bubble carrying white words; null keeps the default bubble. */
export function sentBubbleFill(color: SentBubbleColor, scheme: "light" | "dark"): string | null {
  return color === "default" ? null : readableTint(SYSTEM_HEX[color][scheme], scheme, "whiteWords");
}

/** A sent bubble's fill for white words, or null for the default grey bubble and its label ink. */
export function useSentBubbleColor(): string | null {
  const { value } = useSentBubbleColorSetting();
  return sentBubbleFill(value, useControlTheme().colorScheme);
}
