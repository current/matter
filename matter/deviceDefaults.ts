/**
 * Desktop defaults that changed after Matter shipped. A profile's first launch lists the new ones
 * here; a profile without the entry was in use before them and keeps the old defaults.
 */
const STORAGE_KEY = "mattr:new-defaults:v1";

/** Never reuse an id. A profile keeps only the ids that existed on its first launch. */
const NEW_DEFAULT_IDS = ["islandOff"] as const;
type NewDefaultId = (typeof NEW_DEFAULT_IDS)[number];

type DeviceStorage = Pick<Storage, "length" | "getItem" | "setItem">;

/** Call before anything else writes to the profile's storage. */
export function recordMatterDeviceDefaults(storage: DeviceStorage): void {
  if (storage.length === 0) storage.setItem(STORAGE_KEY, JSON.stringify(NEW_DEFAULT_IDS));
}

export function hasMatterDeviceDefault(
  id: NewDefaultId,
  storage: DeviceStorage | undefined = typeof window === "undefined"
    ? undefined
    : window.localStorage,
): boolean {
  try {
    const ids: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(ids) && ids.includes(id);
  } catch {
    return false;
  }
}
