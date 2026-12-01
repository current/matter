import { describe, expect, it } from "vite-plus/test";

import {
  groupLimitError,
  GROUP_MAX_ELEMENTS,
  htmlGroupSize,
  layoutSlips,
  makeDesignReviewTracker,
  WRITES_PER_REVIEW,
} from "./designReview.ts";
import { CANVAS_MOBILE_STATUS_BAR, CANVAS_VERDICT_MISSING } from "./guide.ts";

const row = '<div style="display:flex;gap:12px"><p style="margin:0">Row</p></div>';

describe("groupLimitError", () => {
  it("allows one HTML write among any other operations", () => {
    expect(
      groupLimitError([{ type: "insert_html" }, { type: "set_text" }, { type: "duplicate" }]),
    ).toBeUndefined();
    expect(groupLimitError([{ type: "set_styles" }, { type: "move" }])).toBeUndefined();
  });

  it("refuses a second insert_html or replace_html and says how to split it", () => {
    const refusal = groupLimitError([{ type: "insert_html" }, { type: "replace_html" }]);
    expect(refusal).toContain("2 insert_html/replace_html operations");
    expect(refusal).toContain("Nothing was applied");
  });
});

describe("layoutSlips", () => {
  it("passes flex, gap and zero margins", () => {
    expect(layoutSlips([row, '<p style="margin: 0px 0 0">x</p>'])).toEqual([]);
  });

  it("names margins, grid and tables", () => {
    expect(
      layoutSlips([
        '<div style="margin:0 16px">x</div>',
        '<div style="display:grid;margin-top:8px">x</div>',
        "<table><tr><td>x</td></tr></table>",
      ]),
    ).toEqual(["margin: 0 16px", "margin: 8px", "grid", "a table"]);
  });
});

describe("htmlGroupSize", () => {
  it("counts an inline SVG as one element", () => {
    expect(
      htmlGroupSize('<div><svg viewBox="0 0 2 2"><path d="M0 0"/><rect/></svg><p>a</p></div>')
        .elements,
    ).toBe(3);
  });

  it("keeps the status bar paste within one group", () => {
    expect(htmlGroupSize(CANVAS_MOBILE_STATUS_BAR).elements).toBeLessThanOrEqual(
      GROUP_MAX_ELEMENTS,
    );
  });
});

describe("makeDesignReviewTracker", () => {
  it("refuses a fourth write without a screenshot while one can be taken", () => {
    const review = makeDesignReviewTracker();
    const write = (canReview = true) => {
      const refusal = review.writeCalled("chat", canReview);
      return refusal ?? review.writeLanded("chat", "Verdict: fine", [row]).next;
    };
    const first = write();
    expect(first).toContain("That write added 2 elements");
    expect(first).toContain(`after at most ${WRITES_PER_REVIEW - 1} more write`);
    expect(write()).toContain("after at most 1 more write");
    expect(write()).toContain("design_screenshot next");
    expect(write()).toContain("Refused, nothing applied: review due");
    // Without a window that can render, nothing is refused.
    expect(write(false)).toContain("design_screenshot next");
    // Another chat keeps its own count, and a screenshot starts it over.
    expect(review.writeCalled("other", true)).toBeUndefined();
    review.screenshotTaken("chat");
    expect(write()).toContain("after at most");
  });

  it("asks for the verdict once after a screenshot", () => {
    const review = makeDesignReviewTracker();
    review.screenshotTaken("chat");
    expect(review.writeLanded("chat", "  ", []).notice).toBe(CANVAS_VERDICT_MISSING);
    expect(review.writeLanded("chat", undefined, []).notice).toBeUndefined();
  });

  it("flags oversized groups and layout slips in the same notice", () => {
    const review = makeDesignReviewTracker();
    const wide = row.replace("Row", "Round purchases up to the next dollar into savings");
    const section = `<div style="display:flex;flex-direction:column;margin:0 16px">${wide.repeat(20)}</div>`;
    const { notice } = review.writeLanded("chat", undefined, [section]);
    expect(notice).toContain("Group size: this write added 41 elements");
    expect(notice).toContain("margin: 0 16px");
  });

  it("forgets a chat when its session ends and past its capacity", () => {
    const review = makeDesignReviewTracker(1);
    review.screenshotTaken("chat");
    review.sessionEnded("chat");
    expect(review.writeLanded("chat", undefined, []).notice).toBeUndefined();
    review.screenshotTaken("first");
    review.screenshotTaken("second");
    expect(review.writeLanded("first", undefined, []).notice).toBeUndefined();
  });
});
