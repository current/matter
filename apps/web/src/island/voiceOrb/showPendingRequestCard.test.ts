import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  SHOW_REQUEST_CARD_SETTLE_MS,
  SHOW_REQUEST_CARD_WAIT_MS,
  showRequestCard,
} from "./showPendingRequestCard";

type CardState = "unmounted" | "far" | "on-screen";

/** A chat whose card the test moves about, as the timeline does when scrolled far from it. */
function chat(initial: CardState, options: { atEnd?: boolean } = {}) {
  const watchers = new Set<() => void>();
  const state = { card: initial, scrolls: 0, revealed: 0 };
  const changed = () => {
    for (const watcher of Array.from(watchers)) watcher();
  };
  return {
    state,
    watchers,
    /** The chat scrolled or rendered something. */
    move: (card: CardState = state.card) => {
      state.card = card;
      changed();
    },
    findCard: () => (state.card === "unmounted" ? null : "card"),
    onScreen: () => state.card === "on-screen",
    scrollToEnd: () => {
      if (options.atEnd) return false;
      state.scrolls += 1;
      return true;
    },
    reveal: () => {
      state.revealed += 1;
    },
    watch: (onChange: () => void) => {
      watchers.add(onChange);
      return () => watchers.delete(onChange);
    },
  };
}

describe("showRequestCard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("reveals a card on screen at once, without moving the chat to its end", () => {
    const page = chat("on-screen");
    showRequestCard(page);
    expect(page.state).toMatchObject({ scrolls: 0, revealed: 1 });
    expect(page.watchers.size).toBe(0);
  });

  it("scrolls to the end for a card the timeline unmounted, and reveals it once it shows", () => {
    const page = chat("unmounted");
    showRequestCard(page);
    expect(page.state).toMatchObject({ scrolls: 1, revealed: 0 });
    // A long chat takes its time to scroll; rows that aren't the card render on the way.
    vi.advanceTimersByTime(1500);
    page.move();
    vi.advanceTimersByTime(1000);
    expect(page.state.revealed).toBe(0);
    // The card renders below the fold first, then scrolls on screen.
    page.move("far");
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_SETTLE_MS * 2);
    expect(page.state.revealed).toBe(0);
    page.move("on-screen");
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_SETTLE_MS);
    expect(page.state).toMatchObject({ scrolls: 1, revealed: 1 });
    // Revealed once, and nothing keeps watching the chat.
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_WAIT_MS);
    expect(page.state.revealed).toBe(1);
    expect(page.watchers.size).toBe(0);
  });

  it("doesn't trust where a far card seems to be: it goes by the chat's end", () => {
    // Rendered, but rows between are unmeasured, so a scroll aimed at it would stop short.
    const page = chat("far");
    showRequestCard(page);
    expect(page.state).toMatchObject({ scrolls: 1, revealed: 0 });
    page.move("on-screen");
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_SETTLE_MS);
    expect(page.state.revealed).toBe(1);
  });

  it("waits for the chat to come to rest before it centres the card", () => {
    const page = chat("far");
    showRequestCard(page);
    page.move("on-screen");
    // Still scrolling: each move puts the reveal off.
    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(SHOW_REQUEST_CARD_SETTLE_MS - 50);
      page.move();
    }
    expect(page.state.revealed).toBe(0);
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_SETTLE_MS);
    expect(page.state.revealed).toBe(1);
  });

  it("reveals the card as it stands when the chat has no further to go", () => {
    const page = chat("far", { atEnd: true });
    showRequestCard(page);
    expect(page.state.revealed).toBe(1);
    expect(page.watchers.size).toBe(0);
  });

  it("gives up when the card never renders, and still reveals one that never came on screen", () => {
    const gone = chat("unmounted");
    showRequestCard(gone);
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_WAIT_MS);
    expect(gone.watchers.size).toBe(0);
    gone.move("on-screen");
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_SETTLE_MS);
    expect(gone.state.revealed).toBe(0);

    const stuck = chat("far");
    showRequestCard(stuck);
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_WAIT_MS);
    expect(stuck.state.revealed).toBe(1);
    expect(stuck.watchers.size).toBe(0);
  });

  it("lets a new Show replace one still waiting", () => {
    const page = chat("unmounted");
    const cancel = showRequestCard(page);
    cancel();
    expect(page.watchers.size).toBe(0);
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_WAIT_MS);
    showRequestCard(page);
    page.move("on-screen");
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_SETTLE_MS);
    expect(page.state.revealed).toBe(1);
  });
});
