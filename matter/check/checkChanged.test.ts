// oxlint-disable effecttsgo/node-builtin-import -- reads an installed package's source
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import { decide, readWorkspace } from "../../.github/scripts/ci-changes.cjs";
import { dependencyScope, I18N_APPS, runsOneStepAtATime } from "./checkChanged.ts";
import { lettersApart, withLetterFilter } from "./fastClassLint.ts";

const GiB = 1024 ** 3;

describe("check:changed additions", () => {
  it("runs one step at a time on a machine with 16 GB or less", () => {
    expect([8, 15.5, 16, 24].map((size) => runsOneStepAtATime(size * GiB))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  it("keys each catalog on the sources it is generated from", () => {
    const packages = readWorkspace();
    const reads = (file: string) =>
      I18N_APPS.filter((app) => dependencyScope(packages, app.reads)(file)).map((app) => app.dir);
    const every = I18N_APPS.map((app) => app.dir);
    expect(reads("apps/web/src/main.tsx")).toEqual(["apps/web"]);
    expect(reads("apps/mobile-nitro/src/App.tsx")).toEqual(["apps/mobile"]);
    expect(reads("packages/shared/src/usageLimits.ts")).toEqual(every);
    expect(reads("matter/rebrand.ts")).toEqual(every);
    expect(reads("scripts/i18n-check.ts")).toEqual(every);
  });

  it("sends a Matter stylesheet to the web app only", () => {
    const { affected } = decide(["matter/composer.css"], readWorkspace(), false);
    expect(affected).toContain("@t3tools/web");
    expect(affected).not.toContain("t3");
  });

  it("never filters out a class name within the edit budget", () => {
    // One insert, one substitution, one transposition: each is a single edit.
    expect(lettersApart("bg-card", "bg-cards")).toBe(1);
    expect(lettersApart("bg-card", "bg-cord")).toBe(1);
    expect(lettersApart("bg-card", "bg-crad")).toBe(0);
    expect(lettersApart("bg-card", "text-xs")).toBeGreaterThan(2);
  });

  it("still finds the call it speeds up in the installed @shadcn/lint", () => {
    const source = NodeFS.readFileSync(
      NodePath.join(import.meta.dirname, "../../node_modules/@shadcn/lint/dist/similar.js"),
      "utf8",
    );
    expect(withLetterFilter(source)).toContain("lettersApart(value, name) > budget");
    expect(withLetterFilter("export {}")).toBe("export {}");
  });
});
