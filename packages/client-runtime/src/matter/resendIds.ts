// oxlint-disable effecttsgo/global-date -- Buttons take their ids outside an Effect runtime.
import {
  CommandId,
  MessageId,
  ThreadId,
  type EnvironmentId,
  type ScheduledTaskId,
} from "@t3tools/contracts/baseSchemas";
import { OrchestrationV2DispatchCommandError } from "@t3tools/contracts/orchestrationV2";
import type { ScheduledTaskRunNowInput } from "@t3tools/contracts/scheduledTask";
import * as Schema from "effect/Schema";

import { wasLaunchThreadIdTaken } from "../errors/orchestration.ts";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "../state/runtime.ts";
import { shouldRetryThreadOutboxDelivery } from "../state/threadOutbox.ts";

const isDispatchError = Schema.is(OrchestrationV2DispatchCommandError);

export interface ResendIds {
  readonly commandId: CommandId;
  readonly messageId: MessageId;
}

/**
 * Ids for a message a button sends, which can be tapped again after a failure. A host answers a
 * command id it has seen from its receipt, so a tap after a lost answer sends the same ids and can't
 * send twice. It answers a refusal the same way, so after one only the message keeps its id.
 */
export function createResendIds(newId: () => string) {
  const unsent = new Map<string, ResendIds>();
  return {
    take: (key: string): ResendIds => {
      const ids = unsent.get(key) ?? {
        commandId: CommandId.make(newId()),
        messageId: MessageId.make(newId()),
      };
      unsent.set(key, ids);
      return ids;
    },
    forget: (key: string) => void unsent.delete(key),
    settle: (key: string, result: AtomCommandResult<unknown, unknown>) => {
      if (result._tag !== "Failure") {
        unsent.delete(key);
        return;
      }
      const ids = unsent.get(key);
      const error = squashAtomCommandFailure(result);
      // A host's plain no to a message reads as an unknown outcome, yet it is on record.
      const lost =
        isAtomCommandInterrupted(result) ||
        (isAtomCommandOutcomeUnknown(result) && !isDispatchError(error)) ||
        shouldRetryThreadOutboxDelivery(error);
      if (ids && !lost) unsent.set(key, { ...ids, commandId: CommandId.make(newId()) });
    },
  };
}

/** Long enough to see the connection drop, come back and tap again. */
const REPEAT_MS = 10 * 60_000;

/**
 * An id for a tap whose host ignores a repeat of it and never remembers a refusal, so a failed tap
 * keeps its id. After a while without another tap the same press means a new one.
 */
export function createRequestIds(newId: () => string) {
  const unsent = new Map<string, { readonly id: string; readonly at: number }>();
  return {
    take: (key: string): string => {
      const at = Date.now();
      const last = unsent.get(key);
      const id = last !== undefined && at - last.at < REPEAT_MS ? last.id : newId();
      unsent.set(key, { id, at });
      return id;
    },
    done: (key: string) => void unsent.delete(key),
  };
}

/** An automation's Run now: a tap repeated after a lost answer finds the run the first one started. */
export function createRunNow(newId: () => string) {
  const taps = createRequestIds(newId);
  return async <A, E>(
    run: (target: {
      readonly environmentId: EnvironmentId;
      readonly input: ScheduledTaskRunNowInput;
    }) => Promise<AtomCommandResult<A, E>>,
    environmentId: EnvironmentId,
    id: ScheduledTaskId,
  ) => {
    const key = `${environmentId}:${id}`;
    const result = await run({ environmentId, input: { id, clientRequestId: taps.take(key) } });
    if (result._tag === "Success") taps.done(key);
    return result;
  };
}

export interface ChatResendIds extends ResendIds {
  readonly threadId: ThreadId;
}

/**
 * The same for a button that creates a chat. The chat keeps its id until `done`, which the caller
 * says once everything the tap was for is saved, so another tap finds the chat the first one made.
 * With `keepMs` it also lets go that long after the last try, for a button people press again later.
 */
export function createChatResendIds(newId: () => string, keepMs = Infinity) {
  const messages = createResendIds(newId);
  const chats = new Map<string, ThreadId>();
  const triedAt = new Map<string, number>();
  const done = (key: string) => {
    chats.delete(key);
    triedAt.delete(key);
    messages.forget(key);
  };
  return {
    take: (key: string): ChatResendIds => {
      const now = Date.now();
      if (now - (triedAt.get(key) ?? now) >= keepMs) done(key);
      triedAt.set(key, now);
      const threadId = chats.get(key) ?? ThreadId.make(newId());
      chats.set(key, threadId);
      return { ...messages.take(key), threadId };
    },
    done,
    /**
     * Whether the chat was made after all: a host refuses an id that is taken, and only an earlier
     * tap can have taken this one. `arrives` looks for the chat, which may be deleted since.
     */
    failed: async (
      key: string,
      result: Extract<AtomCommandResult<unknown, unknown>, { readonly _tag: "Failure" }>,
      arrives: (threadId: ThreadId) => Promise<boolean>,
    ): Promise<boolean> => {
      const threadId = chats.get(key);
      messages.settle(key, result);
      // An answer can take a minute to be given up on, so the time counts from there.
      if (threadId !== undefined) triedAt.set(key, Date.now());
      if (threadId === undefined || !wasLaunchThreadIdTaken(squashAtomCommandFailure(result)))
        return false;
      if (await arrives(threadId)) return true;
      done(key);
      return false;
    },
  };
}

/** Forking the same reply again a few minutes later asks for another fork. */
export const createForkIds = (newId: () => string) => createChatResendIds(newId, 2 * 60_000);
