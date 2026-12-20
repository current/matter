import {
  CLAUDE_CLOUD_THREAD_ID_PREFIX,
  EnvironmentId,
  ThreadId,
  type ClaudeCloudPendingRequest,
  type ClaudeCloudRequestQuestion,
  type ClaudeCloudRespondDecision,
  type ProviderApprovalDecision,
  type ProviderApprovalOption,
  RuntimeRequestId,
} from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  buildPendingUserInputAnswers,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { useGT } from "gt-react";
import { useState } from "react";

import type { PendingUserInput as ThreadPendingUserInput } from "../../session-logic";
import { ComposerPendingApprovalActions } from "../chat/ComposerPendingApprovalActions";
import { MatterQuestionsCard } from "../chat/MatterQuestionsCard.matter";

const CLOUD_ENVIRONMENT_ID = EnvironmentId.make("guest");

export type CloudRespond = (
  decision: ClaudeCloudRespondDecision,
  answers?: Readonly<Record<string, string>>,
) => Promise<unknown>;

const DECISIONS: Partial<Record<ProviderApprovalDecision, ClaudeCloudRespondDecision>> = {
  accept: "allow",
  acceptForSession: "allow_always",
  decline: "deny",
};

/** Allow, Deny and the session's own "always allow" rule, on the timeline's approval buttons. */
export function CloudApprovalActions({
  request,
  requestId,
  responding,
  onRespond,
}: {
  request: ClaudeCloudPendingRequest;
  requestId: string;
  responding: boolean;
  onRespond: CloudRespond;
}) {
  const gt = useGT();
  const always = request.alwaysAllow ?? null;
  const options: ReadonlyArray<ProviderApprovalOption> =
    request.kind === "plan"
      ? [
          { decision: "decline", label: gt`Keep planning` },
          { decision: "accept", label: gt`Approve plan` },
        ]
      : [
          {
            decision: "decline",
            label: gt({ context: "verb, refuses a permission request" })`Deny`,
          },
          ...(always === null
            ? []
            : [
                {
                  decision: "acceptForSession" as const,
                  label: gt`Always allow ${{ rule: always }}`,
                },
              ]),
          {
            decision: "accept",
            label: gt({ context: "verb, grants a permission request" })`Allow`,
          },
        ];
  return (
    <ComposerPendingApprovalActions
      environmentId={CLOUD_ENVIRONMENT_ID}
      requestId={RuntimeRequestId.make(requestId)}
      isResponding={responding}
      canRespond
      options={options}
      onRespondToApproval={(_, decision) => {
        const mapped = DECISIONS[decision];
        return mapped === undefined ? Promise.resolve() : onRespond(mapped);
      }}
    />
  );
}

/** A question prompt as Matter's own Questions card's prompt. Ids are the question's index. */
function cloudPendingUserInput(
  requestId: string,
  questions: ReadonlyArray<ClaudeCloudRequestQuestion>,
  createdAt: string,
): ThreadPendingUserInput {
  return {
    requestId: RuntimeRequestId.make(requestId),
    createdAt,
    responseCapability: "live",
    dismissible: true,
    questions: questions.map((question, index) => ({
      id: `q${index}`,
      header: question.header?.trim() || "Question",
      question: question.question,
      multiSelect: question.multiSelect,
      options: question.options.map((option) => ({
        label: option.label,
        description: option.description ?? "",
      })),
    })) as unknown as ThreadPendingUserInput["questions"],
  };
}

/** Claude reads answers keyed by question text; several picks are one comma-separated answer. */
function cloudQuestionAnswers(
  questions: ReadonlyArray<ClaudeCloudRequestQuestion>,
  answers: Readonly<Record<string, string | ReadonlyArray<string>>>,
): Record<string, string> {
  const entries: Array<[string, string]> = [];
  questions.forEach((question, index) => {
    const answer = answers[`q${index}`];
    if (answer === undefined) return;
    entries.push([question.question, typeof answer === "string" ? answer : answer.join(", ")]);
  });
  return Object.fromEntries(entries);
}

/** The Questions card on a cloud prompt: Submit sends every answer, Skip declines the question. */
export function CloudQuestionsCard({
  sessionId,
  requestId,
  questions,
  createdAt,
  responding,
  onRespond,
}: {
  sessionId: string;
  requestId: string;
  questions: ReadonlyArray<ClaudeCloudRequestQuestion>;
  createdAt: string;
  responding: boolean;
  onRespond: CloudRespond;
}) {
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [questionIndex, setQuestionIndex] = useState(0);
  const prompt = cloudPendingUserInput(requestId, questions, createdAt);
  const questionFor = (id: string) => prompt.questions.find((question) => question.id === id);
  return (
    <MatterQuestionsCard
      prompt={prompt}
      cwd={undefined}
      threadRef={scopeThreadRef(
        CLOUD_ENVIRONMENT_ID,
        ThreadId.make(`${CLAUDE_CLOUD_THREAD_ID_PREFIX}${sessionId}`),
      )}
      disabled={false}
      isResponding={responding}
      answers={drafts}
      questionIndex={questionIndex}
      onToggleOption={(questionId, optionValue) => {
        const question = questionFor(questionId);
        if (question === undefined) return false;
        setDrafts((current) => ({
          ...current,
          [questionId]: togglePendingUserInputOptionSelection(
            question,
            current[questionId],
            optionValue,
          ),
        }));
        return true;
      }}
      onChangeCustomAnswer={(questionId, value) => {
        const question = questionFor(questionId);
        if (question === undefined) return;
        setDrafts((current) => ({
          ...current,
          [questionId]: setPendingUserInputCustomAnswer(question, current[questionId], value),
        }));
      }}
      onAdvance={() => {
        if (questionIndex < questions.length - 1) {
          setQuestionIndex(questionIndex + 1);
          return;
        }
        const answers = buildPendingUserInputAnswers(prompt.questions, drafts);
        if (answers !== null) void onRespond("allow", cloudQuestionAnswers(questions, answers));
      }}
      onPrevious={() => setQuestionIndex(Math.max(0, questionIndex - 1))}
      onDismiss={() => void onRespond("deny")}
    />
  );
}
