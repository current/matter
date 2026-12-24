import { describe, expect, it, vi } from "vite-plus/test";

import type { NativeLayoutMetrics, ReservedRegion } from "../../../../lib/reserved-regions";
import { displayCornerRadius } from "../home/homeLayout";
import {
  duoSpread,
  isDuoCoverScreen,
  isSplitShell,
  matterShellLayout,
  tabletopBarOpacity,
  tabletopDeck,
  tabletopPadOverKeyboard,
  type ShellLayoutInput,
  verticalBarItemRoom,
} from "./shellLayout";

vi.mock("react-native-reanimated", () => ({
  Easing: { out: (easing: (t: number) => number) => easing, cubic: (t: number) => t },
  ReduceMotion: { Never: "never" },
}));

const { drawerWidthFor } = await import("../drawer/drawerMotion");

type Insets = ShellLayoutInput["insets"];

const NO_INSETS: Insets = { top: 0, right: 0, bottom: 34, left: 0 };

/** A Duo pose as measured: the window, and the shell's own frame beside the rail. */
function duo(
  window: { readonly width: number; readonly height: number },
  frame: { readonly x: number; readonly width: number },
  rail: NativeLayoutMetrics["verticalBarEdge"],
  options: { readonly insets?: Insets; readonly regions?: ReadonlyArray<ReservedRegion> } = {},
): ShellLayoutInput {
  const railInsets = {
    top: 0,
    bottom: 34,
    left: rail === "left" ? 84 : 0,
    right: rail === "right" ? 84 : 0,
  };
  return {
    window: { ...window, fontScale: 1 },
    frame: { x: frame.x, y: 0, width: frame.width, height: window.height },
    insets: options.insets ?? NO_INSETS,
    isPad: false,
    metrics: {
      width: window.width,
      height: window.height,
      hasHinge: true,
      horizontalSizeClass: Math.min(window.width, window.height) >= 600 ? "regular" : "compact",
      verticalBarEdge: rail,
      safeArea: rail === "none" ? (options.insets ?? NO_INSETS) : railInsets,
      reservedRegions: options.regions ?? [],
    },
    drawerWidth: drawerWidthFor,
    cornerRadius: displayCornerRadius,
  };
}

// Measured on the iOS 27.2 iPhone Duo simulator. The shell's column keeps it beside the rail.
const closedPortrait = duo({ width: 466, height: 678 }, { x: 0, width: 382 }, "right");
const closedLandscapeLeft = duo({ width: 678, height: 466 }, { x: 84, width: 594 }, "left");
const closedLandscapeRight = duo({ width: 678, height: 466 }, { x: 0, width: 594 }, "right");
const book = duo({ width: 951, height: 669 }, { x: 0, width: 867 }, "right");
const halfOpenBook = duo({ width: 951, height: 669 }, { x: 0, width: 867 }, "right", {
  regions: [{ kind: "division", x: 455.5, y: 0, width: 40, height: 669 }],
});
const upright = { insets: { top: 82, right: 0, bottom: 34, left: 0 } };
const portrait = duo({ width: 669, height: 951 }, { x: 0, width: 669 }, "none", upright);
const tabletop = duo({ width: 669, height: 951 }, { x: 0, width: 669 }, "none", {
  ...upright,
  regions: [{ kind: "division", x: 0, y: 455.5, width: 669, height: 40 }],
});
const splitViewLeft = duo({ width: 475, height: 669 }, { x: 84, width: 391 }, "left");

