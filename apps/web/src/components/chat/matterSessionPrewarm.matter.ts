import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createSessionPrewarmCommand,
  createSessionPrewarmGate,
} from "@t3tools/client-runtime/matter/session-prewarm";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterSessionPrewarmInput } from "@t3tools/contracts/matterSessionPrewarm";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";

const prewarmCommand = createSessionPrewarmCommand(connectionAtomRuntime);
const shouldSend = createSessionPrewarmGate();

/**
 * Opens the thread's provider session ahead of a send. Call it only when the chat's draft text
 * changed: keys and clicks that merely pass through the composer (thread navigation, menus) must
 * not start a process for every chat they visit.
 */
export function prewarmThreadSession(
  environmentId: EnvironmentId,
  input: MatterSessionPrewarmInput,
) {
  if (!shouldSend(environmentId, input)) return;
  void runAtomCommand(
    appAtomRegistry,
    prewarmCommand,
    { environmentId, input },
    { reportFailure: false },
  );
}
