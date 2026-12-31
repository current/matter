import type { CommandId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";

export interface MatterDelegationDispatched {
  readonly parentThreadId: ThreadId;
  readonly commandId: CommandId;
  readonly held: boolean;
  readonly instanceId: ProviderInstanceId;
  readonly childThreadId: ThreadId | null;
  readonly runId: RunId | null;
  /** The child's run waits for a new worktree, which `ThreadLaunchService.prepareRun` makes. */
  readonly prepare: boolean;
}

export interface MatterDelegationQueueHooks {
  /** True when the child must wait for a free slot on its account; false reserves one. */
  readonly admit: (input: {
    readonly commandId: CommandId;
    readonly instanceId: ProviderInstanceId;
    /** A retry of an accepted delegation: never counted again, but held again if still waiting. */
    readonly replay: boolean;
  }) => Effect.Effect<boolean>;
  /** The delegation failed before its child existed: give back the slot `admit` reserved, if any. */
  readonly abandon: (commandId: CommandId) => Effect.Effect<void>;
  readonly dispatched: (input: MatterDelegationDispatched) => Effect.Effect<void>;
  readonly isQueued: (runId: RunId) => boolean;
  readonly atCapacity: () => ReadonlySet<ProviderInstanceId>;
}

// Set by the MatterDelegationQueue layer. Unset (tests, or a server without it), delegation is upstream's.
let hooks: MatterDelegationQueueHooks | null = null;

export const setMatterDelegationQueueHooks = (next: MatterDelegationQueueHooks | null): void => {
  hooks = next;
};

export const matterDelegationAdmit = (input: {
  readonly commandId: CommandId;
  readonly instanceId: ProviderInstanceId;
  readonly replay: boolean;
}): Effect.Effect<boolean> => (hooks === null ? Effect.succeed(false) : hooks.admit(input));

/** Wraps the delegation's dispatch so a failed one frees the slot `admit` reserved. */
export const matterDelegationDispatching =
  (commandId: CommandId) =>
  <A, E, R>(dispatch: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    hooks === null
      ? dispatch
      : dispatch.pipe(Effect.onError(() => hooks?.abandon(commandId) ?? Effect.void));

export const matterDelegationDispatched = (
  input: MatterDelegationDispatched,
): Effect.Effect<void> => (hooks === null ? Effect.void : hooks.dispatched(input));

export const isMatterDelegationQueued = (run: { readonly id: RunId } | undefined): boolean =>
  run !== undefined && hooks !== null && hooks.isQueued(run.id);

const NONE: ReadonlySet<ProviderInstanceId> = new Set();

/** Accounts whose delegated children fill every slot; new children there would queue. */
export const matterDelegationAtCapacity = (): ReadonlySet<ProviderInstanceId> =>
  hooks === null ? NONE : hooks.atCapacity();
