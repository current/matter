import {
  createSessionPrewarmCommand,
  createSessionPrewarmGate,
} from "@t3tools/client-runtime/matter/session-prewarm";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime.ts";
import { appAtomRegistry } from "../../state/registry.ts";

const prewarmCommand = createSessionPrewarmCommand(connectionAtomRuntime);
const shouldSend = createSessionPrewarmGate();

/** Typing in a chat's composer opens its provider session ahead of the send. Fire and forget. */
export function prewarmThreadSession(environmentId: EnvironmentId, threadId: ThreadId) {
  if (!shouldSend(environmentId, threadId)) return;
  void runAtomCommand(
    appAtomRegistry,
    prewarmCommand,
    { environmentId, input: { threadId } },
    { reportFailure: false },
  );
}
