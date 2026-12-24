import type { NativeLayoutMetrics } from "../../../../lib/reserved-regions";

/** iPad's regular width, where the sidebar stays open beside the page. */
const PAD_SPLIT_WIDTH = 700;
const PAD_SIDEBAR_WIDTH = 320;
/** No iPhone window is this wide on both sides except the iPhone Duo's inner display, whole. */
const DUO_INNER_SIDE = 600;
/** The vertical bar UIKit gives the iPhone Duo's status and bar buttons when it has no top bar. */
const DUO_RAIL_WIDTH = 84;
/**
 * UIKit starts the iPhone Duo's navigation bars 24pt down in every pose (iOS 27.2): beside the rail,
 * where the top safe area is 0, and upright on the inner display, where the bar shares the top
 * band with the status block and content starts below both. Overlays on the bar start there too.
 */
const DUO_BAR_TOP = 24;
/**
 * Where the flat Duo's own 44pt discs and title capsule sit in landscape: beside the rail UIKit draws
 * no bar over the page, so they set their own corner, the same distance in on both sides.
 */
export const DUO_LANDSCAPE_DISCS = { inset: 18, top: 25 } as const;
/**
 * The outer display's corners on its hinge side (the simulator's display mask); its far corners
 * are rounder. A page that slides aside keeps the tighter ones, so it never shows a wedge of
 * drawer at rest.
 */
const DUO_PAGE_RADIUS = 6.5;
/** The Duo's pinned sidebar held sideways. */
const SIDEBAR_WIDTH = 320;
/** Upright it takes at most this much of the window, so the chat beside it is always the wider. */
const SIDEBAR_SHARE_UPRIGHT = 0.4;
/** How much wider it gets at the largest text sizes. */
const SIDEBAR_TEXT_GROWTH = 40;
/** Closed and held sideways, the drawer stops short so the page keeps a strip worth reading. */
const DUO_LANDSCAPE_DRAWER = 320;

interface Box {
  readonly width: number;
  readonly height: number;
}

/** A fold across the shell, in the shell's coordinates. Its band includes UIKit's margins. */
export interface ShellHinge {
  readonly axis: "vertical" | "horizontal";
  readonly start: number;
  readonly end: number;
  /** Partly open: UIKit reports the crease only then; flat, its place is the display's middle. */
  readonly active: boolean;
}

export interface ShellLayout {
  /**
   * The sidebar stays open beside the page: iPad at regular width, the Duo's inner display held
   * as a book or upright. Half-open upright (tabletop) the fold would cut its rows, so the drawer
   * comes back.
   */
  readonly split: boolean;
  /** The sidebar's width from the leading edge while split and expanded. */
  readonly sidebarWidth: number;
  /**
   * The Duo's sidebar may fold away. Half-open as a book it fills the left page
   * instead; iPad keeps it open.
   */
  readonly collapsible: boolean;
  /**
   * Half-open as a book the sidebar ends on the crease's middle, where the two halves meet: the
   * room its content keeps from its trailing edge, and the page's from its leading edge, each off
   * its own half of the crease.
   */
  readonly fold: number;
  /** How far the page slides to show the drawer on a phone. */
  readonly drawerTravel: number;
  /** Where the navigation bar's row starts, for views drawn over it (the menu disc). */
  readonly barTop: number;
  /** The status bar and bar buttons sit in a vertical bar on one side (the iPhone Duo). */
  readonly rail: "left" | "right" | null;
  /**
   * The bars' row also holds the status block at its trailing end: the Duo's inner display,
   * upright. A narrow page's bar then has room for its title or its buttons, not both.
   */
  readonly statusBand: boolean;
  /**
   * The top strip holds floating Duo controls (such as the sidebar toggle or floating chat title)
   * where UIKit still triggers status-bar scroll-to-top, so scroll views disable `scrollsToTop`.
   */
  readonly suppressScrollToTop: boolean;
  /** That bar's width beside the shell; 0 without one. */
  readonly railWidth: number;
  /** The sliding page's corner radius, matched to the display's. */
  readonly pageRadius: number;
  readonly hinge: ShellHinge | null;
}

export interface ShellLayoutInput {
  /** The display's window, which native metrics measure. */
  readonly window: Box & { readonly fontScale: number };
  /** The shell's own box in the window: its column keeps it beside the Duo's rail. */
  readonly frame: Box & { readonly x: number; readonly y: number };
  /** The shell's own safe area, measured against its frame. */
  readonly insets: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
  };
  readonly isPad: boolean;
  readonly metrics: NativeLayoutMetrics | null;
  /** The phone drawer's width for a given usable width (`drawerWidthFor`). */
  readonly drawerWidth: (usableWidth: number, fontScale: number) => number;
  /** The display's corner radius on an ordinary iPhone or iPad (`displayCornerRadius`). */
  readonly cornerRadius: (topInset: number, isPad: boolean) => number;
}

