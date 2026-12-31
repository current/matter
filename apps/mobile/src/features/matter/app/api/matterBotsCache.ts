import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { writeFileAtomically } from "../../../../lib/atomic-file";

export interface CachedRoster {
  readonly machines: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly bots: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly machineLabel: string;
    /** Decoded by the reader. */
    readonly bot: unknown;
    readonly lastLine?: string;
  }>;
}

let loading: Promise<CachedRoster | null> | undefined;
let read = false;
let written: string | null = null;
let writing = Promise.resolve();

async function storeFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.cache, "matter-bots-roster.json");
}

export function parseCachedRoster(raw: string): CachedRoster | null {
  const value = JSON.parse(raw) as Partial<CachedRoster> | null;
  const listed = (entry: { readonly environmentId?: unknown } | null) =>
    typeof entry?.environmentId === "string";
  return Array.isArray(value?.machines) &&
    Array.isArray(value.bots) &&
    value.machines.every(listed) &&
    value.bots.every(listed)
    ? { machines: value.machines, bots: value.bots }
    : null;
}

/** The roster the last launch ended with; startup calls this ahead of the bots store. */
export function loadRosterCache(): Promise<CachedRoster | null> {
  return (loading ??= storeFile()
    .then(async (file) => {
      if (!file.exists) return null;
      const raw = await file.text();
      written = raw;
      return parseCachedRoster(raw);
    })
    .catch(() => null)
    .finally(() => {
      read = true;
    }));
}

export function saveRosterCache(roster: CachedRoster) {
  // The empty roster a launch starts with never replaces the one about to be read.
  if (!read) return;
  const text = JSON.stringify(roster);
  if (text === written) return;
  written = text;
  writing = writing
    .then(storeFile)
    .then((file) => writeFileAtomically(file, text))
    .catch(() => undefined);
}
