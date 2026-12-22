import { part, plural, useGT } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import { Fragment, use, type ReactNode } from "react";

import type { MessagesTimelineRow, StatusLine } from "./MessagesTimeline.logic";
import { TimelineRowCtx } from "./timelineRowContext";
import {
  noteWorkGroupToggle,
  useWorkGroupCascade,
  workGroupCascadeStyle,
} from "./matterWorklog.matter";
import { statusLineTally } from "./matterStatusRows.matter";

type Words = { readonly key: string; readonly text: string; readonly failed?: boolean };

function useStatusLineWords(members: ReadonlyArray<MessagesTimelineRow>): Words[] {
  const gt = useGT();
  const { labels, agents, commands, updates, compactions, compactionFailed, attempts, steps } =
    statusLineTally(members);
  const words: Words[] = labels.map(({ id, label }) => ({ key: id, text: label }));
  // Failures come first, so a narrow chat never cuts them off.
  if (agents.failed > 0)
    words.push({
      key: "agents-failed",
      failed: true,
      text: gt`${plural({ count: agents.failed }, { one: part`${{ count: agents.failed }} agent failed`, other: part`${{ count: agents.failed }} agents failed` })}`,
    });
  if (commands.failed > 0)
    words.push({
      key: "commands-failed",
      failed: true,
      text: gt`${plural({ count: commands.failed }, { one: part`${{ count: commands.failed }} command failed`, other: part`${{ count: commands.failed }} commands failed` })}`,
    });
  if (steps.failed > 0)
    words.push({
      key: "steps-failed",
      failed: true,
      text: gt`${plural({ count: steps.failed }, { one: part`${{ count: steps.failed }} step, failed`, other: part`${{ count: steps.failed }} steps, some failed` })}`,
    });
  if (compactionFailed)
    words.push({
      key: "compaction-failed",
      failed: true,
      text:
        words.length > 0
          ? gt({ context: "inside a line of steps" })`compaction failed`
          : gt({ context: "starts a line of steps" })`Compaction failed`,
    });
  if (attempts > 0)
    words.push({
      key: "attempts",
      text: gt`${plural({ count: attempts }, { one: part`${{ count: attempts }} replaced attempt`, other: part`${{ count: attempts }} replaced attempts` })}`,
    });
  if (agents.finished > 0)
    words.push({
      key: "agents",
      text: gt`${plural({ count: agents.finished }, { one: part`${{ count: agents.finished }} agent finished`, other: part`${{ count: agents.finished }} agents finished` })}`,
    });
  if (agents.stopped > 0)
    words.push({
      key: "agents-stopped",
      text: gt`${plural({ count: agents.stopped }, { one: part`${{ count: agents.stopped }} agent stopped`, other: part`${{ count: agents.stopped }} agents stopped` })}`,
    });
  if (commands.finished > 0)
    words.push({
      key: "commands",
      text: gt`${plural({ count: commands.finished }, { one: part`${{ count: commands.finished }} command finished`, other: part`${{ count: commands.finished }} commands finished` })}`,
    });
  if (commands.stopped > 0)
    words.push({
      key: "commands-stopped",
      text: gt`${plural({ count: commands.stopped }, { one: part`${{ count: commands.stopped }} command stopped`, other: part`${{ count: commands.stopped }} commands stopped` })}`,
    });
  if (steps.finished > 0)
    words.push({
      key: "steps",
      text: gt`${plural({ count: steps.finished }, { one: part`${{ count: steps.finished }} step`, other: part`${{ count: steps.finished }} steps` })}`,
    });
  if (updates > 0)
    words.push({
      key: "updates",
      text: gt`${plural({ count: updates }, { one: part`${{ count: updates }} update`, other: part`${{ count: updates }} updates` })}`,
    });
  if (compactions > 0)
    words.push({
      key: "compaction",
      text:
        words.length > 0
          ? gt({ context: "inside a line of steps" })`context compacted`
          : gt({ context: "starts a line of steps" })`Context compacted`,
    });
  return words;
}

function StatusLineToggle({ line, children }: { line: StatusLine; children: ReactNode }) {
  const { onToggleStatusLine } = use(TimelineRowCtx);
  return (
    <button
      type="button"
      data-matter-status-line=""
      data-scroll-anchor-ignore
      aria-expanded={line.expanded}
      onClick={() => {
        noteWorkGroupToggle(line.expanded);
        onToggleStatusLine(line);
      }}
    >
      <span>{children}</span>
      <ChevronRightIcon aria-hidden className="size-3.5 shrink-0" />
    </button>
  );
}

export function StatusLineTimelineRow({
  row,
}: {
  row: Extract<MessagesTimelineRow, { kind: "status-line" }>;
}) {
  const words = useStatusLineWords(row.members);
  return (
    <StatusLineToggle line={row}>
      {words.map(({ key, text, failed }, index) => (
        <Fragment key={key}>
          {index > 0 ? " · " : null}
          <span data-tone={failed ? "failed" : undefined}>{text}</span>
        </Fragment>
      ))}
    </StatusLineToggle>
  );
}

/** The live row, then the turn's settled steps waiting behind it. */
export function WithEarlierSteps({
  steps,
  children,
}: {
  steps: StatusLine | undefined;
  children: ReactNode;
}) {
  const gt = useGT();
  if (!steps) return children;
  const { failed, total: count } = statusLineTally(steps.members);
  return (
    <div data-matter-live-line="">
      {children}
      <StatusLineToggle line={steps}>
        {gt`${plural({ count }, { one: part`${{ count }} earlier step`, other: part`${{ count }} earlier steps` })}`}
        {failed > 0 ? (
          <>
            {" · "}
            <span data-tone="failed">
              {gt({ context: "steps of a running turn" })`${{ count: failed }} failed`}
            </span>
          </>
        ) : null}
      </StatusLineToggle>
    </div>
  );
}

/** Rows a line just showed land one after another, as an opened work group's do. */
export function useStatusLineCascade(lineIndex: number | undefined) {
  const cascade = useWorkGroupCascade();
  return cascade && lineIndex !== undefined
    ? { "data-matter-cascade": "", style: workGroupCascadeStyle(lineIndex) }
    : undefined;
}
