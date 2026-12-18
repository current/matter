import { useState } from "react";

export type MatterPresencePhase = "steady" | "enter" | "exit";

export interface MatterPresenceEntry<T> {
  readonly key: string;
  readonly item: T;
  readonly phase: MatterPresencePhase;
}

interface Leaving<T> {
  readonly key: string;
  readonly item: T;
  readonly after: string | null;
}

interface PresenceState<T> {
  readonly keys: readonly string[];
  readonly items: ReadonlyMap<string, T>;
  readonly entering: ReadonlySet<string>;
  readonly leaving: readonly Leaving<T>[];
}

function sameKeys(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

/**
 * A list whose rows animate in and out instead of appearing and vanishing. Rows present when the
 * list first renders are steady; rows added later enter; rows removed stay, marked `exit`, after
 * the row they followed until `exited(key)` is called (from their exit animation's end). Call
 * `entered(key)` when an entrance ends, or a row React moves would replay it.
 */
export function useMatterPresence<T>(items: readonly T[], keyOf: (item: T) => string) {
  const keys = items.map(keyOf);
  const [state, setState] = useState<PresenceState<T>>(() => ({
    keys,
    items: new Map(items.map((item) => [keyOf(item), item])),
    entering: new Set(),
    leaving: [],
  }));

  let current = state;
  if (!sameKeys(state.keys, keys)) {
    const now = new Set(keys);
    const before = new Set(state.keys);
    const entering = new Set([...state.entering].filter((key) => now.has(key)));
    for (const key of keys) if (!before.has(key)) entering.add(key);
    const leaving = state.leaving.filter((row) => !now.has(row.key));
    state.keys.forEach((key, index) => {
      const item = state.items.get(key);
      if (now.has(key) || item === undefined) return;
      leaving.push({ key, item, after: state.keys[index - 1] ?? null });
    });
    current = {
      keys,
      items: new Map(items.map((item) => [keyOf(item), item])),
      entering,
      leaving,
    };
    setState(current);
  }

  const entries: MatterPresenceEntry<T>[] = [];
  const placed = new Set<string>();
  const placeLeavingAfter = (after: string | null) => {
    for (const row of current.leaving) {
      if (row.after !== after || placed.has(row.key)) continue;
      placed.add(row.key);
      entries.push({ key: row.key, item: row.item, phase: "exit" });
      placeLeavingAfter(row.key);
    }
  };
  placeLeavingAfter(null);
  items.forEach((item, index) => {
    const key = keys[index]!;
    entries.push({ key, item, phase: current.entering.has(key) ? "enter" : "steady" });
    placeLeavingAfter(key);
  });
  for (const row of current.leaving) {
    if (!placed.has(row.key)) entries.push({ key: row.key, item: row.item, phase: "exit" });
  }

  const entered = (key: string) =>
    setState((previous) => {
      if (!previous.entering.has(key)) return previous;
      const entering = new Set(previous.entering);
      entering.delete(key);
      return { ...previous, entering };
    });
  const exited = (key: string) =>
    setState((previous) =>
      previous.leaving.some((row) => row.key === key)
        ? { ...previous, leaving: previous.leaving.filter((row) => row.key !== key) }
        : previous,
    );

  return { entries, entered, exited };
}

/**
 * For ref callbacks: calls `done` when `element` runs no CSS animation named `name` (no stylesheet,
 * as under tests), since no animationend will come to end its entrance or exit.
 */
export function endWithoutAnimation(element: Element | null, name: string, done: () => void) {
  if (element === null) return;
  const running = element
    .getAnimations()
    .some((animation) => animation instanceof CSSAnimation && animation.animationName === name);
  if (!running) done();
}
