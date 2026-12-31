import { createRunNow } from "@t3tools/client-runtime/matter/resend-ids";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";

import { randomUUID } from "../platform/native.ts";
import { appAtomRegistry } from "./registry.ts";
import { serverEnvironment } from "./server.ts";

const runOnce = createRunNow(randomUUID);

/** Shared by Settings and the system's intents, so they agree on what a repeated tap is. */
export const runScheduledTaskOnce = (environmentId: EnvironmentId, id: ScheduledTaskId) =>
  runOnce(
    (target) => runAtomCommand(appAtomRegistry, serverEnvironment.runScheduledTaskNow, target),
    environmentId,
    id,
  );
