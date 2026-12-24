import {
  CommandId,
  MessageId,
  OrchestrationV2DispatchCommandError,
  ThreadId,
} from "@t3tools/contracts";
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

export interface ChatResendIds extends ResendIds {
  readonly threadId: ThreadId;
}

/**
 * The same for a button that creates a chat. The chat keeps its id until `done`, which the caller
 * says once everything the tap was for is saved, so another tap finds the chat the first one made.
 */
export function createChatResendIds(newId: () => string) {
  const messages = createResendIds(newId);
  const chats = new Map<string, ThreadId>();
  const done = (key: string) => {
    chats.delete(key);
    messages.forget(key);
  };
  return {
    take: (key: string): ChatResendIds => {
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
      if (threadId === undefined || !wasLaunchThreadIdTaken(squashAtomCommandFailure(result)))
        return false;
      if (await arrives(threadId)) return true;
      done(key);
      return false;
    },
  };
}
