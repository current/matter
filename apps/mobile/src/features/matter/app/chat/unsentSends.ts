import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { acknowledgedThreadMessagesAtom } from "../../../../state/acknowledged-thread-messages";
import { environmentPresentations } from "../../../../state/presentation";
import { threadOutboxManager } from "../../../../state/thread-outbox";

const NONE: ReadonlySet<string> = new Set();

const connectedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    return presentation === null || presentation.connection.phase === "connected";
  }),
);

/**
 * The messages that waited in the outbox while their machine wasn't connected. Each is a bubble in
 * its chat, also behind a running turn, and stays one once the machine is back, until the server's
 * own row or its queue takes it. The Queued line names none of them meanwhile.
 */
export const unsentSendsAtom = Atom.make((get): ReadonlySet<string> => {
  const before = Option.getOrElse(get.self<ReadonlySet<string>>(), () => NONE);
  const next = new Set<string>();
  for (const queue of Object.values(get(threadOutboxManager.queuedMessagesByThreadKeyAtom)))
    for (const message of queue)
      if (!get(connectedAtom(message.environmentId)) || before.has(message.messageId))
        next.add(message.messageId);
  for (const message of get(acknowledgedThreadMessagesAtom))
    if (before.has(message.messageId)) next.add(message.messageId);
  return next.size === before.size && [...next].every((id) => before.has(id)) ? before : next;
}).pipe(Atom.keepAlive, Atom.withLabel("matter:unsent-sends"));