describe("matterShellLayout on the iPhone Duo", () => {
  it("keeps the drawer on the outer display, beside the rail", () => {
    const layout = matterShellLayout(closedPortrait);
    expect(layout.split).toBe(false);
    expect(layout.rail).toBe("right");
    // Four fifths of the shell, as an iPhone's drawer takes of its screen.
    expect(layout.drawerTravel).toBe(drawerWidthFor(382));
    expect(layout.barTop).toBe(24);
    expect(layout.pageRadius).toBeLessThan(7);
  });

  it("gives the same drawer whichever side the rail is on", () => {
    const left = matterShellLayout(closedLandscapeLeft);
    const right = matterShellLayout(closedLandscapeRight);
    expect(left.rail).toBe("left");
    expect(left.railWidth).toBe(84);
    // Held sideways it stops at 320, so the page keeps a strip worth reading.
    expect(left.drawerTravel).toBe(320);
    expect(right.drawerTravel).toBe(left.drawerTravel);
    expect(left.split || right.split).toBe(false);
  });

  it("pins the sidebar held as a book, and ends it on the fold half-open", () => {
    const flat = matterShellLayout(book);
    expect(flat.split).toBe(true);
    expect(flat.sidebarWidth).toBe(320);
    expect(flat.collapsible).toBe(true);
    expect(flat.fold).toBe(0);
    expect(flat.hinge).toEqual({ axis: "vertical", start: 475.5, end: 475.5, active: false });
    const half = matterShellLayout(halfOpenBook);
    expect(half.split).toBe(true);
    // Each half holds one column: the sidebar ends on the crease's middle, and it and the page
    // each keep their content off their own half of the crease.
    expect(half.sidebarWidth).toBe(475.5);
    expect(half.collapsible).toBe(false);
    expect(half.fold).toBe(20);
    expect(half.hinge).toEqual({ axis: "vertical", start: 455.5, end: 495.5, active: true });
  });

  it("meets the fold with the rail on the left page too", () => {
    const layout = matterShellLayout(
      duo({ width: 951, height: 669 }, { x: 84, width: 867 }, "left", {
        regions: [{ kind: "division", x: 455.5, y: 0, width: 40, height: 669 }],
      }),
    );
    expect(84 + layout.sidebarWidth).toBe(475.5);
    expect(layout.fold).toBe(20);
    expect(layout.railWidth).toBe(84);
  });

  it("keeps the upright sidebar narrower than the page at every text size, and grows the sideways one", () => {
    const upright = matterShellLayout(portrait);
    expect(upright.split).toBe(true);
    expect(upright.sidebarWidth).toBe(267);
    const uprightLarge = { ...portrait, window: { ...portrait.window, fontScale: 3 } };
    expect(matterShellLayout(uprightLarge).sidebarWidth).toBe(267);
    // The bar shares the top band with the status block.
    expect(upright.barTop).toBe(24);
    expect(upright.statusBand).toBe(true);
    expect(upright.suppressScrollToTop).toBe(true);
    expect(matterShellLayout(book).statusBand).toBe(false);
    expect(matterShellLayout(book).suppressScrollToTop).toBe(true);
    const large = matterShellLayout({ ...book, window: { ...book.window, fontScale: 1.8 } });
    expect(large.sidebarWidth).toBe(360);
  });

  it("hides the sidebar in tabletop, where the fold would cut its rows", () => {
    expect(matterShellLayout(tabletop).split).toBe(false);
    expect(matterShellLayout(tabletop).hinge).toEqual({
      axis: "horizontal",
      start: 455.5,
      end: 495.5,
      active: true,
    });
    // The lower half and the crease: what rests above them stays readable.
    expect(tabletopDeck(tabletop.metrics, tabletop.window)).toBe(495.5);
    expect(tabletopDeck(portrait.metrics, portrait.window)).toBe(0);
    expect(tabletopDeck(halfOpenBook.metrics, halfOpenBook.window)).toBe(0);
  });

  it("treats a Split View half as a phone beside its rail", () => {
    const layout = matterShellLayout(splitViewLeft);
    expect(layout.split).toBe(false);
    expect(layout.drawerTravel).toBe(drawerWidthFor(391));
  });

  it("knows the rail before the first native metrics", () => {
    const early = matterShellLayout({ ...closedPortrait, metrics: null });
    expect(early.rail).toBe("right");
    expect(early.barTop).toBe(24);
    expect(matterShellLayout({ ...closedLandscapeLeft, metrics: null }).rail).toBe("left");
    expect(matterShellLayout({ ...portrait, metrics: null }).rail).toBe(null);
  });

  it("keeps an iPad's sidebar open, without the Duo's icon rail", () => {
    const pad = matterShellLayout({
      ...book,
      window: { width: 1180, height: 820, fontScale: 1 },
      frame: { x: 0, y: 0, width: 1180, height: 820 },
      insets: { top: 24, right: 0, bottom: 20, left: 0 },
      isPad: true,
      metrics: null,
    });
    expect(pad.split).toBe(true);
    expect(pad.sidebarWidth).toBe(320);
    expect(pad.collapsible).toBe(false);
    expect(pad.suppressScrollToTop).toBe(false);
    expect(pad.barTop).toBe(24);
  });
});

