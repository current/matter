// Motion playback in the editor: which frames play or hold a moment of their motion, and whether
// hover styles preview. Frame views apply it to their roots (see `watchCanvasFrameMotion`); the
// toolbar's motion controls drive it. Rest (no entry) is the default: nothing animates.

import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import { useEffect, useLayoutEffect } from "react";
import { create } from "zustand";
import {
  DESIGN_HOVERED_ATTRIBUTE,
  DESIGN_HOVER_PREVIEW_ATTRIBUTE,
  designFrameHasMotion,
  playDesignMotion,
  restDesignMotion,
  seekDesignMotion,
} from "../lib/designMotion";
import type { CanvasSelectionItem } from "../canvasStores";
import type { CanvasEditorApi } from "./CanvasEditorContext";

/** Longest motion the timeline shows; a looping animation is counted once. */
export const CANVAS_MOTION_MAX_MS = 60_000;

export type CanvasMotionPlayback = {
  pageId: string;
  frameIds: readonly string[];
  playing: boolean;
  /** Paused: the moment shown. Playing: the moment at `startedAt`. */
  time: number;
  /** `performance.now()` when playing started. */
  startedAt: number;
  /** The targets' motion length in ms (capped at CANVAS_MOTION_MAX_MS). */
  length: number;
  /** Something loops forever: playing never settles by itself. */
  loops: boolean;
};

type CanvasMotionState = {
  /** By work: the frames in seek or play mode. Absent: every frame rests. */
  playback: Readonly<Record<string, CanvasMotionPlayback>>;
  /** By work: hover styles and transitions preview on the canvas. */
  hoverPreview: Readonly<Record<string, boolean>>;
};

export const useCanvasMotionStore = create<CanvasMotionState>(() => ({
  playback: {},
  hoverPreview: {},
}));

/** The moment a playback shows now: a playing one runs on, a finite one stops at its end. */
export function canvasMotionTime(playback: CanvasMotionPlayback, now = performance.now()) {
  if (!playback.playing) return playback.time;
  const time = playback.time + Math.max(0, now - playback.startedAt);
  return playback.loops ? time : Math.min(time, playback.length);
}

// Finite playback settles at its end on a timer, never a frame loop, so nothing runs at rest.
const endTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function setCanvasMotionPlayback(workId: string, playback: CanvasMotionPlayback | null) {
  clearTimeout(endTimers.get(workId));
  endTimers.delete(workId);
  useCanvasMotionStore.setState((state) => {
    const { [workId]: _previous, ...rest } = state.playback;
    return { playback: playback ? { ...rest, [workId]: playback } : rest };
  });
  if (!playback?.playing || playback.loops) return;
  const remaining = playback.length - canvasMotionTime(playback);
  endTimers.set(
    workId,
    setTimeout(
      () => {
        if (useCanvasMotionStore.getState().playback[workId] !== playback) return;
        setCanvasMotionPlayback(workId, { ...playback, playing: false, time: playback.length });
      },
      Math.max(0, remaining),
    ),
  );
}

export function setCanvasHoverPreview(workId: string, on: boolean) {
  useCanvasMotionStore.setState((state) => ({
    hoverPreview: { ...state.hoverPreview, [workId]: on },
  }));
}

/**
 * The frames Play and the timeline act on: the selected frames (or the frames holding selected
 * layers) that have motion, else every frame on the page with motion.
 */
export function canvasMotionTargets(
  frames: readonly DesignFrame[],
  selection: readonly CanvasSelectionItem[],
): string[] {
  const moving = frames.filter((frame) => frame.hidden !== true && designFrameHasMotion(frame));
  const picked = new Set(selection.map((item) => item.frameId));
  const selected = moving.filter((frame) => picked.has(frame.id));
  return (selected.length ? selected : moving).map((frame) => frame.id);
}

function applyFrameMotion(workId: string, frameId: string, root: HTMLElement) {
  const state = useCanvasMotionStore.getState();
  root.toggleAttribute(DESIGN_HOVER_PREVIEW_ATTRIBUTE, state.hoverPreview[workId] === true);
  const playback = state.playback[workId];
  if (!playback?.frameIds.includes(frameId)) return restDesignMotion(root);
  if (playback.playing) playDesignMotion(root, canvasMotionTime(playback));
  else void seekDesignMotion(root, playback.time);
}

/**
 * Keeps one rendered frame root in its work's motion state; returns `reapply` (after a render
 * rewrote layer styles, which may have recreated animations) and `stop` (back to rest).
 */
export function watchCanvasFrameMotion(workId: string, frameId: string, root: HTMLElement) {
  applyFrameMotion(workId, frameId, root);
  const unsubscribe = useCanvasMotionStore.subscribe((state, previous) => {
    if (
      state.playback[workId] !== previous.playback[workId] ||
      state.hoverPreview[workId] !== previous.hoverPreview[workId]
    )
      applyFrameMotion(workId, frameId, root);
  });
  return {
    reapply: () => applyFrameMotion(workId, frameId, root),
    stop: () => {
      unsubscribe();
      restDesignMotion(root);
      root.removeAttribute(DESIGN_HOVER_PREVIEW_ATTRIBUTE);
    },
  };
}

/**
 * The canvas side of motion: playback rests when the canvas leaves its page or work, and while
 * hover preview is on, the element under the pointer and its ancestors (up to the frame root)
 * are marked hovered, as real `:hover` marks them. The editor's hover names the frame and the
 * first mark; the pointer then reaches any depth, since a button's hover lives on the button.
 */
export function useCanvasMotionHover(editor: CanvasEditorApi, hover: CanvasSelectionItem | null) {
  const workId = editor.work.id;
  const pageId = editor.page.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frames return to rest (a store outside React) when the canvas leaves the page or unmounts
  useEffect(
    () => () => {
      if (useCanvasMotionStore.getState().playback[workId]?.pageId === pageId)
        setCanvasMotionPlayback(workId, null);
    },
    [workId, pageId],
  );
  const preview = useCanvasMotionStore((state) => state.hoverPreview[workId] === true);
  // Read on every render: a render that replaced the hovered element marks the new one.
  const root =
    preview && hover ? editor.elementFor({ kind: "frame", frameId: hover.frameId }) : null;
  const target = preview && hover ? editor.elementFor(hover) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- marks the hovered chain in the frames' shadow DOM, which React does not own, following the pointer
  useLayoutEffect(() => {
    if (!root || !target) return;
    const shadow = root.getRootNode();
    let marked: Element[] = [];
    const mark = (element: Element) => {
      const next: Element[] = [];
      for (let node: Element | null = element; node; node = node.parentElement) {
        next.push(node);
        if (node === root) break;
      }
      for (const node of marked)
        if (!next.includes(node)) node.removeAttribute(DESIGN_HOVERED_ATTRIBUTE);
      for (const node of next) node.setAttribute(DESIGN_HOVERED_ATTRIBUTE, "");
      marked = next;
    };
    mark(target);
    let frame = 0;
    const follow = (event: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!(shadow instanceof ShadowRoot)) return;
        const under = shadow
          .elementsFromPoint(event.clientX, event.clientY)
          .find((element) => element !== root && root.contains(element));
        mark(under ?? target);
      });
    };
    document.addEventListener("pointermove", follow, { passive: true });
    return () => {
      document.removeEventListener("pointermove", follow);
      cancelAnimationFrame(frame);
      for (const node of marked) node.removeAttribute(DESIGN_HOVERED_ATTRIBUTE);
    };
  }, [root, target]);
}
