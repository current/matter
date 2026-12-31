import {
  isActiveSubagentStatus,
  type RuntimeSubagent,
  type SubagentWorkflowGroup,
} from "@t3tools/client-runtime/state/subagentRuntime";
import type { ThreadSubagentOverviewRow } from "@t3tools/client-runtime/state/thread-subagents";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";

/** A row of the Agents sheet, in the order it stands. */
export type AgentsEntry =
  | {
      readonly kind: "section";
      readonly key: "running" | "finished";
      /** Agents under it at every level. */
      readonly count: number;
    }
  | {
      readonly kind: "agent";
      readonly key: string;
      readonly row: ThreadSubagentOverviewRow;
      readonly depth: number;
    }
  | {
      readonly kind: "workflow";
      readonly key: string;
      readonly row: ThreadSubagentOverviewRow;
      readonly group: SubagentWorkflowGroup;
      readonly depth: number;
      readonly done: number;
      readonly total: number;
      readonly open: boolean;
    }
  | {
      readonly kind: "phase";
      readonly key: string;
      /** Null for the workflow's agents outside any phase. */
      readonly title: string | null;
      readonly depth: number;
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly kind: "member";
      readonly key: string;
      readonly member: RuntimeSubagent;
      /** The workflow it runs in, whose provider it runs on. */
      readonly row: ThreadSubagentOverviewRow;
      readonly depth: number;
    };

const settled = (member: RuntimeSubagent) =>
  !isActiveSubagentStatus(member.status) && member.status !== "idle";

/**
 * The sheet's rows from the overview's, which come parent first with their depth. What runs, or has
 * anything running under it, stands first, as in the chat lists. A workflow opens on its phases
 * while it runs and folds once it is done, until the reader says otherwise (`folds`).
 */
export function agentsEntries(input: {
  readonly rows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly memberDescendants: ReadonlyMap<ThreadId, ReadonlyArray<ThreadSubagentOverviewRow>>;
  readonly folds: ReadonlyMap<string, boolean>;
}): ReadonlyArray<AgentsEntry> {
  const { rows, memberDescendants, folds } = input;
  const top = Math.min(...rows.map((row) => row.depth));
  const running: AgentsEntry[] = [];
  const finished: AgentsEntry[] = [];
  let section = running;

  const pushWorkflow = (
    row: ThreadSubagentOverviewRow,
    group: SubagentWorkflowGroup,
    depth: number,
  ) => {
    const phases = [
      ...group.phases.map((phase) => ({
        key: String(phase.index),
        title: phase.title,
        members: phase.members,
      })),
      ...(group.unphasedMembers.length > 0
        ? [{ key: "other", title: null, members: group.unphasedMembers }]
        : []),
    ];
    const members = phases.flatMap((phase) => phase.members);
    const open = folds.get(row.key) ?? row.subtreeActive;
    section.push({
      kind: "workflow",
      key: row.key,
      row,
      group,
      depth,
      done: members.filter(settled).length,
      total: members.length,
      open,
    });
    if (!open) return;
    for (const phase of phases) {
      // A lone list of agents needs no name over it.
      if (phases.length > 1 || phase.title !== null) {
        section.push({
          kind: "phase",
          key: `${row.key}:${phase.key}`,
          title: phase.title,
          depth: depth + 1,
          done: phase.members.filter(settled).length,
          total: phase.members.length,
        });
      }
      for (const member of phase.members) {
        section.push({
          kind: "member",
          key: `${row.key}:${member.id}`,
          member,
          row,
          depth: depth + 1,
        });
        const own = memberDescendants.get(member.childThreadId as ThreadId) ?? [];
        const first = Math.min(...own.map((each) => each.depth));
        for (const each of own) pushRow(each, depth + 2 + each.depth - first);
      }
    }
  };
  const pushRow = (row: ThreadSubagentOverviewRow, depth: number) => {
    if (row.workflowGroup !== null && row.subagent !== null) {
      pushWorkflow(row, row.workflowGroup, depth);
    } else section.push({ kind: "agent", key: row.key, row, depth });
  };

  for (const row of rows) {
    if (row.depth === top) section = row.subtreeActive ? running : finished;
    pushRow(row, row.depth - top);
  }
  const headed = (key: "running" | "finished", entries: ReadonlyArray<AgentsEntry>) => {
    const count = entries.filter(({ kind }) => kind === "agent" || kind === "workflow").length;
    return count === 0 ? [] : [{ kind: "section", key, count } as const, ...entries];
  };
  return [...headed("running", running), ...headed("finished", finished)];
}
