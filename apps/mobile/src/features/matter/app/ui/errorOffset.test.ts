import { describe, expect, it } from "vite-plus/test";

import { errorOffset } from "./errorOffset";

/** Where the error's foot lands under the list's top edge; at rest the start is under the bar. */
const footAt = (input: Parameters<typeof errorOffset>[0]) =>
  input.errorFoot + 8 - (errorOffset(input) ?? -input.barFoot);

describe("errorOffset", () => {
  it("keeps the error above the keys wherever it stands on the form", () => {
    // A phone's sheet, the closed Duo's upright and its sideways one.
    for (const page of [
      { windowHeight: 874, barFoot: 90, keysTop: 480 },
      { windowHeight: 678, barFoot: 83, keysTop: 336 },
      { windowHeight: 466, barFoot: 70, keysTop: 210 },
    ])
      for (let errorFoot = 40; errorFoot < 1200; errorFoot += 10)
        expect(footAt({ ...page, errorFoot, firstTop: errorFoot - 36 })).toBeLessThanOrEqual(
          page.keysTop,
        );
  });

  it("rests at the start when the error shows from there", () => {
    expect(
      errorOffset({ errorFoot: 200, firstTop: 150, windowHeight: 874, barFoot: 90, keysTop: 480 }),
    ).toBeNull();
  });
});
