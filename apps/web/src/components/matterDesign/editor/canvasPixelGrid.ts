// Whether the canvas draws its pixel grid at high zoom: a per-device choice in the zoom menu.

import { create } from "zustand";

const PIXEL_GRID_KEY = "mattr:design:pixel-grid:v1";
/** The pixel grid shows from this zoom (800%) up. */
export const PIXEL_GRID_MIN_ZOOM = 8;

function readPixelGrid(): boolean {
  try {
    return localStorage.getItem(PIXEL_GRID_KEY) !== "off";
  } catch {
    return true;
  }
}

export const useCanvasPixelGrid = create<{ shown: boolean; toggle: () => void }>((set, get) => ({
  shown: readPixelGrid(),
  toggle: () => {
    const shown = !get().shown;
    set({ shown });
    try {
      localStorage.setItem(PIXEL_GRID_KEY, shown ? "on" : "off");
    } catch {
      // A remembered choice is a convenience only.
    }
  },
}));
