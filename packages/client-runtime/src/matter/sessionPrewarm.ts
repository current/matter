import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_SESSION_PREWARM_WS_METHODS,
  type MatterSessionPrewarmInput,
} from "@t3tools/contracts/matterSessionPrewarm";
import type * as Atom from "effect/reactivity/Atom";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand } from "../state/runtime.ts";

/** A client asks again for the same thread at most this often; the server also deduplicates. */
const SESSION_PREWARM_RESEND_MS = 30 * 1000;

/**
 * Asks a thread's server to open its provider session before a send, when the user changes the
 * chat's draft text, so the send skips a cold provider start. Fire and forget.
 */
export function createSessionPrewarmCommand<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return createEnvironmentRpcCommand(runtime, {
    label: "matter:session-prewarm",
    tag: MATTER_SESSION_PREWARM_WS_METHODS.prewarm,
  });
}

/** True when this thread was not asked for within the resend window, and records the ask. */
export function createSessionPrewarmGate(now: () => number = Date.now) {
  const sentAt = new Map<string, number>();
  return (environmentId: EnvironmentId, input: MatterSessionPrewarmInput): boolean => {
    const nowMs = now();
    const key = `${environmentId}\u0000${input.threadId}\u0000${input.modelSelection?.instanceId ?? ""}\u0000${input.modelSelection?.model ?? ""}\u0000${input.interactionMode ?? ""}`;
    const last = sentAt.get(key);
    if (last !== undefined && nowMs - last < SESSION_PREWARM_RESEND_MS) return false;
    for (const [other, at] of sentAt) {
      if (nowMs - at >= SESSION_PREWARM_RESEND_MS) sentAt.delete(other);
    }
    sentAt.set(key, nowMs);
    return true;
  };
}
