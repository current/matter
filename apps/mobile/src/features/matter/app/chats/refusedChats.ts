import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { RunId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { scopedThreadKey } from "../../../../lib/scopedEntities";
import {
  pendingThreadCreationOutcomesAtom,
  pendingThreadCreationShell,
  type PendingThreadCreationOutcome,
} from "../../../../state/pending-thread-creation";
import { steadyNavigationThreadShellsAtom } from "../../../../state/threads";
import {
  type ComposerDraft,
  newTaskComposerDraftsAtom,
} from "../../../../state/use-composer-drafts";
import { holdsWords } from "../composer/carriedDrafts";

const REFUSED = "matter_refused";
const UNSEEN = "1970-01-01T00:00:00.000Z";

/** A chat only this phone knows, so there is nothing on a machine to pin, archive or delete. */
export const isRefusedChat = (thread: Pick<EnvironmentThreadShell, "runtime">) =>
  thread.runtime?.lastErrorCode === REFUSED;

/**
 * Chats their machine refused to start, listed as any failed chat is: under Needs you until its
 * page has been opened. Each stays while its words wait to be sent again, here or back in Home.
 */
export function refusedChatShells(input: {
  readonly outcomes: Readonly<Record<string, PendingThreadCreationOutcome>>;
  readonly drafts: Readonly<Record<string, ComposerDraft>>;
}): ReadonlyArray<EnvironmentThreadShell> {
  const waiting = new Set(
    Object.values(input.drafts).flatMap((draft) =>
      draft.project?.failed !== undefined && holdsWords(draft)
        ? [draft.project.failed.messageId]
        : [],
    ),
  );
  return Object.values(input.outcomes).flatMap((outcome) => {
    if (outcome.kind !== "failed" || !waiting.has(outcome.message.messageId)) return [];
    const shell = pendingThreadCreationShell(outcome.message);
    if (shell === null) return [];
    const at = shell.createdAt;
    return [
      {
        ...shell,
        lastVisitedAt: outcome.seen === true ? at : UNSEEN,
        latestRun: {
          runId: RunId.make(`refused:${outcome.message.messageId}`),
          status: "failed" as const,
          requestedAt: at,
          startedAt: null,
          completedAt: at,
          assistantMessageId: null,
        },
        runtime: {
          status: "failed" as const,
          activeRunId: null,
          providerInstanceId: shell.providerInstanceId,
          providerName: null,
          lastError: outcome.reason,
          lastErrorCode: REFUSED,
          updatedAt: at,
        },
      },
    ];
  });
}

/** The machines' chats and the ones they refused: what every chat list and Needs you read. */
export const listedThreadShellsAtom = Atom.make((get) => {
  const threads = get(steadyNavigationThreadShellsAtom);
  const refused = refusedChatShells({
    outcomes: get(pendingThreadCreationOutcomesAtom),
    drafts: get(newTaskComposerDraftsAtom),
  });
  if (refused.length === 0) return threads;
  // A chat whose machine made it after all lists as the machine has it.
  const known = new Set(threads.map((thread) => scopedThreadKey(thread.environmentId, thread.id)));
  return [
    ...threads,
    ...refused.filter((thread) => !known.has(scopedThreadKey(thread.environmentId, thread.id))),
  ];
}).pipe(Atom.withLabel("matter:listed-thread-shells"));
