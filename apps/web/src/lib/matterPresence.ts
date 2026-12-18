import { useLayoutEffect, useRef, useState } from "react";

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
 * Rows that animate in and out. Rows there at first render are steady; added rows enter; removed
 * rows stay after the row they followed, marked `exit`, until `exited(key)`; call `entered(key)` when
 * an entrance ends. A leaving row keeps the item it last showed.
 */
export function useMatterPresence<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  options?: { readonly instant?: boolean },
) {
  const keys = items.map(keyOf);
  const instant = options?.instant === true;
  const [state, setState] = useState<PresenceState<T>>(() => ({
    keys,
    items: new Map(items.map((item) => [keyOf(item), item])),
    entering: new Set(),
    leaving: [],
  }));
  let current = state;
  if (
    !sameKeys(state.keys, keys) ||
    (instant && (state.entering.size > 0 || state.leaving.length > 0))
  ) {
    if (instant) {
      current = {
        keys,
        items: new Map(items.map((item) => [keyOf(item), item])),
        entering: new Set(),
        leaving: [],
      };
    } else {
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
    }
    setState(current);
  }

  const onScreen = useRef<ReadonlyMap<string, T>>(state.items);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keys change after content can, so a row that just left is given the content it last showed, before the frame paints.
  useLayoutEffect(() => {
    const shown = onScreen.current;
    onScreen.current = new Map(items.map((item) => [keyOf(item), item]));
    const stale = (row: Leaving<T>) => {
      const last = shown.get(row.key);
      return last !== undefined && last !== row.item;
    };
    if (!current.leaving.some(stale)) return;
    setState((previous) => ({
      ...previous,
      leaving: previous.leaving.map((row) =>
        stale(row) ? { ...row, item: shown.get(row.key) ?? row.item } : row,
      ),
    }));
  });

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

const EASE_X1 = 0.32;
const EASE_Y1 = 0.72;

function bezierX(s: number): number {
  const u = 1 - s;
  return 3 * EASE_X1 * s * u * u + s * s * s;
}

function bezierY(s: number): number {
  const u = 1 - s;
  return 3 * EASE_Y1 * s * u * u + 3 * s * s * u + s * s * s;
}

function solveMonotonic(fn: (s: number) => number, target: number): number {
  if (target <= 0) return 0;
  if (target >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    if (fn(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

/** Evaluates cubic-bezier(0.32, 0.72, 0, 1) at normalized time `t`. */
function easeFold(t: number): number {
  return bezierY(solveMonotonic(bezierX, t));
}

/** Inverts cubic-bezier(0.32, 0.72, 0, 1): returns time `t` whose eased value is `value`. */
function invertEaseFold(value: number): number {
  return bezierX(solveMonotonic(bezierY, value));
}

export type MatterMotionDirection = "open" | "close";

interface RunningMotionSnapshot {
  readonly direction: MatterMotionDirection;
  readonly openFraction: number;
}

const pendingMotionReversals = new WeakMap<Element, RunningMotionSnapshot>();

function captureRunningMotion(
  element: Element,
  animation: CSSAnimation | undefined,
  direction: MatterMotionDirection,
  activeSpan: number,
) {
  if (animation === undefined || animation.playState !== "running") return;
  const timing = animation.effect?.getComputedTiming();
  if (timing === undefined) return;
  const duration = Number(timing.duration);
  if (!Number.isFinite(duration) || duration <= 1) return;
  let openFraction: number;
  if (typeof timing.progress === "number") {
    const u = Math.min(1, Math.max(0, timing.progress / activeSpan));
    const eased = easeFold(u);
    openFraction = direction === "open" ? eased : 1 - eased;
  } else {
    const delay = Number(timing.delay);
    const current = animation.currentTime === null ? 0 : Number(animation.currentTime);
    if (!Number.isFinite(delay) || !Number.isFinite(current) || current > delay) return;
    openFraction = direction === "open" ? 0 : 1;
  }
  pendingMotionReversals.set(element, { direction, openFraction });
}

/**
 * Ref callback helper for fold and presence animations on `cubic-bezier(0.32, 0.72, 0, 1)`.
 * Captures the running animation's progress in the ref cleanup before React mutates attributes,
 * seeks a reversed animation to the matching eased fraction so reversals never jump backwards,
 * and settles immediately when no matching CSS animation runs.
 */
export function attachPresenceMotion(
  element: Element | null,
  direction: MatterMotionDirection | null,
  animationName: string,
  onEnd?: () => void,
  options?: {
    readonly endName?: string;
    readonly activeSpan?: number;
  },
): (() => void) | undefined {
  if (element === null) return undefined;
  const pending = pendingMotionReversals.get(element);
  pendingMotionReversals.delete(element);
  if (direction === null) return undefined;

  const activeSpan = options?.activeSpan ?? 1;
  const animations = element.getAnimations();
  const animation = animations.find(
    (running): running is CSSAnimation =>
      running instanceof CSSAnimation && running.animationName === animationName,
  );
  if (pending !== undefined && pending.direction !== direction) {
    const timing = animation?.effect?.getComputedTiming();
    const duration = timing === undefined ? NaN : Number(timing.duration);
    if (animation !== undefined && Number.isFinite(duration) && duration > 1) {
      const target = direction === "open" ? pending.openFraction : 1 - pending.openFraction;
      const delay = Number(timing?.delay ?? 0);
      const t = invertEaseFold(target) * activeSpan;
      animation.currentTime = (Number.isFinite(delay) ? delay : 0) + t * duration;
    }
  }

  const endName = options?.endName ?? animationName;
  if (
    onEnd !== undefined &&
    !animations.some(
      (running) => running instanceof CSSAnimation && running.animationName === endName,
    )
  ) {
    onEnd();
  }
  return () => captureRunningMotion(element, animation, direction, activeSpan);
}
