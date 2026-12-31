import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  deriveMatterTurnSummaries,
  type MatterTurnSummary,
} from "@t3tools/client-runtime/matter/turn-summary";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { part, plural, useGT, useMessages } from "gt-react";
import { createContext, use, useState, type ReactNode } from "react";

import { useDiffPanelStore } from "../../diffPanelStore";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { formatContextWindowTokens } from "../../lib/contextWindow";
import { useMatterTurnSummarySetting } from "../../matterTurnSummary";
import { useRightPanelStore } from "../../rightPanelStore";
import { useQuietThreadProjection } from "../../state/entities";
import type { TurnDiffSummary } from "../../types";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { MatterBotChatPresentationCtx } from "../bots/matter/chat/botChatPresentation";
import { DiffStatLabel } from "./DiffStatLabel";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

type Summaries = ReadonlyMap<RunId, MatterTurnSummary>;

const TurnSummariesCtx = createContext<Summaries | null>(null);

/** The turns "Worked for" already times, with the background wake runs that continue them. */
function timedRunIds(rows: ReadonlyArray<MessagesTimelineRow>): ReadonlySet<RunId> {
  const timed = new Set<RunId>();
  let promptRunId: RunId | null = null;
  let underFold = false;
  for (const row of rows) {
    if (row.kind === "turn-fold") underFold = true;
    if (row.kind !== "message") continue;
    const runId = row.message.runId ?? null;
    if (row.message.role === "user") {
      // A steer stays in its turn.
      if (runId === null || runId !== promptRunId) underFold = false;
      promptRunId = runId;
    } else if (underFold && runId !== null) timed.add(runId);
  }
  return timed;
}

/** Keeps the last map while it reads the same, so a running turn never redraws finished ones. */
function createSummariesHolder() {
  let held: Summaries = new Map();
  let heldKey = "[]";
  return (next: Summaries) => {
    const key = JSON.stringify([...next]);
    if (key !== heldKey) {
      held = next;
      heldKey = key;
    }
    return held;
  };
}

interface ProviderProps {
  readonly threadRef: ScopedThreadRef | null;
  readonly rows: ReadonlyArray<MessagesTimelineRow>;
  readonly checkpoints: ReadonlyArray<TurnDiffSummary>;
  readonly children: ReactNode;
}

function TurnSummariesProvider({ threadRef, rows, checkpoints, children }: ProviderProps) {
  const [hold] = useState(createSummariesHolder);
  const projection = useQuietThreadProjection(threadRef)?.projection;
  const summaries = projection
    ? deriveMatterTurnSummaries({
        runs: projection.runs,
        attempts: projection.attempts,
        providerTurns: projection.providerTurns,
        checkpoints,
        timedRunIds: timedRunIds(rows),
      })
    : new Map<RunId, MatterTurnSummary>();
  return <TurnSummariesCtx value={hold(summaries)}>{children}</TurnSummariesCtx>;
}

export function MatterTurnSummaryProvider(props: ProviderProps) {
  const { enabled } = useMatterTurnSummarySetting();
  const botChat = use(MatterBotChatPresentationCtx) !== null;
  const shown = enabled && !botChat && import.meta.env.MODE !== "test";
  return <TurnSummariesProvider {...props} threadRef={shown ? props.threadRef : null} />;
}

/** `3 files +42 -8 · 38k tokens` on the reply's own action line, whose height is always there. */
export function MatterTurnSummaryLine({
  threadRef,
  runId,
}: {
  readonly threadRef: ScopedThreadRef | null;
  readonly runId: RunId | null | undefined;
}) {
  const summary = use(TurnSummariesCtx)?.get(runId as RunId);
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  if (!summary || !threadRef || !runId) return null;
  const { changes, tokens, durationMs } = summary;
  const count = (value: number) => formatContextWindowTokens(value, locale);
  return (
    <span data-matter-turn-summary="">
      {changes ? (
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              onClick={() => {
                useDiffPanelStore.getState().selectTurn(threadRef, runId);
                useRightPanelStore.getState().open(threadRef, "diff");
              }}
            />
          }
          label={gt`See what this turn changed`}
        >
          {gt`${plural(
            { count: changes.files },
            { one: "1 file", other: part`${{ count: changes.files }} files` },
          )}`}
          <DiffStatLabel
            layout="inline"
            additions={changes.additions}
            deletions={changes.deletions}
          />
        </SharedTooltipTrigger>
      ) : null}
      {durationMs !== null ? <span>{formatDuration(durationMs, m)}</span> : null}
      {tokens ? (
        <SharedTooltipTrigger
          render={<span />}
          label={
            tokens.cached > 0
              ? gt`${{ input: count(tokens.input) }} new input, ${{ output: count(tokens.output) }} output. ${{ cached: count(tokens.cached) }} read from cache is not counted.`
              : gt`${{ input: count(tokens.input) }} input, ${{ output: count(tokens.output) }} output`
          }
        >
          {gt`${{ tokens: count(tokens.total) }} tokens`}
        </SharedTooltipTrigger>
      ) : null}
    </span>
  );
}
