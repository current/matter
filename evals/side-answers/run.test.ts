import { expect, it } from "vite-plus/test";
import { cases, passes } from "./cases.ts";

const silent = cases.find((test) => test.id === "nothing-to-say")!;
const known = cases.find((test) => test.id === "known-answer")!;

it("wants silence only where the conversation has nothing to offer", () => {
  expect(passes(silent, null)).toBe(true);
  expect(passes(silent, "The sidebar hasn't been touched yet.")).toBe(false);
  expect(passes(known, null)).toBe(false);
  expect(passes(known, "It prints on A4, a constant in `pdf.ts`.")).toBe(true);
});

it("fails an answer that promises what comes next", () => {
  expect(passes(known, "It prints on A4. The full answer follows.")).toBe(false);
  expect(passes(known, "It prints on A4. I'll check for a setting.")).toBe(false);
});
