import { create } from "zustand";

import type { CanvasSelectionItem } from "../canvasStores";
import type { CanvasEditorApi } from "../editor/CanvasEditorContext";

/** A frame or one element layer that "Build in code" can hand to a coding agent. */
export type CanvasHandoffTarget = {
  readonly workId: string;
  readonly pageId: string;
  readonly item: CanvasSelectionItem;
};

type CanvasHandoffState = {
  /** The focused editor's single selection when it can be handed off; the palette offers it. */
  available: CanvasHandoffTarget | null;
  setAvailable: (target: CanvasHandoffTarget | null) => void;
  /** A request to open the dialog; the first editor showing its page claims it. */
  request: (CanvasHandoffTarget & { readonly nonce: number }) | null;
  open: (target: CanvasHandoffTarget) => void;
  claim: (nonce: number) => boolean;
};

export const useCanvasHandoffStore = create<CanvasHandoffState>((set, get) => ({
  available: null,
  setAvailable: (available) => set({ available }),
  request: null,
  open: (target) =>
    set((state) => ({ request: { ...target, nonce: (state.request?.nonce ?? 0) + 1 } })),
  claim: (nonce) => {
    if (get().request?.nonce !== nonce) return false;
    set({ request: null });
    return true;
  },
}));

/** The selection "Build in code" acts on: exactly one frame or element layer. */
export function canvasHandoffTarget(editor: CanvasEditorApi): CanvasHandoffTarget | null {
  if (editor.selection.length !== 1) return null;
  const item = editor.selection[0]!;
  if (
    item.kind === "layer" &&
    editor.layers(item.frameId)?.nodes.get(item.layerId)?.type !== "element"
  )
    return null;
  return { workId: editor.work.id, pageId: editor.page.id, item };
}

export const openCanvasHandoff = (target: CanvasHandoffTarget) =>
  useCanvasHandoffStore.getState().open(target);
