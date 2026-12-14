import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthOrchestrationOperateScope, EnvironmentAuthorizationError } from "./auth.ts";
import { ThreadId } from "./baseSchemas.ts";

export const MATTER_SESSION_PREWARM_WS_METHODS = {
  prewarm: "matterSession.prewarm",
} as const;

/**
 * A client is about to send to this thread (its composer took focus or got text): the server
 * opens the thread's provider session ahead of the send. Fire and forget; it never starts a turn.
 */
export const MatterSessionPrewarmInput = Schema.Struct({ threadId: ThreadId });
export type MatterSessionPrewarmInput = typeof MatterSessionPrewarmInput.Type;

const MatterSessionPrewarmRpc = Rpc.make(MATTER_SESSION_PREWARM_WS_METHODS.prewarm, {
  payload: MatterSessionPrewarmInput,
  success: Schema.Void,
  error: EnvironmentAuthorizationError,
});

export const MATTER_SESSION_PREWARM_RPCS = [MatterSessionPrewarmRpc] as const;

/** It spends provider resources on the thread's behalf, as a send would. */
export const MATTER_SESSION_PREWARM_RPC_SCOPES = {
  [MATTER_SESSION_PREWARM_WS_METHODS.prewarm]: AuthOrchestrationOperateScope,
} as const;
