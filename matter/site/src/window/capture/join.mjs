// Puts what hero.mjs and needs.mjs lifted into one lifted.json, which page.mjs reads.

import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const from = NodePath.join(import.meta.dirname, "../../../../../.t3/site-window");
const sets = ["hero", "needs"].map((name) =>
  JSON.parse(NodeFS.readFileSync(NodePath.join(from, `${name}.json`), "utf8")),
);
NodeFS.writeFileSync(
  NodePath.join(import.meta.dirname, "../lifted.json"),
  `${JSON.stringify(
    {
      pieces: Object.assign({}, ...sets.map((set) => set.pieces)),
      css: sets.map((set) => set.css).join("\n"),
    },
    null,
    2,
  )}\n`,
);
