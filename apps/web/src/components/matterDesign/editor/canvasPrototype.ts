// Prototyping on the canvas: which inspector tab is open (link arrows show only on Prototype),
// which canvas presents a flow, and the pure geometry and motion present mode and the arrows use.

import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  designFlowStart,
  type DesignLinkDirection,
  type DesignLinkTransition,
} from "@t3tools/shared/matterDesign/designCanvasPrototype";
import { create } from "zustand";
import type { CanvasSelectionItem } from "../canvasStores";

export type CanvasInspectorTab = "design" | "prototype";
const INSPECTOR_TAB_KEY = "mattr:design:inspector-tab:v1";

function readInspectorTab(): CanvasInspectorTab {
  try {
    return localStorage.getItem(INSPECTOR_TAB_KEY) === "prototype" ? "prototype" : "design";
  } catch {
    return "design";
  }
}

/** What present mode shows: a page of a work, opening on `frameId`. */
export type CanvasPresentRequest = {
  workId: string;
  pageId: string;
  frameId: string;
  nonce: number;
};

type CanvasPrototypeState = {
  tab: CanvasInspectorTab;
  setTab: (tab: CanvasInspectorTab) => void;
  /** Inspectors shown per work, by mount count: arrows need one showing the Prototype tab. */
  inspectors: Readonly<Record<string, number>>;
  showInspector: (workId: string) => () => void;
  present: CanvasPresentRequest | null;
  startPresenting: (request: Omit<CanvasPresentRequest, "nonce">) => void;
  stopPresenting: () => void;
  /**
   * Canvases that can present each work, in mount order. The first one shows the player, so a
   * work open in two places presents once.
   */
  presentHosts: Readonly<Record<string, readonly string[]>>;
  registerPresentHost: (workId: string, hostId: string) => () => void;
};

const counted = (counts: Readonly<Record<string, number>>, key: string, delta: 1 | -1) => {
  const next = { ...counts, [key]: (counts[key] ?? 0) + delta };
  if (next[key]! <= 0) delete next[key];
  return next;
};

export const useCanvasPrototypeStore = create<CanvasPrototypeState>((set) => ({
  tab: readInspectorTab(),
  setTab: (tab) => {
    set({ tab });
    try {
      localStorage.setItem(INSPECTOR_TAB_KEY, tab);
    } catch {
      // The open tab is a convenience; it simply opens on Design next time.
    }
  },
  inspectors: {},
  showInspector: (workId) => {
    set((state) => ({ inspectors: counted(state.inspectors, workId, 1) }));
    return () => set((state) => ({ inspectors: counted(state.inspectors, workId, -1) }));
  },
  present: null,
  startPresenting: (request) =>
    set((state) => ({ present: { ...request, nonce: (state.present?.nonce ?? 0) + 1 } })),
  stopPresenting: () => set({ present: null }),
  presentHosts: {},
  registerPresentHost: (workId, hostId) => {
    set((state) => ({
      presentHosts: {
        ...state.presentHosts,
        [workId]: [...(state.presentHosts[workId] ?? []), hostId],
      },
    }));
    return () =>
      set((state) => ({
        presentHosts: {
          ...state.presentHosts,
          [workId]: (state.presentHosts[workId] ?? []).filter((id) => id !== hostId),
        },
      }));
  },
}));

/** The frame present mode opens on: the selection's frame, else the page's flow start. */
export function presentStartFrameId(
  frames: readonly DesignFrame[],
  selection: readonly CanvasSelectionItem[],
): string | null {
  const selected = selection
    .map((item) => frames.find((frame) => frame.id === item.frameId))
    .find((frame) => frame && !frame.hidden);
  return (selected ?? designFlowStart(frames))?.id ?? null;
}

/** Opens present mode on the editor's page. False when the page has no frame to show. */
export function openCanvasPresent(editor: {
  work: Pick<CanvasWork, "id">;
  page: { id: string; frames: readonly DesignFrame[] };
  selection: readonly CanvasSelectionItem[];
}): boolean {
  const frameId = presentStartFrameId(editor.page.frames, editor.selection);
  if (!frameId) return false;
  useCanvasPrototypeStore
    .getState()
    .startPresenting({ workId: editor.work.id, pageId: editor.page.id, frameId });
  return true;
}

/** A frame shown at its real size, scaled down only to fit the room left inside `padding`. */
export function presentFitScale(
  frame: { width: number; height: number },
  room: { width: number; height: number },
  padding: number,
): number {
  const width = Math.max(1, room.width - padding * 2);
  const height = Math.max(1, room.height - padding * 2);
  return Math.min(1, width / Math.max(1, frame.width), height / Math.max(1, frame.height));
}

