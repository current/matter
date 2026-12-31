import { useAtomValue } from "@effect/atom-react";
import {
  createChildThreadUserInputsAtom,
  type ChildThreadUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { derivePendingUserInputs, type PendingUserInput } from "../../session-logic";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";

export const childThreadUserInputsAtom = createChildThreadUserInputsAtom({
  childThreadInputsAtom: environmentThreadShells.childThreadInputsAtom,
  pendingRequestsAtom: environmentThreadDetails.pendingRequestsAtom,
});

export interface MatterQuestionAsker {
  readonly thread: ScopedThreadRef;
  readonly title: string;
  readonly sideChat: boolean;
}

const NO_CHILD_QUESTIONS: ReadonlyArray<ChildThreadUserInput> = [];
const NO_USER_INPUTS: PendingUserInput[] = [];
const sameEnvironment = new WeakMap<
  ReadonlyArray<ChildThreadUserInput>,
  ReadonlyArray<ChildThreadUserInput>
>();
const asPendingUserInputs = new WeakMap<ReadonlyArray<ChildThreadUserInput>, PendingUserInput[]>();
const askers = new WeakMap<PendingUserInput, MatterQuestionAsker>();

/**
 * Questions the thread's subagents and side chats wait on. Only children in the thread's own
 * environment: answer attachments upload there, so a child elsewhere is answered in its thread.
 */
export function useMatterChildQuestions(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): ReadonlyArray<ChildThreadUserInput> {
  const all = useAtomValue(
    childThreadUserInputsAtom(threadId === null ? null : { environmentId, threadId }),
  );
  let shown = sameEnvironment.get(all);
  if (shown === undefined) {
    const filtered = all.filter((entry) => entry.thread.environmentId === environmentId);
    shown = filtered.length === 0 ? NO_CHILD_QUESTIONS : filtered;
    sameEnvironment.set(all, shown);
  }
  return shown;
}

/** The child questions as the composer's pending user inputs, each remembering who asks. */
export function useMatterChildUserInputs(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): PendingUserInput[] {
  const questions = useMatterChildQuestions(environmentId, threadId);
  let inputs = asPendingUserInputs.get(questions);
  if (inputs === undefined) {
    for (const { thread, title, sideChat, userInput } of questions) {
      setMatterQuestionAsker(userInput, { thread, title, sideChat });
    }
    inputs =
      questions.length === 0
        ? NO_USER_INPUTS
        : derivePendingUserInputs(questions.map((entry) => entry.userInput));
    asPendingUserInputs.set(questions, inputs);
  }
  return inputs;
}

export function setMatterQuestionAsker(input: PendingUserInput, asker: MatterQuestionAsker): void {
  askers.set(input, asker);
}

/** The child thread that asks, for a question the composer shows on its parent's behalf. */
export function matterQuestionAsker(
  input: PendingUserInput | null | undefined,
): MatterQuestionAsker | undefined {
  return input ? askers.get(input) : undefined;
}

/** Where an answer or dismissal goes: the asking child, else the thread itself. */
export function matterAnsweredThreadId(
  input: PendingUserInput | null | undefined,
  threadId: ThreadId,
): ThreadId {
  return matterQuestionAsker(input)?.thread.threadId ?? threadId;
}
