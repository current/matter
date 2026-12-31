import {
  MessageId,
  NodeId,
  PlanId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  ASIDE_ADDON_ID,
  ASIDE_THREAD_ID_PREFIX,
  type AsidePendingQuestion,
} from "@t3tools/contracts/matterAside";
import type {
  OrchestrationV2PlanStep,
  OrchestrationV2TurnItem,
  OrchestrationV2TurnItemStatus,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { dynamicToolTitle, formatReadToolLabel } from "@t3tools/shared/toolActivity";
import { omitToolOutputImageData } from "@t3tools/shared/toolOutput";
import { FILE_HEADERS_ONLY, formatPatch, structuredPatch } from "diff";
import * as DateTime from "effect/DateTime";

import type { AsideEventRow } from "./asideStore.ts";

/**
 * Maps an Aside chat's event log (`bayside_events`) to Matter turn items, so it renders through
 * the same timeline as a local thread. Pure and deterministic: ids and ordinals depend only on the
 * events, so a recompute over a longer log keeps every earlier item's id and ordinal. Modeled on
 * `mapClaudeCloudEvents`.
 */

export type AsideActivity = "running" | "idle" | "needs_input" | "failed";

/** What the parent's transcript needs to know about one of its subagents. */
export interface AsideChildState {
  readonly title: string;
  readonly activity: AsideActivity;
  /** Aside's own status (`idle`, `interrupted`, …). */
  readonly status: string;
  readonly finishedAt: DateTime.Utc | null;
  /** Aside's provider for the child's model (`claude-code`, `openai-codex`), for its glyph. */
  readonly modelProvider?: string | null;
}

export interface AsideTranscriptMapping {
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  /** Images of tool rows, by Aside's `media/<sha256>` ref. */
  readonly images: ReadonlyArray<{
    readonly itemId: string;
    readonly ref: string;
    readonly mimeType: string;
  }>;
  readonly activity: AsideActivity;
  readonly pendingQuestion: AsidePendingQuestion | null;
  readonly workStartedAt: string | null;
}

// Transcripts travel whole over HTTP, so long bodies keep only both ends.
const TEXT_EDGE_CHARS = 20_000;
const VALUE_MAX_JSON_CHARS = 2 * TEXT_EDGE_CHARS;
const WEB_SNIPPET_MAX_CHARS = 8_000;

type Item = OrchestrationV2TurnItem;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type ItemDraft = DistributiveOmit<Item, "ordinal">;

function get(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function withoutTrailingHighSurrogate(text: string): string {
  const last = text.charCodeAt(text.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? text.slice(0, -1) : text;
}

function withoutLeadingLowSurrogate(text: string): string {
  const first = text.charCodeAt(0);
  return first >= 0xdc00 && first <= 0xdfff ? text.slice(1) : text;
}

function capText(text: string, edge = TEXT_EDGE_CHARS): string {
  if (text.length <= edge * 2 + 200) return text;
  const head = withoutTrailingHighSurrogate(text.slice(0, edge));
  const tail = withoutLeadingLowSurrogate(text.slice(-edge));
  const omitted = text.length - head.length - tail.length;
  return `${head}\n\n… ${omitted} characters omitted …\n\n${tail}`;
}

function truncate(text: string, max: number): string {
  const trimmed = text.trim().replaceAll(/\s+/g, " ");
  return trimmed.length <= max
    ? trimmed
    : `${withoutTrailingHighSurrogate(trimmed.slice(0, max - 1))}…`;
}

function capValue(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (typeof value === "string") return capText(value);
  const stripped = omitToolOutputImageData(value);
  const json = JSON.stringify(stripped);
  if (json === undefined || json.length <= VALUE_MAX_JSON_CHARS) return stripped;
  return capText(json);
}

/** Text of a pi-style content field: a string, or text blocks with images counted. */
function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: Array<string> = [];
  let images = 0;
  for (const block of content) {
    const type = get(block, "type");
    const text = get(block, "text");
    if (type === "text" && typeof text === "string") parts.push(text);
    else if (type === "image") images += 1;
  }
  const text = parts.join("\n");
  if (images === 0) return text;
  const marker = images === 1 ? "[image]" : `[${images} images]`;
  return text.length > 0 ? `${text}\n${marker}` : marker;
}

function todoSteps(todos: ReadonlyMap<string, Omit<OrchestrationV2PlanStep, "id">>) {
  return [...todos].map(([id, todo]) => ({ id: `todo-${id}`, ...todo }));
}

function todoStatus(value: unknown): OrchestrationV2PlanStep["status"] {
  return value === "completed" ? "completed" : value === "in_progress" ? "running" : "pending";
}

function questionsOf(args: unknown): AsidePendingQuestion["questions"] {
  const questions = get(args, "questions");
  if (!Array.isArray(questions)) return [];
  return questions.flatMap((entry) => {
    const question = nonEmptyString(get(entry, "question"));
    if (question === undefined) return [];
    const options = get(entry, "options");
    return [
      {
        header: nonEmptyString(get(entry, "header")) ?? null,
        question,
        options: Array.isArray(options)
          ? options.flatMap((option) => {
              const label = nonEmptyString(get(option, "label"));
              return label === undefined
                ? []
                : [{ label, description: nonEmptyString(get(option, "description")) ?? null }];
            })
          : [],
      },
    ];
  });
}

interface ToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: unknown;
  readonly turn: number;
  readonly startedAt: DateTime.Utc;
  output: { readonly text: string; readonly isError: boolean; readonly details: unknown } | null;
  completedAt: DateTime.Utc | null;
  /** A subagent call's task: the child session id. */
  taskId: string | undefined;
  /** The child's report, from a later `subagent_wait`. */
  subagentResult: string | undefined;
}

const ASIDE_DRIVER = ProviderDriverKind.make(ASIDE_ADDON_ID);
const ASIDE_INSTANCE = ProviderInstanceId.make(ASIDE_ADDON_ID);
const SUBAGENT_RUN_ACTIONS = new Set(["spawn", "resume"]);
// The drivers whose glyphs stand for Aside's model providers; any other keeps Aside's own.
const DRIVER_OF_MODEL_PROVIDER: Readonly<Record<string, ProviderDriverKind>> = {
  "claude-code": ProviderDriverKind.make("claudeAgent"),
  anthropic: ProviderDriverKind.make("claudeAgent"),
  "openai-codex": ProviderDriverKind.make("codex"),
  openai: ProviderDriverKind.make("codex"),
};

/** Image blocks (`{ type: "image", ref }`) in a tool result's content and its display. */
function imageRefs(message: unknown): ReadonlyArray<{ ref: string; mimeType: string }> {
  const blocks = [get(message, "content"), get(get(message, "details"), "display")].flatMap(
    (list) => (Array.isArray(list) ? list : []),
  );
  const seen = new Set<string>();
  return blocks.flatMap((block) => {
    const ref = nonEmptyString(get(block, "ref"));
    if (get(block, "type") !== "image" || ref === undefined || seen.has(ref)) return [];
    seen.add(ref);
    return [{ ref, mimeType: nonEmptyString(get(block, "mimeType")) ?? "image/png" }];
  });
}

// `![alt](target "title")` or `[label](target)`, the target bare or in angle brackets.
const MARKDOWN_TARGET = /(!?\[(?:[^\]\\\n]|\\.)*\]\()(<[^>\n]+>|[^\s)]+)((?:\s+"[^"\n]*")?\))/g;

/** The absolute path a markdown target names (`/…` or `file:///…`), or null. */
function asideLocalPathOfTarget(target: string): string | null {
  const bare = target.startsWith("<") && target.endsWith(">") ? target.slice(1, -1) : target;
  const raw = bare.startsWith("file://") ? bare.slice("file://".length) : bare;
  if (!raw.startsWith("/") || raw.startsWith("//")) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/** Absolute local paths the text links or embeds with markdown, in order. */
function asideFileTargets(text: string): ReadonlyArray<string> {
  return [...text.matchAll(MARKDOWN_TARGET)].flatMap((match) => {
    const path = asideLocalPathOfTarget(match[2]!);
    return path === null ? [] : [path];
  });
}

/** Points each markdown link or image to a local file at where `resolve` serves it. */
function rewriteFileTargets(text: string, resolve: (path: string) => string | null): string {
  return text.replaceAll(MARKDOWN_TARGET, (whole, open: string, target: string, close: string) => {
    const path = asideLocalPathOfTarget(target);
    const served = path === null ? null : resolve(path);
    return served === null ? whole : `${open}${served}${close}`;
  });
}

/** Every local path the chat's answers link or embed, for checking a request against. */
export function asideAnswerFileTargets(events: ReadonlyArray<AsideEventRow>): ReadonlySet<string> {
  const paths = new Set<string>();
  for (const event of events) {
    if (event.kind !== "message") continue;
    const message = get(event.body, "message");
    const content = get(message, "content");
    if (get(message, "role") !== "assistant" || !Array.isArray(content)) continue;
    for (const block of content) {
      const text = get(block, "type") === "text" ? nonEmptyString(get(block, "text")) : undefined;
      if (text !== undefined) for (const path of asideFileTargets(text)) paths.add(path);
    }
  }
  return paths;
}

interface PendingInput {
  readonly seq: number;
  readonly at: DateTime.Utc;
  text: string;
  readonly intent: "queued_turn" | "steer";
}

export function mapAsideEvents(input: {
  readonly sessionId: string;
  readonly events: ReadonlyArray<AsideEventRow>;
  /** The chat's subagents by session id, for their live status. */
  readonly children?: ReadonlyMap<string, AsideChildState>;
  /**
   * Where an answer's link or image to a local file can be read, or null to leave it as written.
   * Called with the absolute path the answer names.
   */
  readonly resolveFile?: (path: string) => string | null;
}): AsideTranscriptMapping {
  const children = input.children ?? new Map<string, AsideChildState>();
  const images: Array<{ itemId: string; ref: string; mimeType: string }> = [];
  // The newest spawn or resume of each subagent, which carries its live status.
  const latestCallOfTask = new Map<string, ToolCall>();
  const threadId = ThreadId.make(`${ASIDE_THREAD_ID_PREFIX}${input.sessionId}`);
  const itemId = (suffix: string) => TurnItemId.make(`${threadId}:${suffix}`);
  const items: Array<Item> = [];
  const indexById = new Map<string, number>();
  const turnOfItem = new Map<string, number>();
  let turnNumber = 0;
  const put = (draft: ItemDraft) => {
    const existing = indexById.get(draft.id);
    if (existing === undefined) {
      indexById.set(draft.id, items.length);
      turnOfItem.set(draft.id, turnNumber);
      items.push({ ...draft, ordinal: items.length } as Item);
    } else {
      items[existing] = { ...draft, ordinal: items[existing]!.ordinal } as Item;
    }
  };
  const base = (
    id: TurnItemId,
    status: OrchestrationV2TurnItemStatus,
    title: string | null,
    startedAt: DateTime.Utc,
    completedAt: DateTime.Utc | null,
  ) => ({
    id,
    threadId,
    runId: null,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    status,
    title,
    startedAt,
    completedAt,
    updatedAt: completedAt ?? startedAt,
  });

  const tools = new Map<string, ToolCall>();
  const todos = new Map<string, Omit<OrchestrationV2PlanStep, "id">>();
  // Steers and queued follow-ups are logged when sent and shown where Aside places them.
  const pending = new Map<string, PendingInput>();
  const shownInputs = new Map<
    string,
    { seq: number; at: DateTime.Utc; intent: PendingInput["intent"] | "turn_start" }
  >();
  let openTurn: { readonly at: DateTime.Utc } | null = null;
  let lastTurnStatus: string | null = null;

  const putUser = (
    seq: number,
    at: DateTime.Utc,
    text: string,
    intent: "turn_start" | "queued_turn" | "steer",
  ) => {
    const id = itemId(`input:${seq}`);
    put({
      ...base(id, "completed", null, at, at),
      type: "user_message",
      createdBy: "user",
      creationSource: "server",
      messageId: MessageId.make(id),
      inputIntent: intent,
      text: capText(text),
      attachments: [],
    });
  };

  const showPending = (requestId: string) => {
    const entry = pending.get(requestId);
    if (entry === undefined) return;
    pending.delete(requestId);
    shownInputs.set(requestId, { seq: entry.seq, at: entry.at, intent: entry.intent });
    putUser(entry.seq, entry.at, entry.text, entry.intent);
  };

  // A resumed subagent's earlier rows are settled; only its newest row follows the child.
  const setLatestCall = (taskId: string, tool: ToolCall) => {
    const previous = latestCallOfTask.get(taskId);
    latestCallOfTask.set(taskId, tool);
    if (previous !== undefined && previous !== tool) putTool(previous);
  };

  const putTool = (tool: ToolCall) => {
    const turnOver = tool.output === null && tool.turn < turnNumber;
    const status: OrchestrationV2TurnItemStatus =
      tool.output === null
        ? turnOver
          ? "interrupted"
          : "running"
        : tool.output.isError
          ? "failed"
          : "completed";
    const completedAt =
      tool.output === null && !turnOver ? null : (tool.completedAt ?? tool.startedAt);
    const text = tool.output?.text ?? "";
    const label = nonEmptyString(get(tool.args, "title"))?.trim();
    const common = (title: string | null) =>
      base(itemId(tool.id), status, title, tool.startedAt, completedAt);

    switch (tool.name) {
      case "bash": {
        put({
          ...common(label ?? null),
          type: "command_execution",
          input: capText(
            nonEmptyString(get(tool.args, "command")) ?? JSON.stringify(tool.args ?? {}),
          ),
          ...(text.length === 0 ? {} : { output: capText(text) }),
        });
        return;
      }
      case "websearch":
      case "webfetch": {
        const url = nonEmptyString(get(tool.args, "url"))?.trim();
        const queries = get(tool.args, "search_queries");
        const patterns =
          url !== undefined
            ? [url]
            : Array.isArray(queries) && queries.every((query) => typeof query === "string")
              ? queries.map(String)
              : [nonEmptyString(get(tool.args, "objective")) ?? tool.name];
        put({
          ...common(null),
          type: "web_search",
          patterns,
          ...(text.trim().length === 0
            ? {}
            : {
                results: [
                  {
                    ...(url === undefined ? {} : { url }),
                    snippet: withoutTrailingHighSurrogate(text.slice(0, WEB_SNIPPET_MAX_CHARS)),
                  },
                ],
              }),
        });
        return;
      }
      case "subagent": {
        const action = nonEmptyString(get(tool.args, "action")) ?? "spawn";
        if (!SUBAGENT_RUN_ACTIONS.has(action)) break;
        const taskId = tool.taskId;
        const child = taskId === undefined ? undefined : children.get(taskId);
        const latest = taskId !== undefined && latestCallOfTask.get(taskId) === tool;
        const childStatus: OrchestrationV2TurnItemStatus | undefined =
          child === undefined || !latest
            ? undefined
            : child.activity === "running" || child.activity === "needs_input"
              ? "running"
              : child.activity === "failed"
                ? "failed"
                : child.status === "interrupted"
                  ? "interrupted"
                  : "completed";
        const itemStatus =
          childStatus ??
          (status === "running" && taskId !== undefined && !latest ? "completed" : status);
        const finished = itemStatus !== "running";
        put({
          ...base(
            itemId(tool.id),
            itemStatus,
            truncate(
              nonEmptyString(get(tool.args, "description")) ?? child?.title ?? "Subagent",
              200,
            ),
            tool.startedAt,
            finished ? (child?.finishedAt ?? tool.completedAt ?? tool.startedAt) : null,
          ),
          type: "subagent",
          subagentId: NodeId.make(`${threadId}:subagent:${tool.id}`),
          origin: "provider_native",
          driver: DRIVER_OF_MODEL_PROVIDER[child?.modelProvider ?? ""] ?? ASIDE_DRIVER,
          providerInstanceId: ASIDE_INSTANCE,
          childThreadId:
            taskId === undefined ? null : ThreadId.make(`${ASIDE_THREAD_ID_PREFIX}${taskId}`),
          prompt: capText(nonEmptyString(get(tool.args, "prompt")) ?? ""),
          result:
            tool.subagentResult === undefined || tool.subagentResult.trim().length === 0
              ? null
              : capText(tool.subagentResult),
        });
        return;
      }
      case "write_file": {
        const path =
          nonEmptyString(get(tool.args, "file_path")) ?? nonEmptyString(get(tool.args, "path"));
        const content = get(tool.args, "content");
        if (path !== undefined) {
          const patch =
            typeof content === "string"
              ? formatPatch(structuredPatch("/dev/null", path, "", content), FILE_HEADERS_ONLY)
              : "";
          put({
            ...common(null),
            type: "file_change",
            fileName: path,
            ...(patch.length === 0 ? {} : { diffStr: capText(patch) }),
          });
          return;
        }
        break;
      }
      default:
        break;
    }

    const readPath = tool.name === "read_file" ? nonEmptyString(get(tool.args, "path")) : undefined;
    const title =
      readPath !== undefined
        ? formatReadToolLabel(readPath)
        : tool.name === "repl"
          ? (label ?? "Browser")
          : tool.name === "subagent"
            ? (nonEmptyString(get(tool.args, "description"))?.trim() ?? "Subagent")
            : tool.name === "ask_user_question"
              ? (questionsOf(tool.args)[0]?.question ?? "Question")
              : (label ?? dynamicToolTitle(tool.name, tool.args) ?? tool.name);
    put({
      ...common(truncate(title, 200)),
      type: "dynamic_tool",
      toolName: tool.name,
      // repl's input is its Playwright code; everything else keeps its arguments.
      input:
        tool.name === "repl"
          ? capText(nonEmptyString(get(tool.args, "code")) ?? "")
          : (capValue(tool.args) ?? null),
      ...(tool.output === null ? {} : { output: capText(text) }),
    });
  };

  for (const event of input.events) {
    const body = event.body;
    const at = DateTime.makeUnsafe(event.at);
    switch (event.kind) {
      case "input": {
        const message = get(body, "message");
        if (get(message, "role") !== "user") continue;
        const text = contentText(get(message, "content")).trim();
        if (text.length === 0) continue;
        const requestId = nonEmptyString(get(body, "requestId")) ?? `seq-${event.seq}`;
        const mode = get(body, "mode");
        if (mode === "steer" || mode === "followUp") {
          pending.set(requestId, {
            seq: event.seq,
            at,
            text,
            intent: mode === "steer" ? "steer" : "queued_turn",
          });
        } else {
          shownInputs.set(requestId, { seq: event.seq, at, intent: "turn_start" });
          putUser(event.seq, at, text, "turn_start");
        }
        continue;
      }
      case "update": {
        // An edit of a message already sent.
        const requestId = nonEmptyString(get(body, "requestId"));
        const text = contentText(get(get(body, "message"), "content")).trim();
        if (requestId === undefined || text.length === 0) continue;
        const queued = pending.get(requestId);
        if (queued !== undefined) {
          queued.text = text;
          continue;
        }
        const shown = shownInputs.get(requestId);
        if (shown !== undefined) putUser(shown.seq, shown.at, text, shown.intent);
        continue;
      }
      case "turnStart": {
        const requestId = nonEmptyString(get(body, "requestId"));
        if (requestId !== undefined) showPending(requestId);
        openTurn = { at };
        continue;
      }
      case "place": {
        const requestId = nonEmptyString(get(body, "requestId"));
        if (requestId !== undefined) showPending(requestId);
        continue;
      }
      case "retry": {
        const attempt = get(body, "attempt");
        const max = get(body, "maxAttempts");
        const reason = nonEmptyString(get(body, "providerErrorMessage")) ?? "a provider error";
        const message = `Retrying after ${truncate(reason, 200)}${
          typeof attempt === "number"
            ? ` (attempt ${attempt}${typeof max === "number" ? ` of ${max}` : ""})`
            : ""
        }.`;
        put({
          ...base(itemId(`retry:${event.seq}`), "completed", truncate(message, 200), at, at),
          type: "system_notice",
          message,
        });
        continue;
      }
      case "turnEnd": {
        const status = nonEmptyString(get(body, "status")) ?? "done";
        lastTurnStatus = status;
        openTurn = null;
        if (status === "failed") {
          const reason =
            nonEmptyString(get(body, "providerErrorMessage")) ??
            nonEmptyString(get(body, "reason")) ??
            "The Aside turn failed.";
          put({
            ...base(itemId(`end:${event.seq}`), "failed", "Turn failed", at, at),
            type: "error",
            failure: {
              class: /usage limit/i.test(reason) ? "usage_limit" : "provider_error",
              message: truncate(reason, 4_000),
              code: null,
              retryable: null,
            },
          });
        } else if (status === "stopped") {
          put({
            ...base(itemId(`end:${event.seq}`), "interrupted", "Interrupted", at, at),
            type: "run_interrupt_result",
            message: "Stopped",
          });
        }
        turnNumber += 1;
        for (const tool of tools.values()) {
          if (tool.output === null && tool.turn === turnNumber - 1) putTool(tool);
        }
        continue;
      }
      case "message":
        break;
      default:
        continue;
    }

    const message = get(body, "message");
    const role = get(message, "role");
    if (role === "toolResult") {
      const id = nonEmptyString(get(message, "toolCallId"));
      const tool = id === undefined ? undefined : tools.get(id);
      if (tool === undefined) continue;
      const details = get(message, "details");
      tool.output = {
        text: contentText(get(message, "content")),
        isError: get(message, "isError") === true,
        details,
      };
      tool.completedAt = at;
      for (const image of imageRefs(message)) {
        images.push({ itemId: itemId(tool.id), ...image });
      }
      if (tool.name === "subagent") {
        tool.taskId =
          nonEmptyString(get(details, "taskId")) ?? nonEmptyString(get(tool.args, "task_id"));
        if (tool.taskId !== undefined) setLatestCall(tool.taskId, tool);
        tool.subagentResult = nonEmptyString(get(details, "result")) ?? tool.subagentResult;
      }
      putTool(tool);
      // `subagent_wait` reports what each child finished with.
      const reports = get(details, "results");
      if (Array.isArray(reports)) {
        for (const report of reports) {
          const taskId = nonEmptyString(get(report, "taskId"));
          const call = taskId === undefined ? undefined : latestCallOfTask.get(taskId);
          const result = get(report, "result");
          if (call === undefined || typeof result !== "string" || result.trim().length === 0) {
            continue;
          }
          call.subagentResult = result;
          putTool(call);
        }
      }
      continue;
    }
    if (role !== "assistant") continue;
    const content = get(message, "content");
    if (Array.isArray(content)) {
      for (const [index, block] of content.entries()) {
        const type = get(block, "type");
        if (type === "text") {
          const text = nonEmptyString(get(block, "text"));
          if (text === undefined) continue;
          const id = itemId(`${event.seq}:${index}`);
          put({
            ...base(id, "completed", null, at, at),
            type: "assistant_message",
            messageId: MessageId.make(id),
            text: capText(
              input.resolveFile === undefined ? text : rewriteFileTargets(text, input.resolveFile),
            ),
            streaming: false,
          });
        } else if (type === "thinking") {
          const text = nonEmptyString(get(block, "thinking"));
          if (text === undefined) continue;
          // Aside logs a thought with the message it ends, so how long it took is unknown.
          put({
            ...base(itemId(`${event.seq}:${index}`), "completed", null, at, null),
            type: "reasoning",
            text: capText(text),
            streaming: false,
          });
        } else if (type === "toolCall") {
          const id = nonEmptyString(get(block, "id"));
          const name = nonEmptyString(get(block, "name"));
          if (id === undefined || name === undefined || tools.has(id)) continue;
          const args = get(block, "arguments") ?? {};
          if (name === "write_todos") {
            const list = get(args, "todos");
            if (get(args, "merge") !== true) todos.clear();
            if (Array.isArray(list)) {
              for (const [position, todo] of list.entries()) {
                const key = nonEmptyString(get(todo, "id")) ?? String(position);
                const text = nonEmptyString(get(todo, "content"))?.trim() ?? todos.get(key)?.text;
                if (text === undefined) continue;
                todos.set(key, { text, status: todoStatus(get(todo, "status")) });
              }
            }
            put({
              ...base(itemId(`todo:${id}`), "completed", null, at, at),
              type: "todo_list",
              planId: PlanId.make(`${threadId}:todo:${id}`),
              steps: todoSteps(todos),
            });
            continue;
          }
          const tool: ToolCall = {
            id,
            name,
            args,
            turn: turnNumber,
            startedAt: at,
            output: null,
            completedAt: null,
            taskId: name === "subagent" ? nonEmptyString(get(args, "task_id")) : undefined,
            subagentResult: undefined,
          };
          if (tool.taskId !== undefined) setLatestCall(tool.taskId, tool);
          tools.set(id, tool);
          putTool(tool);
        }
      }
    }
    const errorMessage = nonEmptyString(get(message, "errorMessage"));
    if (get(message, "stopReason") === "error" && errorMessage !== undefined) {
      put({
        ...base(itemId(`error:${event.seq}`), "failed", "Model error", at, at),
        type: "error",
        failure: {
          class: /usage limit/i.test(errorMessage) ? "usage_limit" : "provider_error",
          message: truncate(errorMessage, 4_000),
          code: null,
          retryable: null,
        },
      });
    }
  }

  // Messages Aside has not placed yet still show, last, in the order they were sent.
  for (const requestId of pending.keys()) showPending(requestId);

  // Subagents outlive the turn that started them; their own logs say how they stand now.
  for (const call of latestCallOfTask.values()) putTool(call);

  const waiting = [...tools.values()].filter(
    (tool) => tool.name === "ask_user_question" && tool.output === null && tool.turn === turnNumber,
  );
  const ask = openTurn === null ? undefined : waiting.at(-1);
  const pendingQuestion: AsidePendingQuestion | null =
    ask === undefined ? null : { toolCallId: ask.id, questions: questionsOf(ask.args) };
  const activity: AsideActivity =
    pendingQuestion !== null
      ? "needs_input"
      : openTurn !== null
        ? "running"
        : lastTurnStatus === "failed"
          ? "failed"
          : "idle";

  // Finished turns get a run id so the timeline folds them like native runs; the open turn stays
  // runless, which the timeline treats as the live response.
  const turnItems = items.map((item) => {
    const turn = turnOfItem.get(item.id);
    return turn === undefined || turn >= turnNumber
      ? item
      : { ...item, runId: RunId.make(`${threadId}:run:${turn}`) };
  });
  return {
    turnItems,
    images,
    activity,
    pendingQuestion,
    workStartedAt: openTurn === null ? null : DateTime.formatIso(openTurn.at),
  };
}
