import { expect, it } from "vite-plus/test";

import { reflowShare } from "./replyReflow";

const prose = "The slowest part is still the test step, and two suites start a server. ".repeat(6);
const code = ["```ts", ...Array.from({ length: 40 }, (_, line) => `run(${line});`), "```"].join(
  "\n",
);
const reply = [prose, code, prose].join("\n\n");

it("keeps the line under the top of the page as prose rewraps around code", () => {
  // The code's first line is further down a narrow column, where the prose over it is taller.
  const wide = reflowShare(reply, 0.25, 320, 520, 1);
  expect(wide).toBeLessThan(0.25);
  expect(reflowShare(reply, wide, 520, 320, 1)).toBeCloseTo(0.25, 5);
});

it("leaves the ends and an unchanged column alone", () => {
  expect(reflowShare(reply, 0, 320, 520, 1)).toBe(0);
  expect(reflowShare(reply, 1, 320, 520, 1)).toBe(1);
  expect(reflowShare(reply, 0.4, 320, 320, 1)).toBe(0.4);
});
