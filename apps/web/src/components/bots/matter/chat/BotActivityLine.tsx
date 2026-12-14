/* oxlint-disable shadcn/no-unknown-classes -- the `mbc-*` classes come from the fork stylesheet matter/bot-chat.css, which loads outside Tailwind. */
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { ChevronRightIcon, CircleAlertIcon, CircleCheckIcon, CircleDashedIcon } from "lucide-react";
import { part, plural, useGT, useMessages } from "gt-react";
import { use } from "react";

import type { TimelineRow } from "../../../chat/timelineRowContext";
import { MatterBotChatPresentationCtx } from "./botChatPresentation";
import { botRowInfo, type BotRunSummary } from "./botChatRows";
import { BotMessageAuthor } from "./BotMessageRow";

type GT = ReturnType<typeof useGT>;

/** The verbs a run's activity line reads, in the order a person would say them. */
function botRunPhrases(summary: BotRunSummary | undefined, gt: GT): string[] {
  if (!summary) return [];
  const { counts, hosts } = summary;
  const phrases: string[] = [];
  const count = (value: number | undefined) => value ?? 0;
  if (count(counts.email)) phrases.push(gt`worked on email`);
  if (count(counts.message)) phrases.push(gt`sent messages`);
  if (count(counts.memory)) phrases.push(gt`checked its memory`);
  if (count(counts.read)) {
    const n = count(counts.read);
    phrases.push(
      gt`${plural({ count: n }, { one: part`read ${{ count: n }} file`, other: part`read ${{ count: n }} files` })}`,
    );
  }
  if (count(counts["web-search"])) phrases.push(gt`searched the web`);
  if (count(counts["file-search"])) phrases.push(gt`searched files`);
  if (count(counts.browser)) {
    const [first, ...rest] = hosts;
    phrases.push(
      first === undefined
        ? gt`used the browser`
        : rest.length === 0
          ? gt`browsed ${{ host: first }}`
          : gt`browsed ${{ host: first }} and ${plural({ count: rest.length }, { one: part`${{ count: rest.length }} more site`, other: part`${{ count: rest.length }} more sites` })}`,
    );
  }
  if (count(counts.edit)) {
    const n = count(counts.edit);
    phrases.push(
      gt`${plural({ count: n }, { one: part`edited ${{ count: n }} file`, other: part`edited ${{ count: n }} files` })}`,
    );
  }
  if (count(counts.command)) {
    const n = count(counts.command);
    phrases.push(
      gt`${plural({ count: n }, { one: part`ran ${{ count: n }} command`, other: part`ran ${{ count: n }} commands` })}`,
    );
  }
  if (count(counts.helper)) {
    const n = count(counts.helper);
    phrases.push(
      gt`${plural({ count: n }, { one: part`asked ${{ count: n }} helper`, other: part`asked ${{ count: n }} helpers` })}`,
    );
  }
  if (count(counts.tool)) {
    const n = count(counts.tool);
    phrases.push(
      gt`${plural({ count: n }, { one: part`used ${{ count: n }} tool`, other: part`used ${{ count: n }} tools` })}`,
    );
  }
  return phrases;
}

function sentence(phrases: ReadonlyArray<string>) {
  const text = phrases.join(" · ");
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/**
 * A finished run in a bot chat: one line saying what the bot did, which opens the run's steps.
 * Draws upstream's turn fold (and the folds the bot chat adds for runs upstream leaves open).
 */
export function BotActivityLine({
  row,
  loading,
  error,
  onToggle,
}: {
  row: Extract<TimelineRow, { kind: "turn-fold" }>;
  loading: boolean;
  error: string | null | undefined;
  onToggle: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const presentation = use(MatterBotChatPresentationCtx);
  const info = botRowInfo(row);
  const summary = info?.summary;
  const phrases = botRunPhrases(summary, gt);
  const durationMs =
    summary?.startedAt && summary.endedAt
      ? Date.parse(summary.endedAt) - Date.parse(summary.startedAt)
      : null;
  const duration =
    durationMs !== null && durationMs >= 1_000 ? formatDuration(durationMs, m) : null;
  const failed = summary?.failed === true;
  const label =
    phrases.length > 0
      ? sentence(phrases)
      : info?.live
        ? gt({ context: "bot run" })`Working`
        : row.label || gt({ context: "bot run" })`Worked`;
  const toggle = () => {
    if (info?.synthetic) presentation?.toggleSteps(info.segmentKey);
    else onToggle();
  };
  return (
    <div
      className="mbc-activity"
      data-matter-bot-activity={failed ? "failed" : info?.live ? "live" : ""}
    >
      <BotMessageAuthor row={row} />
      <button
        type="button"
        className="mbc-activity-line"
        aria-expanded={row.expanded}
        aria-busy={loading}
        data-scroll-anchor-ignore
        onClick={toggle}
      >
        {failed ? (
          <CircleAlertIcon aria-hidden="true" className="mbc-activity-glyph" />
        ) : info?.live ? (
          <CircleDashedIcon aria-hidden="true" className="mbc-activity-glyph" />
        ) : (
          <CircleCheckIcon aria-hidden="true" className="mbc-activity-glyph" />
        )}
        <span className="mbc-activity-text">
          {label}
          {error ? <span className="mbc-activity-error"> · {error}</span> : null}
        </span>
        {/* Outside the clipped words, so a narrow line keeps how long the run took. */}
        {duration && phrases.length > 0 && !info?.live ? (
          <span className="mbc-activity-duration">· {duration}</span>
        ) : null}
        <span className="mbc-activity-steps">
          {row.expanded ? gt`Hide steps` : gt`Show steps`}
          <ChevronRightIcon aria-hidden="true" className="mbc-activity-chevron" />
        </span>
      </button>
    </div>
  );
}
