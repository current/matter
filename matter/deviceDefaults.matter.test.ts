import { expect, it } from "vite-plus/test";

import { hasMatterDeviceDefault, recordMatterDeviceDefaults } from "./deviceDefaults";

const storage = (items: Record<string, string>) => {
  const map = new Map(Object.entries(items));
  return {
    get length() {
      return map.size;
    },
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
};

it("gives new defaults to a profile's first launch only, whatever is imported after it", () => {
  const fresh = storage({});
  recordMatterDeviceDefaults(fresh);
  fresh.setItem("t3code:theme", "dark");
  recordMatterDeviceDefaults(fresh);
  expect(hasMatterDeviceDefault("islandOff", fresh)).toBe(true);

  const used = storage({ "t3code:theme": "dark" });
  recordMatterDeviceDefaults(used);
  expect(hasMatterDeviceDefault("islandOff", used)).toBe(false);

  expect(hasMatterDeviceDefault("islandOff", storage({ "mattr:new-defaults:v1": "{" }))).toBe(
    false,
  );
});
