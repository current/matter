import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { type PanelAnimationDurationMs } from "@t3tools/contracts/settings";

import { useMediaQuery } from "./hooks/useMediaQuery";
import { useClientSettings } from "./hooks/useSettings";
import { useMatterPanelAnimationsSetting } from "./matterPanelAnimations";

/**
 * Panel animations held off for one navigation. A new one is a new context value, which renders
 * its readers with the navigation; the release is an event, which only its subscribers hear.
 */
interface PanelAnimationHold {
  readonly navigationKey: string;
  readonly isHeld: () => boolean;
  readonly release: () => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function createPanelAnimationHold(navigationKey: string, initiallyHeld: boolean) {
  let held = initiallyHeld;
  const listeners = new Set<() => void>();
  const hold: PanelAnimationHold = {
    navigationKey,
    isHeld: () => held,
    release: () => {
      if (!held) return;
      held = false;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return hold;
}

const NOT_HELD = createPanelAnimationHold("", false);
const subscribeNothing = () => () => {};

const PanelAnimationSuppressionContext = createContext(NOT_HELD);

export const PanelAnimationSuppressionProvider = PanelAnimationSuppressionContext.Provider;

/**
 * Holds panel animations off while `navigationKey`'s route paints. Never while they are off
 * anyway: a new hold renders every reader again.
 */
export function usePanelNavigationSuppression(
  navigationKey: string,
  animated: boolean,
): { suppressed: boolean; hold: PanelAnimationHold } {
  const [paintedNavigationKey, setPaintedNavigationKey] = useState<string | null>(null);
  const [current, setHold] = useState(() => createPanelAnimationHold(navigationKey, true));
  let hold = current;
  if (hold.navigationKey !== navigationKey) {
    hold = createPanelAnimationHold(navigationKey, paintedNavigationKey !== navigationKey);
    setHold(hold);
  }
  const suppressed = animated && paintedNavigationKey !== navigationKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Wait two browser frames so the new route paints before panel animations are re-enabled; cancel the frames on change or unmount.
  useEffect(() => {
    if (!suppressed) return;
    let releaseFrame = 0;
    const paintFrame = window.requestAnimationFrame(() => {
      releaseFrame = window.requestAnimationFrame(() => {
        hold.release();
        setPaintedNavigationKey(navigationKey);
      });
    });
    return () => {
      window.cancelAnimationFrame(paintFrame);
      window.cancelAnimationFrame(releaseFrame);
    };
  }, [hold, navigationKey, suppressed]);

  return { suppressed, hold: animated ? hold : NOT_HELD };
}

// Matter: panels slide like its sidebar (matter/shell.css) even when the setting is 0; a
// nonzero setting still picks the speed. Tests keep upstream's off-by-default behavior.
const MATTER_PANEL_ANIMATION_DURATION_MS = import.meta.env.MODE === "test" ? 0 : 260;

function usePanelMotionSetting() {
  const settingMs = useClientSettings((settings) => settings.panelAnimationDurationMs);
  const [enabled] = useMatterPanelAnimationsSetting();
  const durationMs = !enabled ? 0 : settingMs > 0 ? settingMs : MATTER_PANEL_ANIMATION_DURATION_MS;
  const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  return { allowed: durationMs > 0 && !prefersReducedMotion, durationMs };
}

export function usePanelAnimationSettings(): {
  active: boolean;
  durationMs: PanelAnimationDurationMs;
} {
  const { allowed, durationMs } = usePanelMotionSetting();
  const hold = useContext(PanelAnimationSuppressionContext);
  const held = useSyncExternalStore(hold.subscribe, hold.isHeld);
  return { active: allowed && !held, durationMs };
}

export interface PanelMotion {
  /** True as of this render. The release of a navigation's hold doesn't render again. */
  readonly active: boolean;
  /** True as of the call, for handlers and effects. */
  readonly isActive: () => boolean;
  /** Animations are on, whether or not a navigation holds them off. */
  readonly allowed: boolean;
  readonly durationMs: PanelAnimationDurationMs;
  /** Runs once the navigation's route has painted. */
  readonly onRelease: (listener: () => void) => () => void;
}

/**
 * `usePanelAnimationSettings` for the chat, which is too large to render again two frames after
 * every navigation: it needs the answer only when it renders a panel opening or closing.
 */
export function usePanelMotion(): PanelMotion {
  const { allowed, durationMs } = usePanelMotionSetting();
  const hold = useContext(PanelAnimationSuppressionContext);
  const held = useSyncExternalStore(subscribeNothing, hold.isHeld);
  return {
    active: allowed && !held,
    isActive: () => allowed && !hold.isHeld(),
    allowed,
    durationMs,
    onRelease: hold.subscribe,
  };
}

export function usePanelPresence<T>(
  open: boolean,
  value: T | null,
  animated: boolean,
  scopeKey: string | null,
  durationMs: PanelAnimationDurationMs,
): { present: boolean; value: T | null } {
  const [present, setPresent] = useState(open);
  const [retained, setRetained] = useState<{ scopeKey: string | null; value: T | null } | null>(
    open ? { scopeKey, value } : null,
  );
  if (open && (retained?.scopeKey !== scopeKey || retained.value !== value)) {
    setRetained({ scopeKey, value });
  }

  if (open && !present) setPresent(true);
  if (!open && !animated && present) setPresent(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the closing panel mounted for its CSS exit transition, then unmount it; the timer is cleared on reopen or unmount.
  useEffect(() => {
    if (open || !animated) return;
    const timeout = window.setTimeout(() => setPresent(false), durationMs);
    return () => window.clearTimeout(timeout);
  }, [animated, durationMs, open]);

  const retainedValue = retained?.scopeKey === scopeKey ? retained.value : null;
  const visible = open || (animated && present && retained?.scopeKey === scopeKey);
  return { present: visible, value: open ? value : visible ? retainedValue : null };
}

// Matter: a panel that opens as it mounts spends its open transition on the mount's own work
// and paints already open. Report it open only after it has painted closed once.
export function usePanelOpenAfterPaint(open: boolean): boolean {
  const { active } = usePanelMotion();
  const [shown, setShown] = useState(open && !active);
  if (!open && shown) setShown(false);
  if (open && !active && !shown) setShown(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Wait two browser frames so the closed panel paints before its open transition starts; cancel the frames on change or unmount.
  useEffect(() => {
    if (!open || shown) return;
    let secondFrame = 0;
    const firstFrame = window.requestAnimationFrame(() => {
      secondFrame = window.requestAnimationFrame(() => setShown(true));
    });
    return () => {
      window.cancelAnimationFrame(firstFrame);
      window.cancelAnimationFrame(secondFrame);
    };
  }, [open, shown]);

  return open && shown;
}
