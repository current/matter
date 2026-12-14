import { describe, expect, it } from "vite-plus/test";

import { bucketSelectorLists, specificity } from "./selectorBuckets";

describe("bucketSelectorLists", () => {
  it("splits a key-compound list whose arguments weigh the same", () => {
    expect(bucketSelectorLists("html[data-x] :is([data-a],[data-b]){color:red}").css).toBe(
      "html[data-x] :is([data-a]),html[data-x] :is([data-b]){color:red}",
    );
    expect(bucketSelectorLists(".t :is(th,td):last-child{a:b}").css).toBe(
      ".t :is(th):last-child,.t :is(td):last-child{a:b}",
    );
    expect(bucketSelectorLists("@media (x){.q :where(.a,.b)::after,.z{a:b}}").css).toBe(
      "@media (x){.q :where(.a)::after,.q :where(.b)::after,.z{a:b}}",
    );
  });

  it("leaves lists it cannot prove exact, and keys already filed", () => {
    for (const css of [
      // :is() takes its heaviest argument's specificity.
      ".a :is(.b,#c){a:b}",
      ".a :is(.b,li:nth-child(2 of .c)){a:b}",
      // Already filed under the class or the tag.
      ".x:is(.a,.b){a:b}",
      "li:is(.a,.b){a:b}",
      // Not the key compound.
      ":is(.a,.b) > span{a:b}",
      "@keyframes k{0%{a:b}}",
      "@supports selector(:is(.a,.b)){.c{a:b}}",
    ]) {
      expect(bucketSelectorLists(css).css).toBe(css);
    }
  });

  it("reads escaped Tailwind class names", () => {
    expect(bucketSelectorLists(".\\*\\:x :is(.a\\:b,.c\\,d){a:b}").css).toBe(
      ".\\*\\:x :is(.a\\:b),.\\*\\:x :is(.c\\,d){a:b}",
    );
  });
});

describe("specificity", () => {
  it("follows Selectors Level 4", () => {
    expect(specificity("html[data-x] :is([a],#b)")).toEqual([1, 1, 1]);
    expect(specificity(":where(.a .b) span")).toEqual([0, 0, 1]);
    expect(specificity("a::after:hover")).toEqual([0, 1, 2]);
    expect(specificity("a:before")).toEqual([0, 0, 2]);
    expect(specificity(".a:has(> .b)")).toEqual([0, 2, 0]);
    expect(specificity("li:nth-child(2 of .a)")).toBeNull();
  });
});
