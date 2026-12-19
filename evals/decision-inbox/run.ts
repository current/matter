import { decisionPassage } from "../../apps/server/src/matter/decisions/decisionPolicy.ts";
import { decisionTask, decisionText } from "../../apps/server/src/matter/decisions/decisionText.ts";
import { fixtures } from "./cases.ts";

// Pipe the numbered prompts into a chosen evaluation account, then grade its JSON answers by case ID.
const raw = process.argv[2];
const results: Record<string, unknown> | null = raw ? JSON.parse(raw) : null;
let failures = 0;
for (const [id, text, eligible] of fixtures) {
  const p = decisionPassage(text);
  if (!results && p) process.stdout.write(JSON.stringify({ id, task: decisionTask(p) }) + "\n");
  const result = results && p ? decisionText(results[id], p) : p;
  if (eligible !== !!result) {
    failures++;
    process.stderr.write(id + (eligible ? " miss" : " false positive") + "\n");
  }
}
process.stderr.write(
  `${fixtures.length - failures}/${fixtures.length} ${results ? "decoded" : "prefilter"}\n`,
);
if (failures) process.exitCode = 1;
