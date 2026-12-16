import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type {
  MatterThreadItem,
  MatterTimelineRowState,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

/** A chat's latest finished reply, as one line, and the run it ended. */
export interface LatestReply {
  readonly runId: string;
  readonly text: string;
}

/**
 * What a sidebar row says under its title, as Messages shows a conversation's last message: the
 * latest reply when this device has read it, or what the chat waits on or is doing. With neither,
 * the row has no second line and its leading mark carries the state.
 */
export type ChatPreview =
  | { readonly kind: "reply"; readonly text: string }
  | { readonly kind: "approval" }
  | { readonly kind: "question" }
  | { readonly kind: "guest" }
  | { readonly kind: "subagent" }
  | { readonly kind: "decision"; readonly count: number }
  | { readonly kind: "limited" }
  | { readonly kind: "plan" }
  | { readonly kind: "failed"; readonly error: string | null }
  | {
      readonly kind: "waiting";
      readonly subagents: number;
      readonly commands: number;
      readonly other: number;
    }
  | { readonly kind: "starting"; readonly subagents?: number }
  | { readonly kind: "queued"; readonly subagents?: number }
  | { readonly kind: "finishing"; readonly subagents?: number }
  | { readonly kind: "responding"; readonly provider: string | null; readonly subagents?: number }
  | { readonly kind: "none" };

export type ChatPreviewShell = Pick<
  EnvironmentThreadShell,
  | "latestRun"
  | "runtime"
  | "hasActionableProposedPlan"
  | "pendingBackgroundTasks"
  | "blockedOnThreadWait"
  | "runningSubagentCount"
>;

const REPLY_CHARS = 160;
const ERROR_CHARS = 140;

/** An error's first non-empty line, capped. */
export function errorFirstLine(error: string | null | undefined): string | null {
  const line = error
    ?.split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (!line) return null;
  return line.length <= ERROR_CHARS ? line : `${line.slice(0, ERROR_CHARS - 1).trimEnd()}…`;
}

/**
 * Live subagents reported by a thread's shell: prefers the server's `runningSubagentCount` (which
 * stays accurate even during active parent runs when `pendingBackgroundTasks` is empty), falling
 * back to pending background subagent tasks when older servers omit the field.
 */
export function shellRunningSubagentCount(shell: ChatPreviewShell | undefined): number {
  if (!shell) return 0;
  if (typeof shell.runningSubagentCount === "number") {
    return Math.max(0, shell.runningSubagentCount);
  }
  let count = 0;
  for (const task of shell.pendingBackgroundTasks ?? []) {
    if (task.kind === "subagent") count += 1;
  }
  return count;
}

function liveSubagents(shell: ChatPreviewShell | undefined, workingSubagents?: number): number {
  const fromShell = shellRunningSubagentCount(shell);
  return workingSubagents === undefined ? fromShell : Math.max(workingSubagents, fromShell);
}

function waiting(shell: ChatPreviewShell | undefined, workingSubagents?: number): ChatPreview {
  let commands = 0;
  let other = 0;
  for (const task of shell?.pendingBackgroundTasks ?? []) {
    if (task.kind === "subagent") continue;
    if (task.kind === "command") commands += 1;
    else other += 1;
  }
  return { kind: "waiting", subagents: liveSubagents(shell, workingSubagents), commands, other };
}

export function chatPreview(input: {
  readonly state: MatterTimelineRowState;
  readonly item: Pick<MatterThreadItem, "providerName">;
  readonly shell: ChatPreviewShell | undefined;
  /** The latest reply this device read, kept only while it ended the chat's latest run. */
  readonly reply: LatestReply | null;
  /** Live working subagents reconciled across shell + child threads; defaults to the shell's count. */
  readonly workingSubagents?: number;
}): ChatPreview {
  const { state, shell } = input;
  switch (state.tone) {
    case "needs":
      switch (state.kind) {
        case "approval":
          return { kind: "approval" };
        case "input":
          return { kind: "question" };
        case "request":
          return { kind: "guest" };
        case "subagent":
          return { kind: "subagent" };
        case "limited":
          return { kind: "limited" };
        case "decision":
          return { kind: "decision", count: state.count ?? 1 };
      }
      break;
    case "background":
      return waiting(shell, input.workingSubagents);
    case "running": {
      const runtime = shell?.runtime?.status;
      if (shell?.blockedOnThreadWait === true || runtime === "waiting") {
        return waiting(shell, input.workingSubagents);
      }
      const subagents = liveSubagents(shell, input.workingSubagents);
      const live = subagents > 0 ? { subagents } : {};
      if (runtime === "queued") return { kind: "queued", ...live };
      if (runtime === "preparing" || runtime === "starting") return { kind: "starting", ...live };
      if (shell?.latestRun?.turnEnded === true) return { kind: "finishing", ...live };
      return { kind: "responding", provider: input.item.providerName, ...live };
    }
    case "failed":
    case "idle":
      break;
  }
  // A failure already opened files as idle, yet the chat still ended on it.
  const failed =
    state.tone === "failed" ||
    shell?.latestRun?.status === "failed" ||
    shell?.runtime?.status === "failed";
  if (failed) {
    if (shell?.runtime?.lastErrorClass === "usage_limit") return { kind: "limited" };
    return { kind: "failed", error: errorFirstLine(shell?.runtime?.lastError) };
  }
  if (shell?.hasActionableProposedPlan) return { kind: "plan" };
  // Shells carry no message bodies (thread detail owns them), so only a reply this device read
  // in the chat itself can show.
  const run = shell?.latestRun ?? null;
  if (input.reply !== null && run !== null && input.reply.runId === run.runId) {
    return { kind: "reply", text: input.reply.text };
  }
  return { kind: "none" };
}

/**
 * The newest finished answer in a chat's loaded turn items, as one plain line. Commentary and
 * messages a provider sent mid-turn are not the answer; streamed text is not finished.
 */
export function latestReplyFrom(
  rows: ReadonlyArray<{ readonly item: OrchestrationV2TurnItem }>,
): LatestReply | null {
  for (let index = rows.length - 1; index >= 0; index--) {
    const item = rows[index]!.item;
    if (item.type !== "assistant_message" || item.runId === null) continue;
    if (item.streaming || item.phase === "commentary" || item.delivery === "async") continue;
    const text = extractReplyExcerpt(item.text, REPLY_CHARS);
    if (text.length === 0) continue;
    return { runId: item.runId, text };
  }
  return null;
}

/** Where the time on a row's trailing edge falls, as Messages dates a conversation. */
export type ChatRowTime =
  | { readonly kind: "time"; readonly ms: number }
  | { readonly kind: "yesterday" }
  | { readonly kind: "weekday"; readonly ms: number }
  | { readonly kind: "date"; readonly ms: number };

function startOfDay(ms: number, daysBack = 0): number {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - daysBack);
  return date.getTime();
}

/** Today's time, then Yesterday, then the weekday within the week, then the date. */
export function chatRowTime(iso: string, nowMs: number): ChatRowTime | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  if (ms >= startOfDay(nowMs)) return { kind: "time", ms };
  if (ms >= startOfDay(nowMs, 1)) return { kind: "yesterday" };
  if (ms >= startOfDay(nowMs, 6)) return { kind: "weekday", ms };
  return { kind: "date", ms };
}
