import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { isClaudeCodeDriver } from "@t3tools/contracts/matterClaudeCloudInstances";
import type {
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2RemoteTaskChild,
  OrchestrationV2Subagent,
} from "@t3tools/contracts/orchestrationV2";
import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";

import { formatSubagentDisplayTitle } from "../state/subagentDisplay.ts";
import { liveProgressPhrase } from "./liveActivitySummary.ts";

const ACTIVE_STATUSES = new Set(["pending", "running", "waiting"]);

export type MatterWhisperRowKind = OrchestrationV2PendingBackgroundTask["kind"];

export interface MatterWhisperRow {
  readonly key: string;
  readonly kind: MatterWhisperRowKind;
  readonly title: string;
  /** What it is doing now, as one plain line; null when unknown or it only restates the title. */
  readonly step: string | null;
  readonly status: "pending" | "running" | "waiting";
  readonly waitingForAccount?: boolean;
  readonly driver: ProviderDriverKind | null;
  readonly providerInstanceId: string | null;
  readonly childThreadId: ThreadId | null;
  readonly startedAtMs: number | null;
  /** What Stop interrupts: one subagent of its owning thread. */
  readonly stopTarget: {
    readonly threadId: ThreadId;
    readonly subagentId: OrchestrationV2Subagent["id"];
  } | null;
  /** A task delegated to a linked environment opens there, not here. */
  readonly remoteChild: OrchestrationV2RemoteTaskChild | null;
}

export type MatterWhisperSubagent = Pick<
  OrchestrationV2Subagent,
  | "id"
  | "threadId"
  | "runId"
  | "origin"
  | "driver"
  | "providerInstanceId"
  | "childThreadId"
  | "remoteChild"
  | "nativeTaskRef"
  | "title"
  | "status"
  | "startedAt"
  | "progress"
>;

/** Same rule the lineage panel uses: app-owned agents, and Claude tasks it can address by id. */
export function canStopMatterSubagent(agent: MatterWhisperSubagent): boolean {
  if (agent.startedAt === null || !ACTIVE_STATUSES.has(agent.status)) return false;
  if (agent.origin === "app_owned") return true;
  return (
    isClaudeCodeDriver(agent.driver) &&
    agent.runId !== null &&
    agent.nativeTaskRef?.strength === "strong" &&
    agent.nativeTaskRef.nativeId !== null
  );
}

function remoteChildKey(child: OrchestrationV2RemoteTaskChild): string {
  return `${child.environmentId}:${child.threadId}`;
}

/**
 * Everything still working under a thread: its running subagents and the background commands it
 * waits on. Newest first, so the row that just started sits at the top of the list.
 */
export function deriveMatterWhisperRows(input: {
  readonly childShells?: ReadonlyArray<{
    readonly id: ThreadId;
    readonly activityRunWaitingForAccount?: boolean | undefined;
  }>;
  readonly subagents: ReadonlyArray<MatterWhisperSubagent>;
  readonly backgroundTasks: ReadonlyArray<
    OrchestrationV2PendingBackgroundTask & {
      readonly remoteChild?: OrchestrationV2RemoteTaskChild | null;
    }
  >;
  readonly fallbackTitle: string;
}): ReadonlyArray<MatterWhisperRow> {
  const rows: MatterWhisperRow[] = [];
  const subagentIds = new Set<string>();
  const remoteChildKeys = new Set<string>();
  const childThreadIds = new Set<string>();
  const nativeIds = new Set<string>();
  for (const agent of input.subagents) {
    if (!ACTIVE_STATUSES.has(agent.status)) continue;
    subagentIds.add(agent.id);
    if (agent.remoteChild) remoteChildKeys.add(remoteChildKey(agent.remoteChild));
    if (agent.childThreadId !== null) childThreadIds.add(agent.childThreadId);
    if (agent.nativeTaskRef?.nativeId) nativeIds.add(agent.nativeTaskRef.nativeId);
    const title = formatSubagentDisplayTitle(agent.title?.trim() || input.fallbackTitle);
    rows.push({
      key: `subagent:${agent.id}`,
      kind: "subagent",
      title,
      step: liveProgressPhrase(agent.progress, title),
      status: agent.status as MatterWhisperRow["status"],
      driver: agent.driver,
      providerInstanceId: agent.providerInstanceId,
      childThreadId: agent.childThreadId,
      startedAtMs: agent.startedAt === null ? null : DateTime.toEpochMillis(agent.startedAt),
      stopTarget: canStopMatterSubagent(agent)
        ? { threadId: agent.threadId, subagentId: agent.id }
        : null,
      remoteChild: agent.remoteChild ?? null,
    });
  }
  for (const task of input.backgroundTasks) {
    if (subagentIds.has(task.taskId)) continue;
    if (task.remoteChild && remoteChildKeys.has(remoteChildKey(task.remoteChild))) continue;
    const childThreadId = task.kind === "subagent" ? (task.childThreadId ?? null) : null;
    if (childThreadId !== null && childThreadIds.has(childThreadId)) continue;
    const taskNativeId = task.nativeItemId ?? task.taskId;
    if (nativeIds.has(taskNativeId) || nativeIds.has(task.taskId)) continue;
    const description = task.description?.trim();
    rows.push({
      key: `task:${task.taskId}`,
      kind: task.kind,
      title:
        description === undefined || description.length === 0
          ? input.fallbackTitle
          : task.kind === "subagent"
            ? formatSubagentDisplayTitle(description)
            : matterCommandTitle(description),
      step: null,
      status: "running",
      driver: null,
      providerInstanceId:
        task.kind === "subagent" ? ((task.providerInstanceId as string | undefined) ?? null) : null,
      childThreadId,
      startedAtMs: null,
      stopTarget: null,
      remoteChild: null,
    });
  }
  const ordered = rows.sort((left, right) => (right.startedAtMs ?? 0) - (left.startedAtMs ?? 0));
  if (!input.childShells?.some((shell) => shell.activityRunWaitingForAccount)) return ordered;
  const queued = new Set(
    input.childShells
      .filter((shell) => shell.activityRunWaitingForAccount)
      .map((shell) => shell.id),
  );
  return ordered.map((row) =>
    row.remoteChild === null && row.childThreadId !== null && queued.has(row.childThreadId)
      ? { ...row, status: "pending", waitingForAccount: true, startedAtMs: null, step: null }
      : row,
  );
}

