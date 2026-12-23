import { describe, expect, it } from "vite-plus/test";

import { endAnchorMove } from "./chatEndAnchor";

const rest = { offset: 132, from: 132, owed: 0, wait: 0 };

describe("endAnchorMove", () => {
  it("leaves out a move UIKit has yet to make, until it lands", () => {
    const measured = endAnchorMove(rest, { held: true, offset: 132, grew: 86 });
    expect(measured.owed).toBe(86);
    const asked = { ...measured, offset: 154 };
    // The scroll just asked for can take a frame to show.
    expect(endAnchorMove(asked, { held: true, offset: 132, grew: 0 }).owed).toBe(86);
    expect(endAnchorMove(asked, { held: true, offset: 154, grew: 0 }).owed).toBe(86);
    expect(endAnchorMove(asked, { held: true, offset: 240, grew: 0 })).toEqual({
      offset: 240,
      from: 240,
      owed: 0,
      wait: 0,
    });
  });

  it("owes nothing once a shrink shows in the offset, or when the end is not held", () => {
    expect(endAnchorMove(rest, { held: true, offset: 102, grew: -30 }).owed).toBe(0);
    expect(endAnchorMove(rest, { held: false, offset: 132, grew: 86 }).owed).toBe(0);
  });

  it("owes nothing once UIKit has moved the offset some other way", () => {
    const measured = endAnchorMove(rest, { held: true, offset: 132, grew: -192 });
    expect(endAnchorMove(measured, { held: true, offset: 75, grew: 0 }).owed).toBe(0);
  });

  it("stops waiting for a move that never comes", () => {
    let move = endAnchorMove(rest, { held: true, offset: 132, grew: 86 });
    for (let frame = 0; frame < 6; frame += 1)
      move = endAnchorMove(move, { held: true, offset: 132, grew: 0 });
    expect(move.owed).toBe(0);
  });
});
