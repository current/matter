import { describe, expect, it } from "vite-plus/test";
import {
  MATTER_LOCAL_STORAGE_DEFAULTS_PINS_KEY,
  parsePinMarker,
  type ObjectDefaultPin,
} from "@t3tools/shared/matterDefaultsPinning";
import {
  hasPrePinLocalStorageState,
  pinExistingLocalStorageDefaults,
  type LocalStorageDefaultPin,
} from "./matterDefaultsPinning";

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.get(key) ?? null;
    },
    key(index) {
      return [...map.keys()][index] ?? null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

const islandPin: LocalStorageDefaultPin = {
  id: "island-enabled-v1",
  kind: "json-object",
  storageKey: "mattr:island:settings:v1",
  path: ["enabled"],
  legacyDefault: true,
};

const clientPin: ObjectDefaultPin = {
  id: "word-wrap-v1",
  path: ["wordWrap"],
  legacyDefault: true,
};

describe("matterDefaultsPinning (localStorage)", () => {
  it("leaves a brand-new empty profile on the new defaults and records the marker", () => {
    const storage = createMemoryStorage();
    expect(hasPrePinLocalStorageState(storage)).toBe(false);

    pinExistingLocalStorageDefaults({
      storage,
      pins: [islandPin],
      clientPins: [clientPin],
      isElectron: false,
    });

    expect(storage.getItem("mattr:island:settings:v1")).toBeNull();
    expect(storage.getItem("t3code:client-settings:v1")).toBeNull();
    const marker = parsePinMarker(storage.getItem(MATTER_LOCAL_STORAGE_DEFAULTS_PINS_KEY));
    expect(marker?.evaluated).toEqual(["client:word-wrap-v1", "island-enabled-v1"]);
  });

  it("pins legacy defaults on an existing profile that never saved the pinned key", () => {
    const storage = createMemoryStorage({
      "t3code:analytics-device-id": "device-123",
    });
    expect(hasPrePinLocalStorageState(storage)).toBe(true);

    pinExistingLocalStorageDefaults({
      storage,
      pins: [islandPin],
      clientPins: [clientPin],
      isElectron: false,
    });

    expect(JSON.parse(storage.getItem("mattr:island:settings:v1") ?? "{}")).toEqual({
      enabled: true,
    });
    expect(JSON.parse(storage.getItem("t3code:client-settings:v1") ?? "{}")).toEqual({
      wordWrap: true,
    });

    // After the user switches to the new default, a later reload does not re-pin.
    storage.removeItem("mattr:island:settings:v1");
    pinExistingLocalStorageDefaults({
      storage,
      pins: [islandPin],
      clientPins: [clientPin],
      isElectron: false,
    });
    expect(storage.getItem("mattr:island:settings:v1")).toBeNull();
  });

  it("preserves explicit saved values and merges missing keys into existing JSON objects", () => {
    const storage = createMemoryStorage({
      "mattr:island:settings:v1": JSON.stringify({ enabled: false, shortcut: "option" }),
    });

    pinExistingLocalStorageDefaults({
      storage,
      pins: [islandPin],
      clientPins: [],
      isElectron: true,
    });

    expect(JSON.parse(storage.getItem("mattr:island:settings:v1") ?? "{}")).toEqual({
      enabled: false,
      shortcut: "option",
    });
  });

  it("pins newly added IDs on upgrades after the marker exists", () => {
    const storage = createMemoryStorage();
    pinExistingLocalStorageDefaults({ storage, pins: [], clientPins: [], isElectron: true });
    expect(storage.getItem(MATTER_LOCAL_STORAGE_DEFAULTS_PINS_KEY)).not.toBeNull();

    // Later version introduces islandPin: marker proves existing profile.
    pinExistingLocalStorageDefaults({
      storage,
      pins: [islandPin],
      clientPins: [],
      isElectron: true,
    });
    expect(JSON.parse(storage.getItem("mattr:island:settings:v1") ?? "{}")).toEqual({
      enabled: true,
    });
  });
});