/** Where the new frame starts: `left` comes in from the right edge, moving left. */
const FROM: Record<DesignLinkDirection, string> = {
  left: "translateX(100%)",
  right: "translateX(-100%)",
  up: "translateY(100%)",
  down: "translateY(-100%)",
};
/** Where a pushed-out frame ends: opposite the edge the new one came in from. */
const TO: Record<DesignLinkDirection, string> = {
  left: "translateX(-100%)",
  right: "translateX(100%)",
  up: "translateY(-100%)",
  down: "translateY(100%)",
};

export type PresentTransitionPlan = {
  durationMs: number;
  /** Keyframes for the frame being shown, and for the one it replaces (null stays still). */
  arriving: Keyframe[] | null;
  leaving: Keyframe[] | null;
  /** Going back, the frame being left plays the way in backwards, over the one it uncovers. */
  leavingOnTop: boolean;
};

/**
 * How a link animates in present mode: dissolve cross-fades, slide moves the new frame over the
 * old one, push moves both. Going back plays the same motion in reverse. Null is instant.
 */
export function presentTransitionPlan(
  transition: DesignLinkTransition | null,
  { back = false, reducedMotion = false }: { back?: boolean; reducedMotion?: boolean } = {},
): PresentTransitionPlan | null {
  if (!transition || reducedMotion || transition.type === "instant" || transition.durationMs <= 0)
    return null;
  const { direction, durationMs } = transition;
  const incoming: Keyframe[] =
    transition.type === "dissolve"
      ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ transform: FROM[direction] }, { transform: "none" }];
  const outgoing: Keyframe[] | null =
    transition.type === "push" ? [{ transform: "none" }, { transform: TO[direction] }] : null;
  if (!back) return { durationMs, arriving: incoming, leaving: outgoing, leavingOnTop: false };
  return {
    durationMs,
    arriving: outgoing ? outgoing.toReversed() : null,
    leaving: incoming.toReversed(),
    leavingOnTop: true,
  };
}

type Rect = { x: number; y: number; width: number; height: number };
type Point = { x: number; y: number };
export type PrototypeArrow = {
  /** The curve as an SVG path, in world pixels. */
  path: string;
  start: Point;
  end: Point;
  /** Which way the arrowhead points, in degrees (0 is right, 90 is down). */
  angle: number;
};

/** Keeps an end point this far inside the target's edge, so the head never sits on a corner. */
const EDGE_INSET = 12;
const MIN_BEND = 40;

const clampInside = (value: number, start: number, length: number) =>
  length <= EDGE_INSET * 2
    ? start + length / 2
    : Math.min(start + length - EDGE_INSET, Math.max(start + EDGE_INSET, value));

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * The connection from a linked layer to its target frame: it leaves its own frame's facing edge,
 * level with the layer (never across the frame's content), and ends on the target's facing edge
 * as near the layer as it allows. A target overlapping its own frame loops out to the right.
 */
export function prototypeArrow(source: Rect, target: Rect, sourceFrame?: Rect): PrototypeArrow {
  const center = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const from = sourceFrame && !overlaps(sourceFrame, target) ? sourceFrame : source;
  const right = from.x + from.width;
  const bottom = from.y + from.height;
  const targetRight = target.x + target.width;
  const targetBottom = target.y + target.height;
  const y = clampInside(center.y, target.y, target.height);
  const x = clampInside(center.x, target.x, target.width);
  let start: Point;
  let end: Point;
  let angle: number;
  if (target.x >= right) [start, end, angle] = [{ x: right, y: center.y }, { x: target.x, y }, 0];
  else if (targetRight <= from.x)
    [start, end, angle] = [{ x: from.x, y: center.y }, { x: targetRight, y }, 180];
  else if (target.y >= bottom)
    [start, end, angle] = [{ x: center.x, y: bottom }, { x, y: target.y }, 90];
  else if (targetBottom <= from.y)
    [start, end, angle] = [{ x: center.x, y: from.y }, { x, y: targetBottom }, -90];
  else {
    start = { x: source.x + source.width, y: center.y };
    end = { x: targetRight, y };
    const bend = Math.max(MIN_BEND, Math.abs(end.x - start.x) / 2);
    const out = Math.max(start.x, end.x) + bend;
    return {
      path: `M ${start.x} ${start.y} C ${out} ${start.y}, ${out} ${end.y}, ${end.x} ${end.y}`,
      start,
      end,
      angle: 180,
    };
  }
  const horizontal = angle === 0 || angle === 180;
  const bend = Math.max(MIN_BEND, Math.abs(horizontal ? end.x - start.x : end.y - start.y) / 2);
  const sign = angle === 0 || angle === 90 ? 1 : -1;
  const c1 = horizontal
    ? { x: start.x + bend * sign, y: start.y }
    : { x: start.x, y: start.y + bend * sign };
  const c2 = horizontal
    ? { x: end.x - bend * sign, y: end.y }
    : { x: end.x, y: end.y - bend * sign };
  return {
    path: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
    start,
    end,
    angle,
  };
}
