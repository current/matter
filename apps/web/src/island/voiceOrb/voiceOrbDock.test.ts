import { describe, expect, it } from "vite-plus/test";

import { chatRunsUnderOrb, dockTimeline, timelineContentBottom } from "./voiceOrbDock";

const box = (top: number, bottom: number, hidden = false) => ({
  getBoundingClientRect: () => ({ bottom, height: bottom - top }),
  hasAttribute: (name: string) => hidden && name === "aria-hidden",
});
/** What the footer keeps under the chat: the composer's inset, then the scroll room. */
const spacers = (from: number, inset: number) => [
  {
    ...box(from, from + inset),
    hasAttribute: (name: string) => name === "data-chat-scroll-inset",
  },
  box(from + inset, from + inset + 16, true),
];

// The composer overlay starts at 600: the orb's room is 600 to 728, the composer below it.
const ROOM_TOP = 600;

describe("chatRunsUnderOrb", () => {
  it("leaves the orb standing at the chat's end, where the inset keeps turns above it", () => {
    const timeline = { rows: [box(300, 420), box(420, 584)], footer: spacers(584, 240) };
    expect(timelineContentBottom(timeline)).toBe(584);
    expect(chatRunsUnderOrb(timeline, ROOM_TOP)).toBe(false);
  });

  it("docks the orb once a turn you scrolled to reaches its room", () => {
    // Scrolled up: rows run on below the room's top edge, down under the composer.
    const timeline = { rows: [box(100, 520), box(520, 610), box(610, 900)], footer: [] };
    expect(chatRunsUnderOrb(timeline, ROOM_TOP)).toBe(true);
  });

  it("doesn't dock for the empty reserve under a reply pinned to the top", () => {
    // The sent message sits at the top and the reply is short: the list could scroll further,
    // yet nothing but reserve is under the orb.
    const timeline = { rows: [box(60, 130), box(130, 250)], footer: spacers(250, 0) };
    expect(chatRunsUnderOrb(timeline, ROOM_TOP)).toBe(false);
  });

  it("counts what the footer shows after the last row, such as a waiting approval", () => {
    const timeline = {
      rows: [box(200, 480)],
      footer: [box(480, 650), box(650, 650), ...spacers(650, 240)],
    };
    expect(timelineContentBottom(timeline)).toBe(650);
    expect(chatRunsUnderOrb(timeline, ROOM_TOP)).toBe(true);
  });

  it("takes rows in whatever order the list keeps them", () => {
    const timeline = { rows: [box(610, 900), box(100, 520)], footer: [] };
    expect(chatRunsUnderOrb(timeline, ROOM_TOP)).toBe(true);
    expect(chatRunsUnderOrb({ rows: [], footer: [] }, ROOM_TOP)).toBe(false);
  });

  it("reads the footer's own parts through the list's wrapper around it", () => {
    type Node = ReturnType<typeof box> & { children: Node[] };
    const node = (top: number, bottom: number, hidden: boolean, children: Node[] = []): Node => ({
      ...box(top, bottom, hidden),
      children,
    });
    // The footer as the page has it: a wrapper, then what it shows, then the composer's inset.
    const inset = {
      ...node(584, 824, false),
      hasAttribute: (name: string) => name === "data-chat-scroll-inset",
    };
    const parts = [node(584, 584, false), inset, node(824, 840, true)];
    const footer = node(584, 840, false, [node(584, 840, false, parts)]);
    const rows = [box(300, 584)];
    const scroller = {
      firstElementChild: { lastElementChild: footer },
      querySelectorAll: () => rows,
    } as unknown as Element;
    // The wrapper spans the inset; taken for content it would dock the orb at the chat's end.
    expect(chatRunsUnderOrb(dockTimeline(scroller), ROOM_TOP)).toBe(false);
  });
});