const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
const LAUNCHERS = new Set(["env", "nohup", "time", "exec"]);

/**
 * A background command as a short title: the program and its arguments, without leading
 * environment variables, launcher wrappers (`mise exec node@26 --`, `npx`), tool paths
 * (`node_modules/.bin/vp` → `vp`), a leading `cd`, redirections, pipes or chained commands.
 */
export function matterCommandTitle(command: string): string {
  const firstLine =
    command
      .replace(/\\\r?\n\s*/g, " ")
      .trim()
      .split("\n")[0]
      ?.trim() ?? "";
  const commands = firstLine.split(/\s*(?:&&|\|\||;|\|)\s*/);
  const firstCommand =
    commands.find((part) => !/^(?:cd|export|source|\.)\s/.test(part)) ?? commands[0] ?? firstLine;
  let words = firstCommand.split(/\s+/).filter((word) => word.length > 0);
  const redirect = words.findIndex((word) => /^\d*(?:>>?|<|&>)/.test(word));
  if (redirect >= 0) words = words.slice(0, redirect);
  for (;;) {
    const head = words[0];
    if (head === undefined) break;
    if (ENV_ASSIGNMENT.test(head) || LAUNCHERS.has(head)) {
      words = words.slice(1);
    } else if (head === "mise" && words[1] === "exec") {
      const dashes = words.indexOf("--");
      words = dashes >= 0 ? words.slice(dashes + 1) : words.slice(2);
    } else if (head === "npx" || head === "pnpx" || head === "bunx") {
      words = words.slice(1);
    } else {
      break;
    }
  }
  if (words[0] !== undefined && words[0].includes("/") && words.length > 1) {
    words = [words[0].slice(words[0].lastIndexOf("/") + 1), ...words.slice(1)];
  }
  const title = words.join(" ");
  return title.length > 0 ? title : firstLine;
}

const FINISHED_STATUSES = new Set(["completed", "failed", "cancelled", "interrupted", "idle"]);

/** Subagents this thread already finished with: desktop's Previous agents, mobile's Agents row. */
export function countMatterPreviousAgents(
  subagents: ReadonlyArray<Pick<OrchestrationV2Subagent, "status">>,
): number {
  return subagents.filter((agent) => FINISHED_STATUSES.has(agent.status)).length;
}

/** The longest-running row's start, for the pill's one timer. */
export function oldestMatterWhisperStart(
  rows: ReadonlyArray<Pick<MatterWhisperRow, "startedAtMs">>,
): number | null {
  let oldest: number | null = null;
  for (const row of rows) {
    if (row.startedAtMs !== null && (oldest === null || row.startedAtMs < oldest)) {
      oldest = row.startedAtMs;
    }
  }
  return oldest;
}

