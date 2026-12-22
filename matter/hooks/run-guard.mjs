// Runs a PreToolUse guard: reads the tool call on stdin and prints a deny decision, or nothing.

import * as NodeFS from "node:fs";

export function runGuard(filename, evaluate) {
  // Both sides resolved, or a checkout reached through a symlink would skip the guard silently.
  if (!process.argv[1] || NodeFS.realpathSync(process.argv[1]) !== filename) return;
  let decision;
  try {
    decision = evaluate(JSON.parse(NodeFS.readFileSync(0, "utf8")));
  } catch {
    return; // A guard that cannot read a call must not stop the session.
  }
  if (decision.allow) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: decision.reason,
      },
    }),
  );
}
