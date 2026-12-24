import { CommandId, MessageId } from "@t3tools/contracts";

import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "../state/runtime.ts";
import { shouldRetryThreadOutboxDelivery } from "../state/threadOutbox.ts";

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
    settle: (key: string, result: AtomCommandResult<unknown, unknown>) => {
      if (result._tag !== "Failure") {
        unsent.delete(key);
        return;
      }
      const ids = unsent.get(key);
      const lost =
        isAtomCommandInterrupted(result) ||
        shouldRetryThreadOutboxDelivery(squashAtomCommandFailure(result));
      if (ids && !lost) unsent.set(key, { ...ids, commandId: CommandId.make(newId()) });
    },
  };
}
