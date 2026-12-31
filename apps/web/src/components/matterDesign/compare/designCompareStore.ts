import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { create } from "zustand";

export type DesignCompareMode = "side" | "overlay";

/** A design frame shown against one preview tab; its image is a blob URL this store owns. */
export interface DesignComparison {
  readonly title: string;
  readonly imageUrl: string;
  /** The frame's size in CSS pixels, which the image is drawn at on the page. */
  readonly width: number;
  readonly height: number;
  readonly mode: DesignCompareMode;
  readonly opacity: number;
}

/** The selected linked frame of the newest editor, for entry points outside the canvas. */
export interface DesignCompareCandidate {
  readonly owner: symbol;
  readonly title: string;
  readonly start: () => void;
}

interface DesignCompareState {
  readonly byTab: Readonly<Record<string, DesignComparison>>;
  readonly candidate: DesignCompareCandidate | null;
}

const DEFAULT_DESIGN_COMPARE_OPACITY = 0.5;

export const designCompareKey = (threadRef: ScopedThreadRef, tabId: string) =>
  `${scopedThreadKey(threadRef)}\u0000${tabId}`;

export const useDesignCompareStore = create<DesignCompareState>(() => ({
  byTab: {},
  candidate: null,
}));

const revoke = (comparison: DesignComparison | undefined) => {
  if (comparison) URL.revokeObjectURL(comparison.imageUrl);
};

/** Shows a frame against a tab, replacing (and releasing) what that tab compared before. */
export function showDesignComparison(
  key: string,
  comparison: Omit<DesignComparison, "mode" | "opacity">,
) {
  useDesignCompareStore.setState((state) => {
    const previous = state.byTab[key];
    revoke(previous);
    return {
      byTab: {
        ...state.byTab,
        [key]: {
          ...comparison,
          mode: previous?.mode ?? "overlay",
          opacity: previous?.opacity ?? DEFAULT_DESIGN_COMPARE_OPACITY,
        },
      },
    };
  });
}

export function updateDesignComparison(
  key: string,
  patch: Partial<Pick<DesignComparison, "mode" | "opacity">>,
) {
  useDesignCompareStore.setState((state) => {
    const current = state.byTab[key];
    return current ? { byTab: { ...state.byTab, [key]: { ...current, ...patch } } } : state;
  });
}

export function closeDesignComparison(key: string) {
  useDesignCompareStore.setState((state) => {
    const current = state.byTab[key];
    if (!current) return state;
    revoke(current);
    const { [key]: _closed, ...rest } = state.byTab;
    return { byTab: rest };
  });
}

/** Publishes an editor's candidate; the returned function withdraws it if it is still its own. */
export function offerDesignCompare(candidate: DesignCompareCandidate) {
  useDesignCompareStore.setState({ candidate });
  return () =>
    useDesignCompareStore.setState((state) =>
      state.candidate?.owner === candidate.owner ? { candidate: null } : state,
    );
}
