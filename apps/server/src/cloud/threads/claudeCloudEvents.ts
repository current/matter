import type { SDKMessage, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";

import { claudeCloudTypedText } from "../claudeCloudTranscript.ts";
import type { ClaudeCloudEvent, ClaudeCloudThreadBinding } from "./claudeCloudThreadBackend.ts";

/** The API can store an event moments after later ones, so every read overlaps the last minute. */
const EVENT_OVERLAP_MS = 60_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

export const eventUuid = (event: ClaudeCloudEvent): string | null => text(event.uuid);

export interface EventMark {
  readonly id: string;
  readonly at: number;
}

export const eventMark = (event: ClaudeCloudEvent): EventMark | null => {
  const id = eventUuid(event);
  const at = typeof event.created_at === "string" ? Date.parse(event.created_at) : Number.NaN;
  return id === null || !Number.isFinite(at) ? null : { id, at };
};

/** Moves the cursor to the newest event a minute older than the newest one. */
export const advanceCursor = (
  marks: ReadonlyArray<EventMark>,
): { readonly cursor: string | null; readonly marks: ReadonlyArray<EventMark> } => {
  const newest = marks.at(-1);
  if (newest === undefined) return { cursor: null, marks };
  const index = marks.findLastIndex((mark) => mark.at <= newest.at - EVENT_OVERLAP_MS);
  return index < 0
    ? { cursor: null, marks }
    : { cursor: marks[index]!.id, marks: marks.slice(index + 1) };
};

/** Events the session's own services write; the SDK never sends these to a host. */
const SERVICE_EVENTS = new Set([
  "env_manager_log",
  "autocompact_state",
  "control_request",
  "control_response",
  "control_cancel_request",
]);
const SERVICE_SYSTEM_SUBTYPES = new Set(["turn_handoff_available", "inherited_asks_settled"]);

/** The container is going away: the session was archived, here or on claude.ai. */
export const sessionEnded = (event: ClaudeCloudEvent): boolean =>
  event.type === "control_request" &&
  isRecord(event.request) &&
  event.request.subtype === "end_session";

const isTypedPrompt = (event: ClaudeCloudEvent): boolean => {
  if (event.type !== "user" || event.parent_tool_use_id != null || event.isReplay === true)
    return false;
  if (isRecord(event.hook_feedback)) return false;
  const content = isRecord(event.message) ? event.message.content : undefined;
  if (typeof content === "string") return !content.startsWith("[Request interrupted by user");
  return (
    Array.isArray(content) &&
    content.length > 0 &&
    content.every((block) => isRecord(block) && block.type !== "tool_result") &&
    !content.some(
      (block) =>
        isRecord(block) &&
        typeof block.text === "string" &&
        block.text.startsWith("[Request interrupted by user"),
    )
  );
};

/** A command hook's word that the turn can't end yet. A goal's own check names the goal instead. */
export const isStopHookFeedback = (event: ClaudeCloudEvent): boolean =>
  isRecord(event.hook_feedback) &&
  event.hook_feedback.event === "Stop" &&
  JSON.stringify(event.message ?? "").includes("[command hook");

/** The title of a cloud machine's own Stop hook, or null for a hook of the project's. */
export const commitReminderTitle = (feedback: string): string | null =>
  /^\[command hook\]: There are (?:untracked files|uncommitted changes|\d+ unpushed commit)/.test(
    feedback,
  )
    ? "Reminded to commit"
    : null;

const mapUuid = (value: unknown, launch: ClaudeCloudThreadBinding["launchPrompt"]) =>
  launch !== null && launch.remote !== null && value === launch.remote ? launch.offered : value;

const HANDBACK_TOOL = "SubagentHandback";

/**
 * A cloud subagent hands its report over with a tool, and its caller's result only says so. Here
 * the report is the result, and the subagent's last message, as when a subagent just answers.
 */
export const withHandedBackReport = (event: ClaudeCloudEvent): ClaudeCloudEvent => {
  const reportOf = (value: unknown): string | null => (isRecord(value) ? text(value.text) : null);
  if (event.type === "system") {
    const summary = reportOf(event.handback_report);
    return summary === null ? event : { ...event, summary };
  }
  const message = isRecord(event.message) ? event.message : {};
  const blocks = Array.isArray(message.content) ? message.content.filter(isRecord) : [];
  if (event.type === "assistant" && event.parent_tool_use_id != null) {
    if (!blocks.some((block) => block.name === HANDBACK_TOOL)) return event;
    const content = blocks.map((block) =>
      block.name === HANDBACK_TOOL && isRecord(block.input)
        ? { type: "text", text: text(block.input.message) ?? "" }
        : block,
    );
    return { ...event, message: { ...message, content } };
  }
  const result = event.tool_use_result;
  const report = isRecord(result) ? reportOf(result.handbackReport) : null;
  if (event.type !== "user" || report === null) return event;
  const content = [{ type: "text", text: report }];
  return {
    ...event,
    message: {
      ...message,
      content: blocks.map((block) =>
        block.type === "tool_result" ? { ...block, content } : block,
      ),
    },
    tool_use_result: { ...(result as Record<string, unknown>), content },
  };
};

/**
 * A session event as the SDK message a local CLI would have sent, or null for one a host never
 * sees. The launch prompt's uuid is the CLI's own, so it is swapped for the one the thread offered.
 */
export const claudeCloudSdkMessage = (
  event: ClaudeCloudEvent,
  context: {
    readonly nativeThreadId: string;
    readonly cwd: string | undefined;
    readonly launchPrompt: ClaudeCloudThreadBinding["launchPrompt"];
  },
): SDKMessage | null => {
  const type = text(event.type);
  if (type === null || SERVICE_EVENTS.has(type)) return null;
  if (type === "system" && SERVICE_SYSTEM_SUBTYPES.has(String(event.subtype))) return null;
  if (isTypedPrompt(event)) return null;
  const message: Record<string, unknown> = {
    ...withHandedBackReport(event),
    session_id: context.nativeThreadId,
  };
  if (Array.isArray(event.user_message_uuids)) {
    message.user_message_uuids = event.user_message_uuids.map((uuid) =>
      mapUuid(uuid, context.launchPrompt),
    );
  }
  if (event.user_message_uuid !== undefined) {
    message.user_message_uuid = mapUuid(event.user_message_uuid, context.launchPrompt);
  }
  if (type === "system" && event.subtype === "init") {
    // The container's folder and MCP servers aren't this machine's to scan or sign in to.
    message.cwd = context.cwd ?? event.cwd;
    message.mcp_servers = [];
  }
  return message as unknown as SDKMessage;
};

/** The CLI posts the launch prompt under its own uuid, before anything else in the session. */
export const isLaunchPrompt = (event: ClaudeCloudEvent): boolean =>
  isTypedPrompt(event) && event.client_platform === "claude_code_cli";

/** The words of a message the user typed into the session, or null when nobody typed this event. */
export const typedPromptText = (event: ClaudeCloudEvent): string | null =>
  isTypedPrompt(event) ? (claudeCloudTypedText(event) ?? null) : null;

export interface CloudPrompt {
  readonly text: string;
  /** Images and files, which the CLI's `--cloud` argument can't carry. */
  readonly attachments: ReadonlyArray<Record<string, unknown>>;
}

/** How `withInlineContext` sets a message apart from the history ahead of it. */
const USER_WORDS = "\n\nUser message:\n";

/** A message that brings the chat's history along, with the user's own words ahead of it. */
export const wordsFirst = (prompt: string): string => {
  const at = prompt.lastIndexOf(USER_WORDS);
  return at === -1 || !prompt.startsWith("Context handoff (")
    ? prompt
    : `${prompt.slice(at + USER_WORDS.length)}\n\n<matter_note>\nThis chat before the message above:\n${prompt.slice(0, at)}\n</matter_note>`;
};

export const splitPrompt = (message: SDKUserMessage): CloudPrompt => {
  const content: unknown = message.message.content;
  if (typeof content === "string") return { text: content, attachments: [] };
  const blocks = Array.isArray(content) ? content.filter(isRecord) : [];
  return {
    text: blocks
      .flatMap((block) => (block.type === "text" ? (text(block.text) ?? []) : []))
      .join("\n\n"),
    attachments: blocks.filter((block) => block.type !== "text"),
  };
};
