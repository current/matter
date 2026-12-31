import {
  type EnvironmentId,
  type ThreadId,
  RuntimeRequestId,
} from "@t3tools/contracts/baseSchemas";
import type { ProviderApprovalDecision } from "@t3tools/contracts/providerPolicy";
import type {
  ThreadPendingApproval,
  ThreadPendingUserInput,
} from "@t3tools/client-runtime/state/thread-requests";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { Button } from "../ui/button";
import { NeedsYouActions } from "./NeedsYouItem";
import { NeedsYouOptions } from "./NeedsYouOptions";

interface RequestProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly canOperate: boolean;
  /** Where it was asked, under the request. */
  readonly note?: string | null;
  /** Open chat, Snooze. */
  readonly utilities: ReactNode;
}

/** An approval answered from the list, against the chat that asks. */
export function NeedsYouApproval({
  environmentId,
  threadId,
  approval,
  canOperate,
  heading,
  note,
  utilities,
}: RequestProps & {
  readonly approval: ThreadPendingApproval;
  /** What it asks, where the row's own title is something else. */
  readonly heading?: string;
}) {
  const gt = useGT();
  const respond = useOrchestrationCommand(threadEnvironment.respondToApproval);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const live = canOperate && approval.responseCapability === "live";
  const options =
    approval.options && approval.options.length > 0
      ? approval.options.map((option) => ({ decision: option.decision, label: option.label }))
      : ([
          { decision: "accept", label: gt`Allow` },
          { decision: "decline", label: gt`Deny` },
        ] satisfies ReadonlyArray<{ decision: ProviderApprovalDecision; label: string }>);
  const decide = async (decision: ProviderApprovalDecision) => {
    setSending(true);
    setFailed(false);
    const result = await respond({
      environmentId,
      input: { threadId, requestId: RuntimeRequestId.make(approval.requestId), decision },
    });
    if (AsyncResult.isSuccess(result)) return;
    setSending(false);
    setFailed(true);
  };
  const [first, ...rest] = options;
  return (
    <>
      <div data-mbi-body="">
        {heading ? <p data-mbi-reason="">{heading}</p> : null}
        {approval.reason ? <p data-mbi-reason="">{approval.reason}</p> : null}
        {approval.detail ? <pre data-mbi-well="">{approval.detail}</pre> : null}
        {note ? <p data-mbi-note="">{note}</p> : null}
        {failed ? (
          <p
            role="alert"
            className="text-xs text-destructive-foreground"
          >{gt`Could not send your answer. Try again.`}</p>
        ) : null}
      </div>
      <NeedsYouActions>
        {utilities}
        {rest.map((option) => (
          <Button
            key={option.decision}
            variant="outline"
            size="sm"
            disabled={!live || sending}
            onClick={() => void decide(option.decision)}
          >
            {option.label}
          </Button>
        ))}
        {first ? (
          <Button
            variant="default"
            size="sm"
            disabled={!live || sending}
            data-mbi-primary=""
            onClick={() => void decide(first.decision)}
          >
            {first.label}
          </Button>
        ) : null}
      </NeedsYouActions>
    </>
  );
}

/** A question: one plain pick is answered here, anything longer on the chat's own card. */
export function NeedsYouQuestion({
  environmentId,
  threadId,
  input,
  canOperate,
  titled = false,
  note,
  utilities,
}: RequestProps & {
  readonly input: ThreadPendingUserInput;
  /** A lone question is already the row's title. */
  readonly titled?: boolean;
}) {
  const gt = useGT();
  const respond = useOrchestrationCommand(threadEnvironment.respondToUserInput);
  const dismiss = useAtomCommand(threadEnvironment.dismissUserInput);
  const [pick, setPick] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const { questions } = input;
  const only = questions.length === 1 ? questions[0] : undefined;
  const requestId = RuntimeRequestId.make(input.requestId);
  const answerable =
    only !== undefined &&
    !only.multiSelect &&
    only.options.length > 0 &&
    canOperate &&
    input.responseCapability !== "not_resumable";
  return (
    <>
      <div data-mbi-body="">
        {(titled && only ? [] : questions).map((question) => (
          <div key={question.id} data-mbi-question="">
            {question.header ? <p data-mbi-note="">{question.header}</p> : null}
            <p data-mbi-reason="" dir="auto">
              {question.question}
            </p>
          </div>
        ))}
        {answerable ? (
          <NeedsYouOptions
            label={only.question}
            options={only.options.map((option) => ({
              value: option.value ?? option.label,
              label: option.label,
              description: option.description ?? null,
            }))}
            pick={pick}
            onPick={setPick}
          />
        ) : (
          <p data-mbi-note="">
            {canOperate
              ? gt`Answer this on its card in the chat.`
              : gt`You can read this but not answer it from this device.`}
          </p>
        )}
        {note ? <p data-mbi-note="">{note}</p> : null}
        {failed ? (
          <p
            role="alert"
            className="text-xs text-destructive-foreground"
          >{gt`Could not send your answer. Try again.`}</p>
        ) : null}
      </div>
      <NeedsYouActions
        leading={
          input.dismissible && canOperate ? (
            <Button
              variant="outline"
              size="sm"
              disabled={sending}
              onClick={() => {
                setSending(true);
                setFailed(false);
                void dismiss({ environmentId, input: { threadId, requestId } }).then((result) => {
                  setSending(false);
                  setFailed(AsyncResult.isFailure(result));
                });
              }}
            >
              {gt`Skip`}
            </Button>
          ) : null
        }
      >
        {utilities}
        {answerable ? (
          <Button
            variant="default"
            size="sm"
            disabled={pick === null || sending}
            data-mbi-primary=""
            onClick={() => {
              if (pick === null) return;
              setSending(true);
              setFailed(false);
              void respond({
                environmentId,
                input: { threadId, requestId, answers: { [only.id]: pick } },
              }).then((result) => {
                if (AsyncResult.isSuccess(result)) return;
                setSending(false);
                setFailed(true);
              });
            }}
          >
            {gt`Submit`}
          </Button>
        ) : null}
      </NeedsYouActions>
    </>
  );
}
