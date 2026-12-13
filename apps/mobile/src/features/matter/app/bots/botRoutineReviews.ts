import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

const STORAGE_KEY = "mattr:crew:routine-reviews:v1";
const decode = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ [STORAGE_KEY]: Schema.Array(Schema.String) })),
);
const listeners = new Set<() => void>();
let reviews: ReadonlySet<string> = new Set();
let loading: Promise<void> | undefined;
let writing = Promise.resolve();

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, "matter-bot-routine-reviews.json");
}

function publish(next: ReadonlySet<string>) {
  reviews = next;
  for (const listener of listeners) listener();
}

function load() {
  return (loading ??= storeFile()
    .then(async (file) => {
      if (file.exists) publish(new Set(decode(await file.text())[STORAGE_KEY]));
    })
    .catch(() => undefined));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => listeners.delete(listener);
}

export function useRoutineReviews() {
  return useSyncExternalStore(subscribe, () => reviews);
}

export function setRoutineReviewed(key: string, reviewed: boolean) {
  const save = writing.then(async () => {
    await load();
    const next = new Set(reviews);
    if (reviewed) next.add(key);
    else next.delete(key);
    // Old occurrences disappear from the host's projection. Keep only recent acknowledgments.
    const keys = [...next].slice(-512);
    await writeFileAtomically(await storeFile(), JSON.stringify({ [STORAGE_KEY]: keys }));
    publish(new Set(keys));
  });
  writing = save.catch(() => undefined);
  return save;
}