/** Whether the window is wide enough for the sidebar beside the page, from the window alone. */
export function isSplitShell(input: Box & { readonly isPad: boolean }): boolean {
  if (input.isPad) return input.width >= PAD_SPLIT_WIDTH;
  return Math.min(input.width, input.height) >= DUO_INNER_SIDE;
}

/**
 * Whether the window is the iPhone Duo's folded outer cover display (or a narrow vertical-bar
 * pane): compact width on a hinged device, where a half-open sidebar drawer wouldn't fit.
 */
export function isDuoCoverScreen(input: {
  readonly window: Box;
  readonly isPad: boolean;
  readonly metrics: NativeLayoutMetrics | null;
}): boolean {
  if (input.isPad || isSplitShell({ ...input.window, isPad: input.isPad })) return false;
  return (
    input.metrics?.hasHinge === true ||
    input.metrics?.verticalBarEdge === "left" ||
    input.metrics?.verticalBarEdge === "right"
  );
}

function railOf(input: ShellLayoutInput): "left" | "right" | null {
  const edge = input.metrics?.verticalBarEdge;
  if (edge === "left" || edge === "right") return edge;
  if (input.metrics || input.isPad || input.insets.top > 0) return null;
  // Before the first native metrics: only the Duo's rail takes this much from a side.
  if (input.window.width - input.frame.width >= DUO_RAIL_WIDTH - 4) {
    return input.frame.x > 0 ? "left" : "right";
  }
  return null;
}

/** The Duo's crease while it is half-open, in window points; UIKit reports none while flat. */
export function windowFold(
  metrics: NativeLayoutMetrics | null,
  window: Box,
): { readonly axis: ShellHinge["axis"]; readonly start: number; readonly end: number } | null {
  for (const region of metrics?.reservedRegions ?? []) {
    if (region.kind !== "division") continue;
    if (region.height >= window.height / 2) {
      return { axis: "vertical", start: region.x, end: region.x + region.width };
    }
    if (region.width >= window.width / 2) {
      return { axis: "horizontal", start: region.y, end: region.y + region.height };
    }
  }
  return null;
}

/** The Duo's crease as UIKit reports it half-open: 40pt across the inner display's middle. */
const DUO_CREASE = 40;

/**
 * Where a page laid out as two halves splits on the Duo's inner display: the crease half-open,
 * and the same band at the middle while flat, so nothing moves as it folds. Null elsewhere.
 */
export function duoSpread(
  metrics: NativeLayoutMetrics | null,
  window: Box,
  isPad: boolean,
): { readonly axis: ShellHinge["axis"]; readonly start: number; readonly end: number } | null {
  const fold = windowFold(metrics, window);
  if (fold) return fold;
  if (isPad || Math.min(window.width, window.height) < DUO_INNER_SIDE) return null;
  const vertical = window.width > window.height;
  const middle = (vertical ? window.width : window.height) / 2;
  return {
    axis: vertical ? "vertical" : "horizontal",
    start: middle - DUO_CREASE / 2,
    end: middle + DUO_CREASE / 2,
  };
}

/** The fold, where it splits the shell; flat, its place is the inner display's middle. */
function shellHinge(input: ShellLayoutInput, duo: boolean): ShellHinge | null {
  const { window, frame } = input;
  const fold = windowFold(input.metrics, window);
  if (fold) {
    const offset = fold.axis === "vertical" ? frame.x : frame.y;
    return { axis: fold.axis, start: fold.start - offset, end: fold.end - offset, active: true };
  }
  if (!duo) return null;
  if (window.width > window.height) {
    const middle = window.width / 2 - frame.x;
    return { axis: "vertical", start: middle, end: middle, active: false };
  }
  const middle = window.height / 2 - frame.y;
  return { axis: "horizontal", start: middle, end: middle, active: false };
}

/**
 * How much of the window's height the Duo's lower half takes in tabletop, from the bottom edge to
 * the crease's top (the crease included); 0 in any other pose. UIKit reports the crease only
 * while the display is partly open.
 */
export function tabletopDeck(metrics: NativeLayoutMetrics | null, window: Box): number {
  const fold = windowFold(metrics, window);
  return fold?.axis === "horizontal" ? Math.max(0, window.height - fold.start) : 0;
}

/** The crease's height at the top of the tabletop deck; 0 in any other pose. */
export function tabletopCrease(metrics: NativeLayoutMetrics | null, window: Box): number {
  const fold = windowFold(metrics, window);
  return fold?.axis === "horizontal" ? fold.end - fold.start : 0;
}

