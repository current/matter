import { useSyncExternalStore } from "react";

import { writeFileAtomically } from "../../../../lib/atomic-file";

export const MATTER_RECENT_SEARCHES_STORAGE_KEY = "mattr:mobile-recent-searches:v1";
const FILE_NAME = "matter-recent-searches.json";
export const RECENT_SEARCH_LIMIT = 6;

export function parseRecentSearches(raw: string | null): ReadonlyArray<string> {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    const list =
      parsed !== null && typeof parsed === "object"
        ? (parsed as Record<string, unknown>)[MATTER_RECENT_SEARCHES_STORAGE_KEY]
        : null;
    if (!Array.isArray(list)) return [];
    return list
      .filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "")
      .slice(0, RECENT_SEARCH_LIMIT);
  } catch {
    return [];
  }
}

/** The newest search first, a repeat moved to the front (compared without case), capped. */
export function withRecentSearch(
  list: ReadonlyArray<string>,
  query: string,
): ReadonlyArray<string> {
  const trimmed = query.trim();
  if (trimmed === "") return list;
  const folded = trimmed.toLocaleLowerCase();
  return [trimmed, ...list.filter((entry) => entry.toLocaleLowerCase() !== folded)].slice(
    0,
    RECENT_SEARCH_LIMIT,
  );
}

let snapshot: ReadonlyArray<string> = [];
let loaded = false;
let loading: Promise<void> | null = null;
let writing: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit(next: ReadonlyArray<string>) {
  snapshot = next;
  for (const listener of listeners) listener();
}

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FILE_NAME);
}

function load() {
  loading ??= storeFile()
    .then(async (file) => (file.exists ? parseRecentSearches(await file.text()) : []))
    .catch((): ReadonlyArray<string> => [])
    .then((value) => {
      // A search saved before the file was read keeps its place in front.
      if (!loaded) emit(snapshot.reduceRight(withRecentSearch, value));
      loaded = true;
    });
}

function save(next: ReadonlyArray<string>) {
  emit(next);
  // Written after the first read, so a search saved early keeps the older ones on disk.
  writing = Promise.all([writing, loading])
    .then(() => storeFile())
    .then((file) =>
      writeFileAtomically(file, JSON.stringify({ [MATTER_RECENT_SEARCHES_STORAGE_KEY]: snapshot })),
    )
    .catch(() => undefined);
}

export function addRecentSearch(query: string) {
  const next = withRecentSearch(snapshot, query);
  if (next !== snapshot) save(next);
}

/** Runs after the first read, so the read can't bring back what was just removed. */
function afterLoad(edit: (list: ReadonlyArray<string>) => ReadonlyArray<string>) {
  load();
  void loading?.then(() => save(edit(snapshot)));
}

export function removeRecentSearch(query: string) {
  afterLoad((list) => list.filter((entry) => entry !== query));
}

export function clearRecentSearches() {
  afterLoad(() => []);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  load();
  return () => listeners.delete(listener);
}

const getSnapshot = () => snapshot;

/** This device's recent searches, newest first. */
export function useRecentSearches(): ReadonlyArray<string> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
