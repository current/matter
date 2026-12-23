import type { MatterThreadItem } from "./matterSidebar.logic";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** Items hold plain values and, one level down, plain records such as `ref`. */
function sameFields(left: object, right: object, nested: boolean): boolean {
  const before = left as Record<string, unknown>;
  const after = right as Record<string, unknown>;
  const keys = Object.keys(after);
  if (Object.keys(before).length !== keys.length) return false;
  return keys.every((key) => {
    const a = before[key];
    const b = after[key];
    if (Object.is(a, b)) return Object.hasOwn(before, key);
    return nested && isRecord(a) && isRecord(b) && sameFields(a, b, false);
  });
}

/**
 * The sidebar builds every item again whenever any thread changes. This hands back the item it gave
 * last time for each one that reads the same, and the same array when all do, so only changed rows
 * draw again.
 */
export function createMatterItemSharing<T extends MatterThreadItem>() {
  let previous: ReadonlyArray<T> = [];
  let byKey: ReadonlyMap<string, T> = new Map();
  return (items: ReadonlyArray<T>): ReadonlyArray<T> => {
    const shared = items.map((item) => {
      const held = byKey.get(item.key);
      return held !== undefined && sameFields(held, item, true) ? held : item;
    });
    if (
      shared.length === previous.length &&
      shared.every((item, index) => item === previous[index])
    ) {
      return previous;
    }
    previous = shared;
    byKey = new Map(shared.map((item) => [item.key, item]));
    return shared;
  };
}
