import { BOT_PINS_STORAGE_KEY, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ [BOT_PINS_STORAGE_KEY]: Schema.Array(Schema.String) })),
);
const listeners = new Set<() => void>();
let pins: readonly string[] = [];
let loading: Promise<void> | undefined;
let writing = Promise.resolve();

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, "matter-bot-pins.json");
}

function publish(next: readonly string[]) {
  pins = next;
  for (const listener of listeners) listener();
}

function load() {
  return (loading ??= storeFile()
    .then(async (file) => {
      if (file.exists) publish(decode(await file.text())[BOT_PINS_STORAGE_KEY]);
    })
    .catch(() => undefined));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => listeners.delete(listener);
}

export function useBotPins() {
  return useSyncExternalStore(subscribe, () => pins);
}

export async function setBotPinned(key: string, pinned: boolean) {
  // Keep other pins even if a long press completes before the first read.
  await load();
  publish(withBotPin(pins, key, pinned));
  const text = JSON.stringify({ [BOT_PINS_STORAGE_KEY]: pins });
  writing = writing
    .then(storeFile)
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
  return writing;
}