describe("isSplitShell", () => {
  it("splits an iPad at regular width and only the Duo's inner display among iPhones", () => {
    expect(isSplitShell({ width: 1024, height: 768, isPad: true })).toBe(true);
    expect(isSplitShell({ width: 694, height: 1024, isPad: true })).toBe(false);
    expect(isSplitShell({ width: 440, height: 956, isPad: false })).toBe(false);
    expect(isSplitShell({ width: 678, height: 466, isPad: false })).toBe(false);
    expect(isSplitShell({ width: 669, height: 951, isPad: false })).toBe(true);
    expect(isSplitShell({ width: 475, height: 669, isPad: false })).toBe(false);
  });
});

describe("isDuoCoverScreen", () => {
  it("matches only the Duo's compact folded display and never unfolded poses, phones, or iPads", () => {
    expect(isDuoCoverScreen(closedPortrait)).toBe(true);
    expect(isDuoCoverScreen(closedLandscapeLeft)).toBe(true);
    expect(isDuoCoverScreen(closedLandscapeRight)).toBe(true);
    expect(isDuoCoverScreen(splitViewLeft)).toBe(true);
    expect(isDuoCoverScreen(book)).toBe(false);
    expect(isDuoCoverScreen(halfOpenBook)).toBe(false);
    expect(isDuoCoverScreen(portrait)).toBe(false);
    expect(isDuoCoverScreen(tabletop)).toBe(false);
    expect(
      isDuoCoverScreen({
        window: { width: 440, height: 956 },
        isPad: false,
        metrics: {
          width: 440,
          height: 956,
          hasHinge: false,
          horizontalSizeClass: "compact",
          verticalBarEdge: "none",
          safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
          reservedRegions: [],
        },
      }),
    ).toBe(false);
    expect(isDuoCoverScreen({ ...closedPortrait, isPad: true })).toBe(false);
    expect(isDuoCoverScreen({ ...closedPortrait, metrics: null })).toBe(false);
  });
});

describe("duoSpread", () => {
  const spreadOf = (input: ShellLayoutInput) => duoSpread(input.metrics, input.window, input.isPad);

  it("splits at the crease half-open, and at the same band flat, so folding moves nothing", () => {
    expect(spreadOf(halfOpenBook)).toEqual({ axis: "vertical", start: 455.5, end: 495.5 });
    expect(spreadOf(book)).toEqual({ axis: "vertical", start: 455.5, end: 495.5 });
    expect(spreadOf(tabletop)).toEqual({ axis: "horizontal", start: 455.5, end: 495.5 });
    expect(spreadOf(portrait)).toEqual({ axis: "horizontal", start: 455.5, end: 495.5 });
  });

  it("leaves the outer display, a Split View half and iPad whole", () => {
    expect(spreadOf(closedPortrait)).toBeNull();
    expect(spreadOf(closedLandscapeRight)).toBeNull();
    expect(spreadOf(splitViewLeft)).toBeNull();
    expect(duoSpread(null, { width: 1180, height: 820 }, true)).toBeNull();
  });
});

