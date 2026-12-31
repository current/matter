import { useAtomValue } from "@effect/atom-react";
import { compactAge } from "@t3tools/client-runtime/matter/timeline-feed";
import { readWorkflowQuestion } from "@t3tools/client-runtime/workflows";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowQuestion, WorkflowRun } from "@t3tools/contracts/workflow";
import { useGT } from "gt-react";
import { WorkflowIcon } from "lucide-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { Button } from "../ui/button";
import { NeedsYouActions, NeedsYouItem } from "./NeedsYouItem";
import { NeedsYouOptions } from "./NeedsYouOptions";
import type { NeedsYouWebEntry } from "./needsYouStore";

export type NeedsYouWorkflowEntry = Extract<NeedsYouWebEntry, { kind: "question" | "run" }>;

export const workflowEntryRunId = (entry: NeedsYouWorkflowEntry) =>
  entry.kind === "run" ? entry.run.runId : entry.question.runId;

/** A workflow's open question, or a run that stays paused until someone resumes it. */
export function NeedsYouWorkflowRow({
  entry,
  host,
  nowMs,
  selected,
  onSelect,
  onOpen,
}: {
  readonly entry: NeedsYouWorkflowEntry;
  readonly host: string | null;
  readonly nowMs: number;
  readonly selected: boolean;
  readonly onSelect: () => void;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { run, environmentId } = entry;
  const asks = entry.kind === "question";
  return (
    <NeedsYouItem
      id={entry.key}
      lead={<WorkflowIcon className="size-5" />}
      name={run?.workflow ?? gt`Workflow`}
      host={host}
      age={compactAge(entry.at, nowMs)}
      title={asks ? readWorkflowQuestion(entry.question).title : entry.run.title}
      kind={asks ? gt`Question` : gt({ context: "a workflow run is paused" })`Paused`}
      tone={asks ? undefined : "warning"}
      detail={asks ? (run?.title ?? null) : entry.run.detail}
      selected={selected}
      onSelect={onSelect}
    >
      {asks ? (
        <QuestionDetail environmentId={environmentId} question={entry.question} onOpen={onOpen} />
      ) : (
        <PausedDetail environmentId={environmentId} run={entry.run} onOpen={onOpen} />
      )}
    </NeedsYouItem>
  );
}

function OpenRun({ primary, onOpen }: { primary: boolean; onOpen: () => void }) {
  const gt = useGT();
  return (
    <Button
      variant={primary ? "default" : "outline"}
      size="sm"
      data-mbi-primary={primary ? "" : undefined}
      onClick={onOpen}
    >
      {gt`Open workflow`}
    </Button>
  );
}

function QuestionDetail({
  environmentId,
  question,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly question: WorkflowQuestion;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const view = readWorkflowQuestion(question);
  const [pick, setPick] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const canAnswer = useAtomValue(
    serverEnvironment.answerWorkflowQuestion.permissionAtom(environmentId),
  );
  const answer = useAtomCommand(serverEnvironment.answerWorkflowQuestion, {
    label: "workflow answer",
    reportFailure: false,
  });
  // A choice that needs a reason is answered where the run's work can be read.
  const answerable =
    canAnswer && view.choices.length > 0 && !view.choices.some((choice) => choice.requireReason);
  return (
    <>
      <div data-mbi-body="">
        {view.body ? <ChatMarkdown text={view.body} cwd={undefined} className="text-sm" /> : null}
        {answerable ? (
          <NeedsYouOptions
            label={view.title}
            options={view.choices.map(({ value, description }) => ({
              value,
              label: value,
              description,
            }))}
            pick={pick}
            onPick={setPick}
          />
        ) : (
          <p data-mbi-note="">
            {canAnswer
              ? gt`Answer this in the workflow.`
              : gt`You can read this but not answer it from this device.`}
          </p>
        )}
        {failed ? (
          <p
            role="alert"
            className="text-xs text-destructive-foreground"
          >{gt`Could not answer the question`}</p>
        ) : null}
      </div>
      <NeedsYouActions>
        <OpenRun primary={!answerable} onOpen={onOpen} />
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
              void answer({
                environmentId,
                input: { runId: question.runId, name: question.name, choice: pick },
              }).then((result) => {
                if (result._tag === "Success") return;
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

function PausedDetail({
  environmentId,
  run,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRun;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const canResume = useAtomValue(serverEnvironment.resumeWorkflowRun.permissionAtom(environmentId));
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, {
    label: "workflow resume",
    reportFailure: false,
  });
  return (
    <>
      <div data-mbi-body="">
        {run.detail ? <p data-mbi-reason="">{run.detail}</p> : null}
        <p data-mbi-note="">
          {run.retired
            ? gt`It can't go on until its workflow version is registered again.`
            : gt`It waits for you to resume it.`}
        </p>
        {failed ? (
          <p
            role="alert"
            className="text-xs text-destructive-foreground"
          >{gt`Could not resume the run`}</p>
        ) : null}
      </div>
      <NeedsYouActions>
        <OpenRun primary={run.retired || !canResume} onOpen={onOpen} />
        {run.retired || !canResume ? null : (
          <Button
            variant="default"
            size="sm"
            disabled={sending}
            data-mbi-primary=""
            onClick={() => {
              setSending(true);
              setFailed(false);
              void resume({ environmentId, input: { runId: run.runId } }).then((result) => {
                if (result._tag === "Success") return;
                setSending(false);
                setFailed(true);
              });
            }}
          >
            {gt`Resume`}
          </Button>
        )}
      </NeedsYouActions>
    </>
  );
}