/**
 * The tabletop pad's height over a keyboard `keyboard` points tall. The software keyboard fills the
 * lower half, so the pad folds away as the keys rise into it; a hardware keyboard's short bar takes
 * only its own height off the pad's bottom.
 */
export function tabletopPadOverKeyboard(pad: number, keyboard: number): number {
  "worklet";
  return Math.max(0, pad - keyboard);
}

/**
 * The deck bar's opacity over a keyboard `keyboard` points tall: it steps back over the last half
 * of the pad as the software keyboard rises to it, and stays for a hardware keyboard's short bar.
 */
export function tabletopBarOpacity(pad: number, keyboard: number): number {
  "worklet";
  if (pad <= 0) return 1;
  return 1 - Math.min(1, Math.max(0, (keyboard - pad / 2) / (pad / 2)));
}

/**
 * The Duo's vertical bar stacks the status block, toggle and right items from the top, its tab bar
 * and New chat from the bottom, and never overflows: what doesn't fit slides under the tab bar.
 * Measured on the iOS 27.2 simulator, closed and upright.
 */
const BAR_TOGGLE_BLOCK = 60;
const BAR_ITEM_PITCH = 50;
const BAR_BOTTOM_GROUP = 96;
const BAR_TAB_PITCH = 50;
const BAR_MIN_GAP = 8;

/**
 * How many of the page's right items fit in the Duo's vertical bar between the status block and
 * its tab bar; Infinity without a vertical bar. A Live Activity (music, a timer, a call) grows the
 * Island, which UIKit reports as a taller status block, and pushes the items down.
 */
export function verticalBarItemRoom(
  metrics: NativeLayoutMetrics | null,
  window: Box,
  tabs: number,
): number {
  const edge = metrics?.verticalBarEdge;
  if (!metrics || (edge !== "left" && edge !== "right")) return Infinity;
  const barStart = edge === "left" ? 0 : window.width - metrics.safeArea.right;
  const barEnd = edge === "left" ? metrics.safeArea.left : window.width;
  let statusBottom = 0;
  for (const region of metrics.reservedRegions) {
    if (region.kind !== "occlusion" || region.y > window.height / 2) continue;
    if (region.x + region.width <= barStart || region.x >= barEnd) continue;
    statusBottom = Math.max(statusBottom, region.y + region.height);
  }
  const tabBarTop = window.height - BAR_BOTTOM_GROUP - tabs * BAR_TAB_PITCH;
  const room = tabBarTop - BAR_MIN_GAP - statusBottom - BAR_TOGGLE_BLOCK;
  return Math.max(0, Math.floor(room / BAR_ITEM_PITCH));
}

export function matterShellLayout(input: ShellLayoutInput): ShellLayout {
  const { window, frame, insets } = input;
  const rail = railOf(input);
  const wide = isSplitShell({ ...window, isPad: input.isPad });
  const duo = !input.isPad && (input.metrics?.hasHinge === true || rail !== null || wide);
  const hinge = shellHinge(input, duo);
  const book = hinge?.axis === "vertical" && hinge.active;
  const tabletop = hinge?.axis === "horizontal" && hinge.active;
  const split = wide && !tabletop;
  const sidebarWidth = !split
    ? 0
    : book
      ? (hinge.start + hinge.end) / 2
      : input.isPad
        ? PAD_SIDEBAR_WIDTH
        : sidebarColumn(window);
  const usable = frame.width - insets.left - insets.right;
  const drawer = input.drawerWidth(usable, window.fontScale);
  const collapsible = split && !book && duo;
  const statusBand = duo && wide && rail === null && window.height > window.width;
  return {
    split,
    sidebarWidth,
    collapsible,
    fold: split && book ? (hinge.end - hinge.start) / 2 : 0,
    drawerTravel:
      rail !== null && window.width > window.height
        ? Math.min(drawer, DUO_LANDSCAPE_DRAWER)
        : drawer,
    barTop: duo ? DUO_BAR_TOP : insets.top,
    rail,
    statusBand,
    suppressScrollToTop: statusBand || collapsible || (duo && rail !== null),
    railWidth: rail === null ? 0 : Math.max(0, window.width - frame.width),
    pageRadius: duo ? DUO_PAGE_RADIUS : input.cornerRadius(insets.top, input.isPad),
    hinge,
  };
}

/** The Duo's pinned sidebar: sideways it widens as text grows, up to 40pt at accessibility sizes. */
function sidebarColumn(window: Box & { readonly fontScale: number }): number {
  if (window.height > window.width) return Math.floor(window.width * SIDEBAR_SHARE_UPRIGHT);
  const growth = Math.min(1, Math.max(0, (window.fontScale - 1) / 0.6));
  return Math.round(SIDEBAR_WIDTH + growth * SIDEBAR_TEXT_GROWTH);
}
