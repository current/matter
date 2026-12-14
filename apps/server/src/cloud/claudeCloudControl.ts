import type { ClaudeCloudPermissionMode, ClaudeCloudRespondDecision } from "@t3tools/contracts";

/**
 * The control messages Matter posts into a cloud session's event stream, shaped as the Claude CLI
 * and claude.ai post them (`POST /v1/code/sessions/{id}/events`). Pure, so tests pin the wire.
 */

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim().length > 0 ? value : undefined;

/** v2 session paths take the `cse_` form of an id; the list reports `session_`. */
export function claudeCloudCodeSessionId(id: string): string {
  return id.startsWith("session_") ? `cse_${id.slice("session_".length)}` : id;
}

/**
 * The `can_use_tool` request with this id while the session still waits on it: not answered,
 * cancelled, or overtaken by the turn's end. Its raw `request` body, or null.
 */
export function findOpenToolRequest(
  events: ReadonlyArray<unknown>,
  requestId: string,
): JsonRecord | null {
  let open: JsonRecord | null = null;
  for (const event of events) {
    if (!isRecord(event)) continue;
    const type = event.type;
    if (type === "control_request") {
      const request = event.request;
      if (event.request_id === requestId && isRecord(request) && request.subtype === "can_use_tool")
        open = request;
      continue;
    }
    if (type === "control_response" || type === "control_cancel_request") {
      const response = event.response;
      const id = (isRecord(response) ? response.request_id : undefined) ?? event.request_id;
      if (id === requestId) open = null;
      continue;
    }
    if (type === "result") open = null;
  }
  return open;
}

/** Every `can_use_tool` request the session still waits on, oldest first. */
export function openToolRequests(
  events: ReadonlyArray<unknown>,
): ReadonlyArray<{ readonly requestId: string; readonly request: JsonRecord }> {
  const open = new Map<string, JsonRecord>();
  for (const event of events) {
    if (!isRecord(event)) continue;
    const type = event.type;
    if (type === "control_request") {
      const request = event.request;
      const id = text(event.request_id);
      if (id !== undefined && isRecord(request) && request.subtype === "can_use_tool")
        open.set(id, request);
      continue;
    }
    if (type === "control_response" || type === "control_cancel_request") {
      const response = event.response;
      const id = (isRecord(response) ? response.request_id : undefined) ?? event.request_id;
      if (typeof id === "string") open.delete(id);
      continue;
    }
    if (type === "result") open.clear();
  }
  return [...open].map(([requestId, request]) => ({ requestId, request }));
}

/**
 * Whether Matter may allow this prompt by itself: a tool permission, not a question for the user
 * nor a plan waiting for review.
 */
export function isAutoAllowable(request: JsonRecord): boolean {
  if (request.tool_name === "ExitPlanMode") return false;
  const input = isRecord(request.input) ? request.input : {};
  return !Array.isArray(input.questions);
}

/** Allow from now on when the session offers a rule, so the same tool doesn't ask again. */
export function autoAllowDecision(request: JsonRecord): "allow" | "allow_always" {
  const suggestions = request.permission_suggestions;
  return Array.isArray(suggestions) && suggestions.length > 0 ? "allow_always" : "allow";
}

/** The prompt's tool, as the session names it. */
export function requestToolName(request: JsonRecord): string {
  return text(request.display_name) ?? text(request.tool_name) ?? "a tool";
}

export interface ToolRequestAnswer {
  readonly decision: ClaudeCloudRespondDecision;
  readonly answers?: Readonly<Record<string, string>> | undefined;
  readonly message?: string | undefined;
}

export type ToolRequestAnswerProblem = "no_always_allow" | "answers_required";

/** The permission result Claude reads, as its SDK's `PermissionResult`. */
export function permissionResult(
  request: JsonRecord,
  answer: ToolRequestAnswer,
): JsonRecord | ToolRequestAnswerProblem {
  const toolUseID = text(request.tool_use_id);
  const toolName = text(request.tool_name);
  if (answer.decision === "deny") {
    const isPlan = toolName === "ExitPlanMode";
    const message =
      text(answer.message) ??
      (isPlan
        ? "The user wants to keep planning. Ask what to change."
        : "The user denied this in Matter.");
    return { behavior: "deny", message, ...(toolUseID ? { toolUseID } : {}) };
  }
  const input = isRecord(request.input) ? request.input : {};
  const isQuestion = Array.isArray(input.questions);
  if (isQuestion && (answer.answers === undefined || Object.keys(answer.answers).length === 0)) {
    return "answers_required";
  }
  const suggestions = request.permission_suggestions;
  if (
    answer.decision === "allow_always" &&
    (!Array.isArray(suggestions) || suggestions.length === 0)
  ) {
    return "no_always_allow";
  }
  return {
    behavior: "allow",
    updatedInput: isQuestion ? { ...input, answers: answer.answers } : input,
    ...(answer.decision === "allow_always" ? { updatedPermissions: suggestions } : {}),
    ...(toolUseID ? { toolUseID } : {}),
    ...(toolName ? { tool_name: toolName } : {}),
  };
}

export function controlResponseEvent(input: {
  readonly requestId: string;
  readonly result: JsonRecord;
  readonly uuid: string;
}) {
  return {
    type: "control_response",
    response: { subtype: "success", request_id: input.requestId, response: input.result },
    uuid: input.uuid,
  };
}

/** What claude.ai's Stop sends: interrupt the turn and drop queued messages. */
export function interruptEvent(input: { readonly requestId: string; readonly uuid: string }) {
  return {
    type: "control_request",
    request_id: input.requestId,
    request: { subtype: "interrupt", cancel_queued: true },
    uuid: input.uuid,
  };
}

export function setPermissionModeEvent(input: {
  readonly mode: ClaudeCloudPermissionMode;
  readonly requestId: string;
  readonly uuid: string;
}) {
  return {
    type: "control_request",
    request_id: `set-mode-${input.requestId}`,
    request: { subtype: "set_permission_mode", mode: input.mode },
    uuid: input.uuid,
  };
}
