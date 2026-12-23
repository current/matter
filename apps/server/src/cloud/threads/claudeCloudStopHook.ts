import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";

import { isOwnCommitCommand } from "../claudeCloudControl.ts";
import type { ClaudeCloudEvent } from "./claudeCloudThreadBackend.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const blocksOf = (event: ClaudeCloudEvent): ReadonlyArray<Record<string, unknown>> => {
  const content = isRecord(event.message) ? event.message.content : undefined;
  return Array.isArray(content) ? content.filter(isRecord) : [];
};

const textOf = (event: ClaudeCloudEvent): string =>
  blocksOf(event)
    .flatMap((block) => (block.type === "text" ? [String(block.text)] : []))
    .join("\n\n")
    .trim();

const LOOKING_TOOLS: ReadonlySet<string> = new Set(["Read", "Glob", "Grep", "WrapUp"]);
/** Marks a notice that only informs, so the thread shows it without a warning's color. */
const QUIET_NOTICE = "claude_cloud_quiet";
export const claudeCloudNoticeLevel = (message: object): { readonly level?: "info" } =>
  Reflect.get(message, "tag") === QUIET_NOTICE ? { level: "info" } : {};

const GOAL_SET = "Goal set: ";
const MAX_REASON_CHARS = 300;

const isStopHook = (event: ClaudeCloudEvent): boolean =>
  event.type === "user" && isRecord(event.hook_feedback) && event.hook_feedback.event === "Stop";

const firstParagraph = (text: string): string => {
  const [paragraph = ""] = text.split(/\n\s*\n/);
  const line = paragraph
    .replaceAll(/`|\*\*/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();
  return line.length <= MAX_REASON_CHARS
    ? line
    : `${line.slice(0, MAX_REASON_CHARS - 1).trimEnd()}…`;
};

export interface ClaudeCloudStopHookState {
  /** The hook event the session is answering, or null. */
  readonly id: string | null;
  readonly answer: string | null;
  readonly goal: string | null;
}

/**
 * A cloud machine's Stop hook sends Claude back to commit and push what a turn left behind. The
 * reply before it stays the turn's answer, and what the hook causes is told in one notice. Once
 * Claude does anything else there, or a goal's own hook is what sent it on, the turn simply goes
 * on and everything shows.
 */
export const makeClaudeCloudStopHook = (left?: ClaudeCloudStopHookState) => {
  let id = left?.id ?? null;
  let answer = left?.answer ?? null;
  let goal = left?.goal ?? null;
  let held: Array<SDKMessage> = [];
  let said = "";
  const calls = new Map<string, string>();
  let committed = false;
  let pushed = false;

  const reset = () => {
    id = null;
    held = [];
    said = "";
    calls.clear();
    committed = false;
    pushed = false;
  };

  const release = (): Array<SDKMessage> => {
    const messages = held;
    reset();
    return messages;
  };

  const outcome = (branch: string | null): string | null => {
    const place = branch ?? "its branch";
    if (pushed) return committed ? `Committed and pushed to ${place}` : `Pushed to ${place}`;
    const reason = firstParagraph(said);
    return reason === "" ? null : reason;
  };

  const notice = (branch: string | null, sessionId: string): Array<SDKMessage> => {
    const content = outcome(branch);
    return content === null
      ? []
      : [
          {
            type: "system",
            subtype: "informational",
            level: "notice",
            tag: QUIET_NOTICE,
            content,
            uuid: id,
            session_id: sessionId,
          } as unknown as SDKMessage,
        ];
  };

  /** Whether a step belongs to committing; notes what it did. */
  const keepsToCommitting = (event: ClaudeCloudEvent, branch: string | null): boolean => {
    for (const block of blocksOf(event)) {
      if (block.type === "tool_use") {
        if (LOOKING_TOOLS.has(String(block.name))) continue;
        const command = isRecord(block.input) ? String(block.input.command) : "";
        if (block.name !== "Bash" || !isOwnCommitCommand(command, branch)) return false;
        calls.set(String(block.id), command);
      } else if (block.type === "tool_result" && block.is_error !== true) {
        const command = calls.get(String(block.tool_use_id)) ?? "";
        committed ||= /\bgit commit\b/.test(command);
        pushed ||= /\bgit push\b/.test(command);
      }
    }
    return true;
  };

  return {
    starts: isStopHook,
    active: () => id !== null,
    state: (): ClaudeCloudStopHookState => ({ id, answer, goal }),
    release,
    /** The messages the thread sees for this one; `steered` marks one that answers a new prompt. */
    read: (
      event: ClaudeCloudEvent,
      message: SDKMessage,
      context: { readonly branch: string | null; readonly steered: boolean },
    ): Array<SDKMessage> => {
      const root = event.parent_tool_use_id == null;
      if (isStopHook(event)) {
        if (goal !== null && textOf(event).includes(`[${goal}]: `)) return [...release(), message];
        if (id === null) id = String(event.uuid);
        held.push(message);
        said = "";
        return [];
      }
      if (event.type === "assistant" && root && id === null) {
        const text = textOf(event);
        if (isRecord(event.message) && event.message.model === "<synthetic>") {
          if (text.startsWith(GOAL_SET)) goal = text.slice(GOAL_SET.length).trim();
          else if (text.startsWith("Goal cleared: ")) goal = null;
        }
        if (text !== "") answer = text;
      }
      if (id === null) return [message];
      if (event.type === "result") {
        const rows = notice(context.branch, message.session_id ?? "");
        const kept =
          answer !== null && "result" in message ? { ...message, result: answer } : message;
        reset();
        return [...rows, kept as SDKMessage];
      }
      if (context.steered) {
        const rows = notice(context.branch, message.session_id ?? "");
        reset();
        return [...rows, message];
      }
      if (event.type !== "assistant" && event.type !== "user") return [message];
      held.push(message);
      if (!root || !keepsToCommitting(event, context.branch)) return release();
      if (event.type === "assistant") said = textOf(event) || said;
      return [];
    },
  };
};

/** A finished session's log as a thread would have shown it live, without the notices. */
export const withoutStopHookSteps = (
  events: ReadonlyArray<ClaudeCloudEvent>,
): ReadonlyArray<ClaudeCloudEvent> => {
  const hook = makeClaudeCloudStopHook();
  const shown: ReadonlyArray<object> = events.flatMap((event) =>
    hook.read(event, event as unknown as SDKMessage, { branch: null, steered: false }),
  );
  return (shown as ReadonlyArray<ClaudeCloudEvent>).filter(({ created_at }) => created_at != null);
};
