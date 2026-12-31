import {
  createSessionPrewarmCommand,
  createSessionPrewarmGate,
} from "@t3tools/client-runtime/matter/session-prewarm";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { MatterSessionPrewarmInput } from "@t3tools/contracts/matterSessionPrewarm";

import { connectionAtomRuntime } from "../../../connection/runtime";
import { appAtomRegistry } from "../../../state/atom-registry";

const prewarmCommand = createSessionPrewarmCommand(connectionAtomRuntime);
const shouldSend = createSessionPrewarmGate();

/** Typing in a chat's composer opens its provider session ahead of the send. Fire and forget. */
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
