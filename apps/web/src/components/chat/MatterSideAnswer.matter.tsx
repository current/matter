import { readSideAnswer } from "@t3tools/client-runtime/matter/side-answer";
import { useAtomValue } from "@effect/atom-react";
import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as Atom from "effect/reactivity/Atom";
import { T, Var } from "gt-react";
import { MessageCircleIcon } from "lucide-react";

import type { TimelineEntry } from "../../session-logic";
import { useTimelineVisibleTurnItems } from "../../state/entities";
import { environmentThreadDetails } from "../../state/threads";
import ChatMarkdown from "../ChatMarkdown";

/** Heads a side answer. The quote names the message only where the two can't sit together. */
export function MatterSideAnswerLabel({ quote }: { quote: string }) {
  return (
    <p data-matter-side-answer-label="">
      <MessageCircleIcon aria-hidden />
      {quote ? (
        <span className="truncate">
          <T>
            Quick answer to “<Var>{quote}</Var>”
          </T>
        </span>
      ) : (
        <span>
          <T>Quick answer</T>
        </span>
      )}
    </p>
  );
}

const NO_QUEUE = Atom.make(null);

/** Entries without the side answers that show in the queue, each under its own message. */
export function useWithoutQueuedSideAnswers(
  threadRef: ScopedThreadRef | null,
  entries: ReadonlyArray<TimelineEntry>,
): ReadonlyArray<TimelineEntry> {
  const queue = useAtomValue(
    threadRef ? environmentThreadDetails.queueWorkflowAtom(threadRef) : NO_QUEUE,
  );
  const queued = new Set(queue?.queuedRuns.map((run) => run.messageId));
  if (queued.size === 0) return entries;
  return entries.filter(
    (entry) =>
      entry.kind !== "message" ||
      !entry.message.sideAnswer ||
      !queued.has(entry.message.sideAnswer.messageId),
  );
}

/** The side answer to a message that still waits in the queue, under its bubble there. */
export function MatterQueuedSideAnswer(props: {
  readonly threadRef: ScopedThreadRef;
  readonly messageId: MessageId | null;
}) {
  const items = useTimelineVisibleTurnItems(props.threadRef);
  if (props.messageId === null) return null;
  for (const { item } of items) {
    const side = readSideAnswer(item);
    if (side?.sideAnswer.messageId !== props.messageId || !side.text.trim()) continue;
    return (
      <div data-matter-queued-side-answer="" className="w-full min-w-0 px-1 pt-1">
        <MatterSideAnswerLabel quote="" />
        <ChatMarkdown text={side.text} cwd={undefined} threadRef={props.threadRef} />
      </div>
    );
  }
  return null;
}
