import {
  DESIGN_CANVAS_DISABLED_CODE,
  DESIGN_CANVAS_DISABLED_MESSAGE,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import { MatterDesignRpcError } from "@t3tools/contracts/matterDesign/matterDesignRpc";

export const MATTER_DESIGN_ADDON_ID = "matter-design";

/**
 * Whether the matter-design add-on is on. MatterDesignService keeps it in step with the add-on
 * config; the store, RPCs, agent tools and turn context read it synchronously on every call.
 */
let enabled = false;
const listeners = new Set<(enabled: boolean) => void>();

export const isDesignCanvasEnabled = (): boolean => enabled;

export function setDesignCanvasEnabled(next: boolean): void {
  if (next === enabled) return;
  enabled = next;
  for (const listener of listeners) listener(next);
}

/** Called only when the add-on flips between on and off. */
export function onDesignCanvasAccessChange(listener: (enabled: boolean) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const designCanvasDisabledError = () =>
  new MatterDesignRpcError({
    message: DESIGN_CANVAS_DISABLED_MESSAGE,
    code: DESIGN_CANVAS_DISABLED_CODE,
  });

/** Throws the stable refusal unless the add-on is on right now. */
export function requireDesignCanvas(): void {
  if (!enabled) throw designCanvasDisabledError();
}
