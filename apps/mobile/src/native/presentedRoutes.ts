import type { NavigationState } from "@react-navigation/native";
import { useEffect } from "react";

import { useStableCallback } from "../lib/useStableCallback";

/**
 * What stands over the app's pages now. A page pushed while a sheet is up lands inside that sheet,
 * so a chat opened from outside the app closes all of this first.
 */
const presentedRoutes = new Map<string, string>();
const modals = new Set<() => void>();
const drafts = new Set<object>();

/** Kept by each stack: the first of its routes shown as a sheet or modal, if any. */
export function notePresentedRoute(stackKey: string, routeKey: string | undefined): void {
  if (routeKey === undefined) presentedRoutes.delete(stackKey);
  else presentedRoutes.set(stackKey, routeKey);
}

/** For a React Native `Modal` or a native viewer, which is no route. */
export function useClosesForLinks(open: boolean, close: () => void): void {
  const latest = useStableCallback(close);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers an open native modal with the link handler outside React
  useEffect(() => {
    if (!open) return;
    modals.add(latest);
    return () => {
      modals.delete(latest);
      openWaitingLink();
    };
  }, [open, latest]);
}

/** For a sheet that closes without asking: a link asks before it drops what was typed there. */
export function useDraftHoldsLinks(typed: boolean): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers an unsaved draft with the link handler outside React
  useEffect(() => {
    if (!typed) return;
    const draft = {};
    drafts.add(draft);
    return () => void drafts.delete(draft);
  }, [typed]);
}

interface PresentedPop {
  readonly stackKey: string;
  /** The route it counts back from. With that gone, a question asked twice pops nothing more. */
  readonly source: string;
  readonly count: number;
}

/** How to close every sheet in `state`: outer stacks first, never one inside a sheet that goes. */
export function presentedPops(state: NavigationState | undefined): PresentedPop[] {
  if (!state) return [];
  const first = state.routes.findIndex((route) => route.key === presentedRoutes.get(state.key));
  const pages = first < 0 ? state.routes : state.routes.slice(0, first);
  return [
    ...(first < 0
      ? []
      : [
          {
            stackKey: state.key,
            source: state.routes.at(-1)!.key,
            count: state.routes.length - first,
          },
        ]),
    ...pages.flatMap((route) => presentedPops(route.state as NavigationState | undefined)),
  ];
}

interface LinkHost {
  readonly state: () => NavigationState | undefined;
  readonly pop: (pop: PresentedPop) => void;
  /** Whether a question is already up, a sheet's own included. */
  readonly isAsking: () => boolean;
  /** Asks whether to drop what was typed in the open sheet. */
  readonly askToDiscard: (discard: () => void) => void;
}

let waiting: { readonly host: LinkHost; readonly open: () => void } | null = null;

/**
 * Closes what is presented, then runs `open`. A sheet that asks about its own draft, or is not to
 * be closed yet, keeps the link waiting until it is gone; a later link takes its place.
 */
export function openOverPages(host: LinkHost, open: () => void): void {
  waiting = { host, open };
  // One question is enough: its answer closes the sheet, or keeps this link waiting as it would.
  const presented = drafts.size > 0 || modals.size > 0 || presentedPops(host.state()).length > 0;
  if (presented && host.isAsking()) return;
  const close = () => {
    for (const closeModal of modals) closeModal();
    for (const pop of presentedPops(host.state())) host.pop(pop);
    openWaitingLink();
  };
  if (drafts.size > 0) host.askToDiscard(close);
  else close();
}

/** Opens the waiting link once nothing is presented; called whenever something may have closed. */
export function openWaitingLink(): void {
  if (waiting === null || modals.size > 0 || presentedPops(waiting.host.state()).length > 0) return;
  const { open } = waiting;
  waiting = null;
  open();
}