describe("tabletop keyboard", () => {
  const pad = 360;

  it("folds the pad away as the software keyboard rises into the lower half", () => {
    expect(tabletopPadOverKeyboard(pad, 0)).toBe(360);
    expect(tabletopPadOverKeyboard(pad, 200)).toBe(160);
    expect(tabletopPadOverKeyboard(pad, 446)).toBe(0);
  });

  it("keeps the deck bar for a hardware keyboard's short bar", () => {
    expect(tabletopBarOpacity(pad, 0)).toBe(1);
    expect(tabletopBarOpacity(pad, 55)).toBe(1);
    expect(tabletopPadOverKeyboard(pad, 55)).toBe(305);
  });

  it("steps the bar back as the software keyboard reaches it", () => {
    expect(tabletopBarOpacity(pad, 270)).toBe(0.5);
    expect(tabletopBarOpacity(pad, 360)).toBe(0);
    expect(tabletopBarOpacity(pad, 446)).toBe(0);
  });

  it("leaves the bar alone outside tabletop", () => {
    expect(tabletopBarOpacity(0, 300)).toBe(1);
  });
});

describe("the Duo's vertical bar under a Live Activity", () => {
  // Reported by the iOS 27.2 Duo simulator, closed and upright: the camera, then the status block.
  const closedUpright: NativeLayoutMetrics = {
    width: 466,
    height: 678,
    hasHinge: true,
    horizontalSizeClass: "compact",
    verticalBarEdge: "right",
    safeArea: { top: 0, bottom: 34, left: 0, right: 84 },
    reservedRegions: [
      { kind: "occlusion", x: 399.67, y: 29.33, width: 37, height: 37 },
      { kind: "occlusion", x: 382, y: 0, width: 84, height: 174 },
    ],
  };
  const window = { width: 466, height: 678 };
  const withStatusBlock = (height: number): NativeLayoutMetrics => ({
    ...closedUpright,
    reservedRegions: [
      { kind: "occlusion", x: 399.67, y: 29.33, width: 37, height: height - 137 },
      { kind: "occlusion", x: 382, y: 0, width: 84, height },
    ],
  });

  it("holds More and the git menu above the tab bar at rest", () => {
    expect(verticalBarItemRoom(closedUpright, window, 4)).toBe(2);
  });

  it("holds only More once music grows the Island", () => {
    // Playing music pushed the bar's items about 71pt down on an iPhone Duo.
    expect(verticalBarItemRoom(withStatusBlock(245), window, 4)).toBe(1);
  });

  it("gives up every item before letting one slide under the tab bar", () => {
    expect(verticalBarItemRoom(withStatusBlock(330), window, 4)).toBe(0);
  });

  it("has more room without a tab bar", () => {
    expect(verticalBarItemRoom(withStatusBlock(245), window, 0)).toBe(5);
  });

  it("reads the status block on a bar at the left", () => {
    const left: NativeLayoutMetrics = {
      ...withStatusBlock(245),
      verticalBarEdge: "left",
      safeArea: { top: 0, bottom: 34, left: 84, right: 0 },
      reservedRegions: [{ kind: "occlusion", x: 0, y: 0, width: 84, height: 245 }],
    };
    expect(verticalBarItemRoom(left, window, 4)).toBe(1);
  });

  it("ignores blocks outside the bar", () => {
    const stray: NativeLayoutMetrics = {
      ...closedUpright,
      reservedRegions: [{ kind: "occlusion", x: 0, y: 0, width: 200, height: 400 }],
    };
    expect(verticalBarItemRoom(stray, window, 4)).toBe(6);
  });

  it("never limits a bar that isn't vertical", () => {
    expect(verticalBarItemRoom({ ...closedUpright, verticalBarEdge: "none" }, window, 4)).toBe(
      Infinity,
    );
    expect(verticalBarItemRoom(null, window, 4)).toBe(Infinity);
  });
});
