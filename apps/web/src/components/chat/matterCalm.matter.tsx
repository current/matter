// Throwaway prototype behind html[data-calm="a"|"b"]: calmer status rows. A is matter/calm-status.css
// alone. B also folds neighbouring status rows here, after the timeline has decided its own rows.
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { Fragment, useSyncExternalStore } from "react";

import { matterTimelineGapClass } from "./matterTimelineGap.matter";
import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

type CalmFoldRow = Extract<MessagesTimelineRow, { kind: "calm-fold" }>;
type WorkingRow = Extract<MessagesTimelineRow, { kind: "working" }>;
type CalmPart = CalmFoldRow["parts"][number];

const subscribe = (changed: () => void) => {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributeFilter: ["data-calm"] });
  return () => observer.disconnect();
};
export const useCalmFolds = () =>
  useSyncExternalStore(subscribe, () => document.documentElement.dataset.calm === "b");

const isNotice = (row: MessagesTimelineRow) =>
  row.kind === "work" &&
  row.groupedEntries.length > 0 &&
  row.groupedEntries.every((entry) => entry.itemType === "notification");

/** A settled row that only reports status. Live rows and anything waiting on the user are not. */
function isStatusRow(row: MessagesTimelineRow): boolean {
  switch (row.kind) {
    case "turn-fold":
    case "attempt-fold":
    case "work-toggle":
      return true;
    case "context-compaction":
      return !row.active;
    case "work":
      return isNotice(row);
    case "event": {
      const { item } = row.projectedItem;
      return (
        item.type === "subagent" &&
        row.subagents === undefined &&
        (item.status === "completed" || item.status === "failed" || item.status === "cancelled")
      );
    }
    default:
      return false;
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function describe(rows: ReadonlyArray<MessagesTimelineRow>): CalmPart[] {
  const turns: CalmPart[] = [];
  const others: CalmPart[] = [];
  const agents = { done: 0, failed: 0 };
  const commands = { done: 0, failed: 0 };
  let updates = 0;
  for (const row of rows) {
    if (row.kind === "turn-fold" || row.kind === "attempt-fold") turns.push({ text: row.label });
    else if (row.kind === "context-compaction")
      others.push(
        row.failed
          ? { text: row.label, tone: "failed" }
          : { text: (row.title ?? "context compacted").toLowerCase() },
      );
    else if (row.kind === "work-toggle")
      others.push({ text: row.summary, ...(row.hasFailure ? { tone: "failed" } : {}) });
    else if (row.kind === "event")
      agents[row.projectedItem.item.status === "failed" ? "failed" : "done"] += 1;
    else if (row.kind === "work") {
      for (const { projectedItem } of row.groupedEntries) {
        const item = projectedItem?.item;
        if (item?.type !== "notification") continue;
        const outcome = item.outcome === "failed" ? "failed" : "done";
        if (item.source.kind === "subagent" || item.source.kind === "delegated_task")
          agents[outcome] += 1;
        else if (item.source.kind === "command") commands[outcome] += 1;
        else updates += 1;
      }
    }
  }
  const tally: CalmPart[] = [];
  if (agents.failed > 0)
    tally.push({ text: `${count(agents.failed, "agent", "agents")} failed`, tone: "failed" });
  if (agents.done > 0) tally.push({ text: `${count(agents.done, "agent", "agents")} finished` });
  if (commands.failed > 0)
    tally.push({ text: `${count(commands.failed, "command", "commands")} failed`, tone: "failed" });
  if (commands.done > 0)
    tally.push({ text: `${count(commands.done, "command", "commands")} finished` });
  if (updates > 0) tally.push({ text: count(updates, "update", "updates") });
  return [...turns, ...tally, ...others];
}

export function foldCalmRows<R extends ReadonlyArray<MessagesTimelineRow>>(
  rows: R,
  expanded: ReadonlySet<string>,
): R {
  const next: MessagesTimelineRow[] = [];
  for (let index = 0; index < rows.length;) {
    let end = index;
    while (end < rows.length && isStatusRow(rows[end]!)) end += 1;
    const run = rows.slice(index, end);
    const following = rows[end];
    if (following?.kind === "working") {
      // The running turn's settled steps wait behind its live line.
      if (run.length > 0) {
        const id = `calm-steps:${run[0]!.id}`;
        const open = expanded.has(id);
        if (open) next.push(...run);
        next.push({ ...following, calm: { id, count: run.length, expanded: open } });
      } else next.push(following);
      index = end + 1;
      continue;
    }
    const first = run[0];
    if (first === undefined) {
      next.push(following!);
      index = end + 1;
      continue;
    }
    if (run.length === 1)
      next.push(first.kind === "turn-fold" ? { ...first, calmLone: true } : first);
    else {
      const id = `calm-fold:${first.id}`;
      const open = expanded.has(id);
      next.push({
        kind: "calm-fold",
        id,
        createdAt: first.createdAt ?? "",
        parts: describe(run),
        expanded: open,
        gapClass: matterTimelineGapClass(first, open ? first : following),
      });
      if (open) next.push(...run);
    }
    index = end;
  }
  return next as unknown as R;
}

const chevron = (expanded: boolean) => {
  const Chevron = expanded ? ChevronDownIcon : ChevronRightIcon;
  return <Chevron aria-hidden className="size-3.5 shrink-0" />;
};

export function CalmFoldTimelineRow({
  row,
  onToggle,
}: {
  row: CalmFoldRow;
  onToggle: (id: string) => void;
}) {
  return (
    <button
      type="button"
      data-calm-fold=""
      data-scroll-anchor-ignore
      aria-expanded={row.expanded}
      onClick={() => onToggle(row.id)}
    >
      <span>
        {row.parts.map((part, index) => (
          <Fragment key={part.text}>
            {index > 0 ? " · " : null}
            <span data-tone={part.tone}>{part.text}</span>
          </Fragment>
        ))}
      </span>
      {chevron(row.expanded)}
    </button>
  );
}

export function CalmEarlierSteps({
  calm,
  onToggle,
}: {
  calm: NonNullable<WorkingRow["calm"]>;
  onToggle: (id: string) => void;
}) {
  return (
    <button
      type="button"
      data-calm-steps=""
      data-scroll-anchor-ignore
      aria-expanded={calm.expanded}
      onClick={() => onToggle(calm.id)}
    >
      <span>{count(calm.count, "earlier step", "earlier steps")}</span>
      {chevron(calm.expanded)}
    </button>
  );
}
