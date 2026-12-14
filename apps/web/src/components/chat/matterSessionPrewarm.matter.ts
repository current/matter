import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createSessionPrewarmCommand,
  createSessionPrewarmGate,
} from "@t3tools/client-runtime/matter/session-prewarm";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../rpc/atomRegistry";

const prewarmCommand = createSessionPrewarmCommand(connectionAtomRuntime);
const shouldSend = createSessionPrewarmGate();

function prewarm(environmentId: EnvironmentId, threadId: ThreadId) {
  if (!shouldSend(environmentId, threadId)) return;
  void runAtomCommand(
    appAtomRegistry,
    prewarmCommand,
    { environmentId, input: { threadId } },
    { reportFailure: false },
  );
}

/**
 * Composer handlers that open the thread's provider session ahead of a send, when the user clicks
 * into the composer or presses a key in it. Not on focus: the composer takes focus whenever a chat
 * opens, and browsing chats must not start a process for each. A draft has no session yet
 * (`threadId` null), and a client that cannot send does not ask.
 */
export function matterSessionPrewarmProps(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
  canSend: boolean,
) {
  if (threadId === null || !canSend) return undefined;
  const warm = () => prewarm(environmentId, threadId);
  return { onPointerDownCapture: warm, onKeyDownCapture: warm };
}
