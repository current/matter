// Voice Mode's orb stands in a room above the composer. At the chat's end the timeline's inset
// keeps every turn above that room; scrolled anywhere else, turns pass through it. This module
// tells the two apart from what the timeline renders, so the orb can step out of the way.

interface Box {
  getBoundingClientRect(): { readonly bottom: number; readonly height: number };
}

interface FooterPart extends Box {
  hasAttribute(name: string): boolean;
}

/** The timeline's scroller, as far as the dock reads it. */
export interface DockTimeline {
  /** The rows it renders now (a virtual list keeps only those near the viewport). */
  readonly rows: Iterable<Box>;
  /** The list footer's parts: what waits after the last row, then its spacers. */
  readonly footer: Iterable<FooterPart>;
}

/** Slack for sub-pixel layout: a turn this close to the room's edge isn't under the orb. */
const DOCK_SLACK_PX = 4;

/**
 * Where the chat's content ends on screen: the lowest edge of a rendered row or of what the
 * footer shows. Spacers (the composer's inset, a pinned reply's reserve) are room, not content.
 */
export function timelineContentBottom(timeline: DockTimeline): number {
  let bottom = Number.NEGATIVE_INFINITY;
  for (const row of timeline.rows) bottom = Math.max(bottom, row.getBoundingClientRect().bottom);
  for (const part of timeline.footer) {
    if (part.hasAttribute("aria-hidden") || part.hasAttribute("data-chat-scroll-inset")) continue;
    const rect = part.getBoundingClientRect();
    if (rect.height > 0) bottom = Math.max(bottom, rect.bottom);
  }
  return bottom;
}

/** Whether chat content runs into the orb's room, whose top edge is at `roomTop`. */
export function chatRunsUnderOrb(timeline: DockTimeline, roomTop: number): boolean {
  return timelineContentBottom(timeline) > roomTop + DOCK_SLACK_PX;
}

/** The dock's view of a timeline scroller in the page. */
export function dockTimeline(scroller: Element): DockTimeline {
  // The list wraps its footer: step in to the level where its parts sit beside its spacers.
  let footer = scroller.firstElementChild?.lastElementChild ?? null;
  while (footer?.children.length === 1 && !footer.children[0]!.hasAttribute("aria-hidden")) {
    footer = footer.children[0]!;
  }
  return {
    rows: scroller.querySelectorAll("[data-timeline-row-kind]"),
    footer: footer?.children ?? [],
  };
}
