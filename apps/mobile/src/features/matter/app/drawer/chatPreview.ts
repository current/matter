import { extractReplyExcerpt } from "@t3tools/client-runtime/matter/message-reply";
import type {
  MatterThreadItem,
  MatterTimelineNeedsKind,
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
 * What a row's second line says, by the Mac Timeline's rule: the state in its word, a run's live
 * step in place of "Working" where the row reads one, and at rest the reply this device read.
 */
export type ChatPreview =
  | { readonly kind: "reply"; readonly text: string }
  | { readonly kind: "needs"; readonly needs: MatterTimelineNeedsKind; readonly count: number }
  | { readonly kind: "failed"; readonly error: string | null }
  | { readonly kind: "working" }
  | { readonly kind: "preparing"; readonly worktree: boolean }
  /** Its agent has sent nothing for this long. */
  | { readonly kind: "quiet"; readonly since: string }
  /** It resumes by itself once its background work ends. */
  | { readonly kind: "waiting" }
  | { readonly kind: "plan" }
  | { readonly kind: "none" };

export type ChatPreviewShell = Pick<
  EnvironmentThreadShell,
  | "latestRun"
  | "runtime"
  | "hasActionableProposedPlan"
  | "pendingBackgroundTasks"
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

export function chatPreview(input: {
  readonly state: MatterTimelineRowState;
  readonly item: Pick<MatterThreadItem, "preparing" | "preparingWorktree">;
  readonly shell: ChatPreviewShell | undefined;
  /** The latest reply this device read, kept only while it ended the chat's latest run. */
  readonly reply: LatestReply | null;
  /** How long a running chat's agent has sent nothing, once that is worth saying. */
  readonly quietFor?: string | null;
}): ChatPreview {
  const { state, shell, item, quietFor = null } = input;
  switch (state.tone) {
    case "needs":
      return { kind: "needs", needs: state.kind, count: state.count ?? 1 };
    case "background":
      return { kind: "waiting" };
    case "running":
      if (item.preparing === true) {
        return { kind: "preparing", worktree: item.preparingWorktree === true };
      }
      return quietFor === null ? { kind: "working" } : { kind: "quiet", since: quietFor };
    case "failed":
      return { kind: "failed", error: errorFirstLine(shell?.runtime?.lastError) };
    case "idle":
      break;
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
