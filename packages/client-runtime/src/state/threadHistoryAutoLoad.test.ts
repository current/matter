import { describe, expect, it } from "@effect/vitest";

import {
  INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadBoundary,
  type ThreadHistoryAutoLoadState,
} from "./threadHistoryAutoLoad.ts";

const boundary: ThreadHistoryAutoLoadBoundary = {
  hasMoreHistory: true,
  loading: false,
  error: null,
  leadingItemId: "turn-10",
  gaps: [],
};

const CONTENT = 1200;

/** Feeds scroll frames 16 ms apart and reports whether any of them asked for older history. */
function requestsHistory(frames: ReadonlyArray<{ offset: number; viewport: number }>) {
  let state: ThreadHistoryAutoLoadState = INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE;
  let requested = false;
  frames.forEach((frame, index) => {
    const transition = transitionThreadHistoryAutoLoad(state, {
      type: "scroll",
      viewport: {
        scrollOffset: frame.offset,
        viewportSize: frame.viewport,
        contentSize: CONTENT,
        timestampMs: index * 16,
        suppressed: false,
      },
      boundary,
    });
    state = transition.state;
    if (transition.effect !== null) requested = true;
  });
  return requested;
}

const STEPS = 10;
const frames = (viewport: (step: number) => number, offset: (step: number) => number) =>
  Array.from({ length: STEPS + 1 }, (_, step) => ({
    viewport: viewport(step),
    offset: offset(step),
  }));

describe("thread history auto-load", () => {
  it("does not load older turns while a drawer closing grows an end-pinned list", () => {
    // The list keeps its end in place, so each frame's offset drops by exactly the growth.
    const growth = (step: number) => step * 30;
    expect(
      requestsHistory(
        frames(
          (step) => 700 + growth(step),
          (step) => CONTENT - 700 - growth(step),
        ),
      ),
    ).toBe(false);
  });

  it("still loads older turns when the reader scrolls up as far at the same speed", () => {
    expect(
      requestsHistory(
        frames(
          () => 700,
          (step) => CONTENT - 700 - step * 30,
        ),
      ),
    ).toBe(true);
  });
});
