import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Context from "effect/Context";

/**
 * By parent thread, the tasks being launched in linked environments right now. A thread there can
 * ask the user before its launch answers and the task is on record here, so the commit check for
 * spoken words reads this too: one shared map for the process.
 */
export const RemoteLaunches = Context.Reference<Map<ThreadId, number>>("t3/peer/RemoteLaunches", {
  defaultValue: () => new Map(),
});
