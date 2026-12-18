import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { summarizeSubagentStatuses } from "@t3tools/client-runtime/state/subagent-display";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { part, plural, useGT, useMessages } from "gt-react";
import { memo, use, useState } from "react";

import { endWithoutAnimation, useMatterPresence } from "../../lib/matterPresence";
import { environmentThreadDetails } from "../../state/threads";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { AgentElapsed } from "./AgentElapsed";
import { MatterSubagentGroupHeader } from "./MatterSubagentRows.matter";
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

/** A parallel batch as one work row ("3 subagents · 2 running") that opens to its children. */
export const MatterSubagentBatch = memo(function MatterSubagentBatch({
  row,
}: {
  row: Extract<TimelineRow, { kind: "event" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const m = useMessages();
  const groupId = `subagent-group:${row.id}`;
  const [expanded, setExpanded] = useState(() =>
    ctx.workGroupViewState.expandedEntries.has(groupId),
  );
  const [motion, setMotion] = useState<"opening" | null>(null);
  const members = (row.subagents ?? [row.projectedItem]).flatMap(({ item }) =>
    item.type === "subagent" ? [item] : [],
  );
  const liveAgents = useAtomValue(
    environmentThreadDetails.threadAtom(
      scopeThreadRef(ctx.activeThreadEnvironmentId, row.projectedItem.item.threadId),
    ),
    (thread) => thread?.projection.subagents,
  );
  const agents = members.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    return {
      item,
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
    };
  });
  const needYou = members.filter(
    (item) => item.childThreadId && ctx.subagentRequests?.has(item.childThreadId),
  ).length;
  const label = gt`${plural(
    { count: members.length },
    {
      one: part`${{ count: members.length }} subagent`,
      other: part`${{ count: members.length }} subagents`,
    },
  )}`;
  const toggleExpanded = (open: boolean) => {
    ctx.onToggleWorkEntry(row.id);
    if (open) ctx.workGroupViewState.expandedEntries.add(groupId);
    else ctx.workGroupViewState.expandedEntries.delete(groupId);
    setMotion(open ? "opening" : null);
    setExpanded(open);
  };
  return (
    <WorkLogBlock continues={row.continuesWorkLog}>
      <Collapsible
        open={expanded}
        onOpenChange={toggleExpanded}
        data-subagent-group
        data-matter-batch-motion={motion ?? undefined}
      >
        <CollapsibleTrigger
          aria-label={label}
          aria-description={summarizeSubagentStatuses(
            agents.map(({ status }) => status),
            m,
          )}
        >
          <MatterSubagentGroupHeader
            environmentId={ctx.activeThreadEnvironmentId}
            agents={agents}
            label={label}
            needYou={needYou}
            elapsed={<AgentElapsed agent={batchTiming(agents)} />}
          />
        </CollapsibleTrigger>
        <CollapsiblePanel
          onTransitionEnd={(event) => {
            if (event.target === event.currentTarget && event.propertyName === "height") {
              setMotion(null);
            }
          }}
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
            ref={(element) => {
              if (phase === "enter") {
                endWithoutAnimation(element?.firstElementChild ?? null, "matter-sub-row-pop", () =>
                  presence.entered(key),
                );
              } else if (phase === "exit") {
                endWithoutAnimation(element, "matter-sub-row-close", () => presence.exited(key));
              }
            }}
            data-matter-subagent-item
            data-presence={phase === "steady" ? undefined : phase}
            inert={leaving || undefined}
            onAnimationEnd={(event) => {
              if (phase === "enter" && event.animationName === "matter-sub-row-pop") {
                presence.entered(key);
              } else if (
                phase === "exit" &&
                event.target === event.currentTarget &&
                event.animationName === "matter-sub-row-close"
              ) {
                presence.exited(key);
              }
            }}
          >
            <V2LifecycleRow
              environmentId={ctx.activeThreadEnvironmentId}
              item={item}
              runs={ctx.runs}
              onOpenThread={ctx.onOpenThread}
            />
          </div>
        );
      })}
    </div>
  );
}