/** The turn's clock: since when it counts, and whether the turn is over. */
export interface MatterWhisperTurnClock {
  readonly startedAt: string | null;
  readonly over: boolean;
}

/**
 * Since when a pill over a turn's status counts: the turn's own start, so the two say one time. Once
 * the turn is over, an agent that began before it (it was woken by its agents) keeps the longer count.
 */
export function matterWhisperTurnClock(
  clock: MatterWhisperTurnClock,
  agents: ReadonlyArray<Pick<MatterWhisperRow, "startedAtMs">>,
): string | null {
  const { startedAt, over } = clock;
  if (startedAt !== null && !over) return startedAt;
  const oldest = oldestMatterWhisperStart(agents);
  if (oldest === null || (startedAt !== null && Date.parse(startedAt) <= oldest)) return startedAt;
  return DateTime.formatIso(DateTime.makeUnsafe(oldest));
}

const MATTER_WHISPER_MAX_AVATARS = 3;

/**
 * The stacked avatars, oldest first in z-order: each overlaps the one after it, so the earlier
 * avatar draws on top and its status dot (top right) is never covered.
 */
export function stackMatterWhisperAvatars(
  rows: ReadonlyArray<MatterWhisperRow>,
  max = MATTER_WHISPER_MAX_AVATARS,
): ReadonlyArray<{ readonly row: MatterWhisperRow; readonly zIndex: number }> {
  const shown = rows.slice(0, max);
  return shown.map((row, index) => ({ row, zIndex: shown.length - index }));
}

/** The pill's avatars name who is working, not how many: one per agent kind. */
export function uniqueMatterWhisperAgents(
  rows: ReadonlyArray<MatterWhisperRow>,
  agentOf: (row: MatterWhisperRow) => string,
): ReadonlyArray<MatterWhisperRow> {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const agent = agentOf(row);
    if (seen.has(agent)) return false;
    seen.add(agent);
    return true;
  });
}

/**
 * One mark per provider at work. A task on a linked machine runs a provider instance of that
 * machine and its own driver is only a "remote" label, so until `providersOf` has that machine's
 * list its driver stays null and the client draws a neutral glyph.
 */
export function matterWhisperAgentMarks<
  Provider extends { readonly instanceId: string; readonly driver: ProviderDriverKind },
>(
  rows: ReadonlyArray<MatterWhisperRow>,
  providersOf: (row: MatterWhisperRow) => ReadonlyArray<Provider> | undefined,
  max = MATTER_WHISPER_MAX_AVATARS,
) {
  const markOf = (row: MatterWhisperRow) => {
    const provider = providersOf(row)?.find((entry) => entry.instanceId === row.providerInstanceId);
    const driver = provider?.driver ?? (row.remoteChild === null ? row.driver : null);
    return { row, provider, driver };
  };
  return uniqueMatterWhisperAgents(rows, (row) => markOf(row).driver ?? "agent")
    .slice(0, max)
    .map(markOf);
}

export function isMatterWhisperActive(input: {
  readonly rowCount: number;
  readonly serverCount: number;
  readonly runningAutomationCount: number;
}): boolean {
  return input.rowCount > 0 || input.serverCount > 0 || input.runningAutomationCount > 0;
}

export type MatterWhisperSegmentKind = "agents" | "commands" | "servers" | "automations";

export interface MatterWhisperSegments {
  readonly agents: ReadonlyArray<MatterWhisperRow>;
  readonly commands: ReadonlyArray<MatterWhisperRow>;
  readonly serverCount: number;
  readonly runningAutomationCount: number;
  /** What the pill shows, in order; empty when nothing runs, which hides the pill. */
  readonly segments: ReadonlyArray<MatterWhisperSegmentKind>;
}

/**
 * The phone's pill splits the desktop pill's one popover into tappable segments, each opening its
 * own native sheet: running agents, background commands, servers and running automations.
 */
export function deriveMatterWhisperSegments(input: {
  readonly rows: ReadonlyArray<MatterWhisperRow>;
  readonly serverCount: number;
  readonly runningAutomationCount: number;
}): MatterWhisperSegments {
  const agents = input.rows.filter((row) => row.kind === "subagent");
  const commands = input.rows.filter((row) => row.kind !== "subagent");
  const segments: MatterWhisperSegmentKind[] = [];
  if (agents.length > 0) segments.push("agents");
  if (commands.length > 0) segments.push("commands");
  if (input.serverCount > 0) segments.push("servers");
  if (input.runningAutomationCount > 0) segments.push("automations");
  return {
    agents,
    commands,
    serverCount: input.serverCount,
    runningAutomationCount: input.runningAutomationCount,
    segments,
  };
}
