// Matter's additions to scripts/check-changed.ts.
import type { readWorkspace } from "../../.github/scripts/ci-changes.cjs";

// One typecheck and lint of the web app peaks at 10 GB, so a machine this size runs one step at a time.
export const runsOneStepAtATime = (totalBytes: number) => totalBytes <= 16 * 1024 ** 3;

// Steps load configs that write ignored files the cache keys cover: knip loads the mobile Metro
// config, and astro check syncs its types. Written before the first snapshot instead, a fresh
// checkout's passes are cached and stale copies never reach a step.
export const generators = (changed: {
  readonly code: boolean;
  readonly affected: ReadonlyArray<string>;
}) => [
  ...(changed.code || changed.affected.includes("@t3tools/mobile")
    ? [
        {
          cwd: "apps/mobile",
          args: [
            "exec",
            "node",
            "-e",
            'Promise.resolve(require("./metro.config.js")).then(() => process.exit(0))',
          ],
        },
      ]
    : []),
  ...(changed.affected.includes("@t3tools/marketing")
    ? [{ cwd: "apps/marketing", args: ["exec", "astro", "sync"] }]
    : []),
];

// The apps with GT catalogs, and the packages each catalog's `gt.config.json` reads.
export const I18N_APPS = [
  { dir: "apps/web", reads: ["@t3tools/web"] },
  { dir: "apps/mobile", reads: ["@t3tools/mobile", "@t3tools/mobile-nitro"] },
  { dir: "apps/desktop", reads: ["@t3tools/desktop"] },
];

// Every file except the ones inside an app or package these don't depend on.
export const dependencyScope = (
  packages: ReturnType<typeof readWorkspace>,
  names: ReadonlyArray<string>,
) => {
  const reached = new Set(names);
  for (const name of reached) {
    for (const dep of packages.find((pkg) => pkg.name === name)?.deps ?? []) reached.add(dep);
  }
  const outside = packages
    .filter((pkg) => /^(?:apps|packages)\//.test(pkg.dir) && !reached.has(pkg.name))
    .map((pkg) => `${pkg.dir}/`);
  return (file: string) =>
    file.endsWith("/package.json") || !outside.some((dir) => file.startsWith(dir));
};
