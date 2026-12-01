// "Reduce agent animations": a per-device choice that, like the system's reduced motion, stills
// the agent rain and skips the reveal flashes.

import { useSyncExternalStore } from "react";

export const CANVAS_REDUCE_AGENT_MOTION_KEY = "mattr:design:reduce-agent-motion:v1";

const listeners = new Set<() => void>();

const readStored = () => {
  try {
    return localStorage.getItem(CANVAS_REDUCE_AGENT_MOTION_KEY) === "on";
  } catch {
    return false;
  }
};
let reduced: boolean | null = null;

const systemReducedQuery = () =>
  typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

/** The device's choice alone, for the menu's checkbox. */
const canvasAgentMotionPreference = () => (reduced ??= readStored());

/** Whether agent animations should stay still: the device's choice or the system's. */
export const canvasAgentMotionReduced = () =>
  canvasAgentMotionPreference() || systemReducedQuery()?.matches === true;

export function setCanvasAgentMotionReduced(value: boolean) {
  reduced = value;
  try {
    localStorage.setItem(CANVAS_REDUCE_AGENT_MOTION_KEY, value ? "on" : "off");
  } catch {
    // Storage can be unavailable (private windows); the choice still holds for this session.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const query = systemReducedQuery();
  query?.addEventListener("change", listener);
  return () => {
    listeners.delete(listener);
    query?.removeEventListener("change", listener);
  };
};

export const useCanvasAgentMotionPreference = () =>
  useSyncExternalStore(subscribe, canvasAgentMotionPreference, () => false);

export const useCanvasAgentMotionReduced = () =>
  useSyncExternalStore(subscribe, canvasAgentMotionReduced, () => false);
