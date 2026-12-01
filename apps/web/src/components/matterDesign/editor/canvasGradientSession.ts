// The gradient fill being edited in the inspector, which the canvas draws handles for. The Fill
// section's open gradient editor publishes it with its own preview and commit, so a drag on the
// canvas writes through exactly the inspector's path (and its undo).

import { useLayoutEffect } from "react";
import { create } from "zustand";
import { useStableCallback } from "~/hooks/useStableCallback";
import { formatGradient, parseGradient, type Gradient } from "../inspector/inspectorValues";
import type { CanvasSelectionItem } from "../canvasStores";

export type CanvasGradientSession = {
  item: CanvasSelectionItem;
  gradient: Gradient;
  preview: (gradient: Gradient) => void;
  commit: (gradient: Gradient) => void;
};

export const useCanvasGradientSessionStore = create<{ session: CanvasGradientSession | null }>(
  () => ({ session: null }),
);

/** Marks the canvas's gradient handles, so a press on them leaves the inspector's popover open. */
export const GRADIENT_HANDLES_ATTRIBUTE = "data-canvas-gradient-handles";

/**
 * Publishes the open gradient editor's fill while it is mounted. `item` is null when the fill
 * can't take handles (several layers selected, a sized or positioned background layer).
 */
export function useCanvasGradientSession(input: {
  item: CanvasSelectionItem | null;
  gradient: Gradient;
  preview: (gradient: Gradient) => void;
  commit: (gradient: Gradient) => void;
}) {
  const preview = useStableCallback(input.preview);
  const commit = useStableCallback(input.commit);
  const frameId = input.item?.frameId ?? null;
  const layerId = input.item?.kind === "layer" ? input.item.layerId : null;
  const value = formatGradient(input.gradient);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the open editor's fill to the canvas overlay, a sibling tree
  useLayoutEffect(() => {
    const gradient = parseGradient(value);
    if (!frameId || !gradient) return;
    const item: CanvasSelectionItem =
      layerId === null ? { kind: "frame", frameId } : { kind: "layer", frameId, layerId };
    const session = { item, gradient, preview, commit };
    useCanvasGradientSessionStore.setState({ session });
    return () =>
      useCanvasGradientSessionStore.setState((state) =>
        state.session === session ? { session: null } : state,
      );
  }, [frameId, layerId, value, preview, commit]);
}
