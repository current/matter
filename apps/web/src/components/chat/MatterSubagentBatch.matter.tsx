import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { matterSubagentBatchNames } from "@t3tools/client-runtime/matter/subagent-rows";
import {
  formatSubagentDisplayTitle,
  summarizeSubagentStatuses,
} from "@t3tools/client-runtime/state/subagent-display";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { part, plural, useGT, useMessages } from "gt-react";
import { memo, use, useRef, useState } from "react";

import { attachPresenceMotion, useMatterPresence } from "../../lib/matterPresence";
import { environmentThreadDetails } from "../../state/threads";
import { formatShortTimestamp } from "../../timestampFormat";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { AgentElapsed } from "./AgentElapsed";
import {
  batchOpensFromRest,
  endBatchMotion,
  MatterSubagentGroupHeader,
} from "./MatterSubagentRows.matter";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";
import { V2LifecycleRow } from "./V2LifecycleRow";
import { WorkLogBlock } from "./WorkLog";

function batchTiming(
  agents: ReadonlyArray<{
    status: OrchestrationV2TurnItem["status"];
    startedAt: DateTime.Utc | null;
    completedAt: DateTime.Utc | null;
  }>,
) {
  let startMs: number | null = null;
  let endMs: number | null = null;
  let endUnknown = false;
  for (const agent of agents) {
    if (agent.startedAt) {
      const ms = DateTime.toEpochMillis(agent.startedAt);
      startMs = startMs === null ? ms : Math.min(startMs, ms);
    }
    if (agent.completedAt) {
      const ms = DateTime.toEpochMillis(agent.completedAt);
      endMs = endMs === null ? ms : Math.max(endMs, ms);
    } else {
      endUnknown = true;
    }
  }
  const live = agents.some(
    ({ status }) => status === "pending" || status === "running" || status === "waiting",
  );
  return {
    status: live ? ("running" as const) : ("completed" as const),
    startedAt: startMs === null ? null : new Date(startMs).toISOString(),
    completedAt: live || endUnknown || endMs === null ? null : new Date(endMs).toISOString(),
  };
}

/** A parallel batch as one calm work row ("2 subagents · Name 1, Name 2 >  Started 12:02 PM") that opens to its children. */
export const MatterSubagentBatch = memo(function MatterSubagentBatch({
  row,
}: {
  row: Extract<TimelineRow, { kind: "event" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const fallbackTitle = gt`Subagent`;
  const groupId = `subagent-group:${row.id}`;
  const [expanded, setExpanded] = useState(() =>
    ctx.workGroupViewState.expandedEntries.has(groupId),
  );
  const [motion, setMotion] = useState<"opening" | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const members = (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
    item.type === "subagent" ? [item] : [],
  );
  const liveAgents = useAtomValue(
    environmentThreadDetails.threadOutlineAtom(
      scopeThreadRef(ctx.activeThreadEnvironmentId, row.projectedItem.item.threadId),
    ),
    (thread) => thread?.projection.subagents,
  );
  const agents = members.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    return {
      item,
      title: formatSubagentDisplayTitle(live?.title ?? item.title ?? fallbackTitle),
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
    };
  });
  const needYou = members.filter(
    (item) => item.childThreadId && ctx.subagentRequests?.has(item.childThreadId),
  ).length;
  const needYouLabel =
    needYou > 0
      ? gt`${plural(
          { count: needYou },
          {
            one: part`${{ count: needYou }} needs you`,
            other: part`${{ count: needYou }} need you`,
          },
        )}`
      : null;
  const statusSummary = summarizeSubagentStatuses(
    agents.map(({ status }) => status),
    m,
  );
  const ariaDescription = [needYouLabel, statusSummary].filter(Boolean).join(" · ");
  const label = gt`${plural(
    { count: members.length },
    {
      one: part`${{ count: members.length }} subagent`,
      other: part`${{ count: members.length }} subagents`,
    },
  )}`;
  const namesPreview = matterSubagentBatchNames(
    agents.map(({ title }) => title),
    { fallbackTitle },
  );
  const timing = batchTiming(agents);
  const startedIso = timing.startedAt ?? row.createdAt;
  const startedTimestamp = startedIso
    ? formatShortTimestamp(startedIso, ctx.timestampFormat)
    : null;
  const toggleExpanded = (open: boolean) => {
    if (open) ctx.workGroupViewState.expandedEntries.add(groupId);
    else ctx.workGroupViewState.expandedEntries.delete(groupId);
    if (open && batchOpensFromRest(panelRef.current)) setMotion("opening");
    setExpanded(open);
  };
  return (
    <WorkLogBlock continues>
      <Collapsible
        open={expanded}
        onOpenChange={toggleExpanded}
        data-subagent-group
        data-matter-batch-motion={motion ?? undefined}
      >
        <CollapsibleTrigger aria-label={label} aria-description={ariaDescription}>
          <MatterSubagentGroupHeader
            environmentId={ctx.activeThreadEnvironmentId}
            agents={agents}
            label={label}
            namesPreview={namesPreview}
            expanded={expanded}
            needYou={needYou}
            startedTimestamp={startedTimestamp}
            elapsed={
              timing.status === "completed" ? (
                <AgentElapsed environmentId={ctx.activeThreadEnvironmentId} agent={timing} />
              ) : null
            }
          />
        </CollapsibleTrigger>
        <CollapsiblePanel
          ref={panelRef}
          onTransitionEnd={(event) => endBatchMotion(event, () => setMotion(null))}
          onTransitionCancel={(event) => endBatchMotion(event, () => setMotion(null))}
        >
          <MatterSubagentBatchList members={members} />
        </CollapsiblePanel>
      </Collapsible>
    </WorkLogBlock>
  );
});

function MatterSubagentBatchList({
  members,
}: {
  readonly members: ReadonlyArray<Extract<OrchestrationV2TurnItem, { type: "subagent" }>>;
}) {
  const ctx = use(TimelineRowCtx);
  const presence = useMatterPresence(members, (item) => item.id);
  return (
    <div data-matter-subagent-list>
      {presence.entries.map(({ key, item, phase }) => {
        const leaving = phase === "exit";
        return (
          <div
            key={key}
            ref={(element) =>
              attachPresenceMotion(
                element,
                phase === "enter" ? "open" : leaving ? "close" : null,
                phase === "enter" ? "matter-sub-row-open" : "matter-sub-row-close",
                phase === "enter" || leaving
                  ? () => (leaving ? presence.exited(key) : presence.entered(key))
                  : undefined,
                { endName: phase === "enter" ? "matter-sub-enter-done" : "matter-sub-row-close" },
              )
            }
            data-matter-subagent-item
            data-presence={phase === "steady" ? undefined : phase}
            inert={leaving || undefined}
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget) return;
              if (phase === "enter" && event.animationName === "matter-sub-enter-done") {
                presence.entered(key);
              } else if (leaving && event.animationName === "matter-sub-row-close") {
                presence.exited(key);
              }
            }}
          >
            <V2LifecycleRow
              environmentId={ctx.activeThreadEnvironmentId}
              item={item}
              inBatch
              runs={ctx.runs}
              onOpenThread={ctx.onOpenThread}
            />
          </div>
        );
      })}
    </div>
  );
}
