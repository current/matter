import { part, plural, type useGT } from "gt-react";

/** What a "+12 -3" says to a screen reader. */
export const diffStatText = (
  gt: ReturnType<typeof useGT>,
  additions: number,
  deletions: number,
): string =>
  gt`${plural(
    { additions },
    { one: part`${{ additions }} addition`, other: part`${{ additions }} additions` },
  )}, ${plural(
    { deletions },
    { one: part`${{ deletions }} deletion`, other: part`${{ deletions }} deletions` },
  )}`;
