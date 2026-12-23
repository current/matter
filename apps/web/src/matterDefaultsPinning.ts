import {
  CLIENT_DEFAULT_PINS,
  MATTER_LOCAL_STORAGE_DEFAULTS_PINS_KEY,
  applyObjectDefaultPins,
  parsePinMarker,
  planDefaultPins,
  serializePinMarker,
  type DefaultPinEntry,
  type ObjectDefaultPin,
} from "@t3tools/shared/matterDefaultsPinning";

export type LocalStorageDefaultPin =
  | (DefaultPinEntry & {
      readonly kind: "json-object";
      readonly storageKey: string;
      readonly path: readonly [string, ...string[]];
      readonly legacyDefault: unknown;
    })
  | (DefaultPinEntry & {
      readonly kind: "raw";
      readonly storageKey: string;
      readonly legacySerializedValue: string;
    });

/** Per-device localStorage defaults pinned once on existing profiles when a default changes. */
export const LOCAL_STORAGE_DEFAULT_PINS: readonly LocalStorageDefaultPin[] = [
  {
    id: "island-enabled-v1",
    kind: "json-object",
    storageKey: "mattr:island:settings:v1",
    path: ["enabled"],
    legacyDefault: true,
  },
];

const CLIENT_SETTINGS_STORAGE_KEY = "t3code:client-settings:v1";

// Written automatically on every existing web/desktop boot (e.g. `t3code:analytics-device-id`,
// `t3.backgroundActivity.clientId`), and never present before `pinExistingLocalStorageDefaults`
// runs at the top of `main.tsx` on a brand-new profile.
const PRE_PIN_KEY_PREFIXES = ["t3code:", "t3:", "t3.", "mattr:", "matter:"] as const;

export function hasPrePinLocalStorageState(storage: Pick<Storage, "length" | "key">): boolean {
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key || key === MATTER_LOCAL_STORAGE_DEFAULTS_PINS_KEY) continue;
    if (PRE_PIN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      return true;
    }
  }
  return false;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function browserClientPins(
  storage: Pick<Storage, "getItem">,
  clientPins: readonly ObjectDefaultPin[],
  includeBrowserClientSettings: boolean,
): readonly LocalStorageDefaultPin[] {
  if (clientPins.length === 0) return [];
  if (!includeBrowserClientSettings && storage.getItem(CLIENT_SETTINGS_STORAGE_KEY) === null) {
    return [];
  }
  return clientPins.map((pin) => ({
    id: `client:${pin.id}`,
    kind: "json-object" as const,
    storageKey: CLIENT_SETTINGS_STORAGE_KEY,
    path: pin.path,
    legacyDefault: pin.legacyDefault,
  }));
}

/**
 * Pins legacy defaults into per-device `localStorage` on existing installs before stores read
 * their keys. Brand-new empty profiles only record the marker and keep the new defaults.
 */
export function pinExistingLocalStorageDefaults(options?: {
  readonly storage?: Storage | null;
  readonly pins?: readonly LocalStorageDefaultPin[];
  readonly clientPins?: readonly ObjectDefaultPin[];
  readonly isElectron?: boolean;
}): void {
  const storage =
    options?.storage !== undefined
      ? options.storage
      : typeof window !== "undefined"
        ? window.localStorage
        : null;
  if (!storage) return;

  try {
    const markerRaw = storage.getItem(MATTER_LOCAL_STORAGE_DEFAULTS_PINS_KEY);
    const marker = parsePinMarker(markerRaw);
    const isExistingPrePinInstall = marker === null ? hasPrePinLocalStorageState(storage) : true;
    const isElectron =
      options?.isElectron ??
      (typeof window !== "undefined" &&
        Boolean((window as { desktopBridge?: unknown }).desktopBridge));
    const allPins = [
      ...(options?.pins ?? LOCAL_STORAGE_DEFAULT_PINS),
      ...browserClientPins(storage, options?.clientPins ?? CLIENT_DEFAULT_PINS, !isElectron),
    ];

    const plan = planDefaultPins({ marker, isExistingPrePinInstall, pins: allPins });
    if (!plan.markerChanged) return;

    const jsonPinsByKey = new Map<string, ObjectDefaultPin[]>();
    for (const pin of plan.toApply) {
      if (pin.kind === "raw") {
        if (storage.getItem(pin.storageKey) === null) {
          storage.setItem(pin.storageKey, pin.legacySerializedValue);
        }
        continue;
      }
      const group = jsonPinsByKey.get(pin.storageKey) ?? [];
      group.push({ id: pin.id, path: pin.path, legacyDefault: pin.legacyDefault });
      jsonPinsByKey.set(pin.storageKey, group);
    }

    let skippedCorruptKey = false;
    for (const [storageKey, group] of jsonPinsByKey) {
      const existingRaw = storage.getItem(storageKey);
      let record: Record<string, unknown> = {};
      if (existingRaw !== null) {
        try {
          const parsed: unknown = JSON.parse(existingRaw);
          if (!isPlainRecord(parsed)) {
            skippedCorruptKey = true;
            continue;
          }
          record = parsed;
        } catch {
          skippedCorruptKey = true;
          continue;
        }
      }
      const applied = applyObjectDefaultPins(record, group);
      if (applied.changed) {
        storage.setItem(storageKey, JSON.stringify(applied.next));
      }
    }

    if (!skippedCorruptKey) {
      storage.setItem(
        MATTER_LOCAL_STORAGE_DEFAULTS_PINS_KEY,
        serializePinMarker(plan.nextEvaluated),
      );
    }
  } catch {
    // Storage access can be restricted in privacy modes; leave defaults untouched.
  }
}
