import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  SHOW_REQUEST_CARD_REST_MS,
  SHOW_REQUEST_CARD_SETTLE_MS,
  SHOW_REQUEST_CARD_WAIT_MS,
  showRequestCard,
  showTarget,
} from "./showPendingRequestCard";

type CardState = "unmounted" | "far" | "on-screen";

/** A chat whose card the test moves about, as the timeline does when scrolled far from it. */
function chat(initial: CardState, options: { atEnd?: boolean; noButton?: boolean } = {}) {
  const watchers = new Set<() => void>();
  const state = { card: initial, scrolls: 0, jumps: 0, revealed: 0, missing: 0 };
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
      if (!options.atEnd && !options.noButton) state.scrolls += 1;
    },
    jumpToEnd: () => {
      if (options.atEnd) return false;
      state.jumps += 1;
      return true;
    },
    reveal: () => {
      state.revealed += 1;
    },
    missing: () => {
      state.missing += 1;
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
    for (let i = 0; i < 12; i += 1) {
      vi.advanceTimersByTime(200);
      page.move();
    }
    expect(page.state).toMatchObject({ jumps: 0, revealed: 0 });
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
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_REST_MS);
    expect(page.state.revealed).toBe(1);
    expect(page.watchers.size).toBe(0);
  });

  it("goes to the end itself when the chat offers no way there, as during Find", () => {
    const page = chat("unmounted", { noButton: true });
    showRequestCard(page);
    expect(page.state).toMatchObject({ scrolls: 0, jumps: 0 });
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_REST_MS);
    expect(page.state.jumps).toBe(1);
    // The rows at the end render, the card among them.
    page.move("on-screen");
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_SETTLE_MS);
    expect(page.state.revealed).toBe(1);
    expect(page.watchers.size).toBe(0);
  });

  it("goes on to the end when the chat's own scroll stops short of the card", () => {
    const page = chat("unmounted");
    showRequestCard(page);
    page.move();
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_REST_MS);
    expect(page.state).toMatchObject({ scrolls: 1, jumps: 1, revealed: 0 });
    page.move("far");
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_REST_MS);
    expect(page.state.revealed).toBe(1);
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

  it("goes to where the card can be answered when the chat never renders it", () => {
    // Another card may be up in the chat: only the one Talk names counts, and it isn't here.
    const page = chat("unmounted", { atEnd: true });
    showRequestCard(page);
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_WAIT_MS - 1);
    expect(page.state).toMatchObject({ revealed: 0, missing: 0 });
    vi.advanceTimersByTime(1);
    expect(page.state).toMatchObject({ revealed: 0, missing: 1 });
    expect(page.watchers.size).toBe(0);

    // A card that renders in time is revealed, and nothing else opens.
    const shown = chat("unmounted");
    showRequestCard(shown);
    shown.move("on-screen");
    vi.advanceTimersByTime(SHOW_REQUEST_CARD_WAIT_MS);
    expect(shown.state).toMatchObject({ revealed: 1, missing: 0 });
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

describe("showTarget", () => {
  const child = { environmentId: "env-1", threadId: "child-thread" };
  it("stays on the request Show was clicked for when another takes its place", () => {
    let now: ReturnType<Parameters<typeof showTarget>[0]> = {
      kind: "approval",
      id: "req-1",
      asker: child,
    };
    const target = showTarget(() => now)!;
    expect(target.id()).toBe("req-1");
    expect(target.asker()).toEqual(child);
    // A newer approval is on top while Show scrolls: its card is not the one asked for.
    now = { kind: "approval", id: "req-2", asker: null };
    expect(target.id()).toBe("req-1");
    expect(target.asker()).toBeNull();
    // Answered meanwhile: there is nowhere left to lead.
    now = null;
    expect(target.asker()).toBeNull();
  });

  it("takes an id that loads after the click, once, and nothing when nothing waited", () => {
    let now: ReturnType<Parameters<typeof showTarget>[0]> = {
      kind: "question",
      id: null,
      asker: null,
    };
    const target = showTarget(() => now)!;
    expect(target.id()).toBeNull();
    now = { kind: "question", id: "ask-1", asker: child };
    expect(target.id()).toBe("ask-1");
    expect(target.asker()).toEqual(child);
    now = { kind: "question", id: "ask-2", asker: null };
    expect(target.id()).toBe("ask-1");
    expect(showTarget(() => null)).toBeNull();
  });
});
