import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts/orchestrationV2";
import {
  cleanIntentLabel,
  conciseLivePhrase,
  extractModelToolSummary,
  extractReasoningIntentLine,
  extractShellFileAction,
  GENERIC_COMMAND_PROGRAMS,
  gerundizePhrase,
  PROGRESS_KNOWN_COMMAND,
  toolInputObject,
  unwrapShellWrapper,
} from "@t3tools/shared/matterLiveIntent";
import { fileDisplayName } from "@t3tools/shared/path";
import { resolveMatterToolName, resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { collectToolFilePaths } from "@t3tools/shared/toolActivity";
import { mSource, msg, type M } from "gt-i18n";

import { turnItemIsWorkspacePreparation } from "../state/turnItemPresentation.ts";
import { commandProgramName } from "../work-log/commandLabel.ts";
import { matterSubagentDetail } from "./subagentRows.ts";

export interface LiveActivityProjection {
  readonly runs: ReadonlyArray<{ readonly id: string; readonly status?: string }>;
  readonly visibleTurnItems: ReadonlyArray<{ readonly item: Item }>;
}

export type LiveActivityQuality = "intent" | "tool" | "generic";

export interface LiveActivitySummary {
  readonly phrase: string;
  readonly quality: LiveActivityQuality;
}

function liveProgressSummary(
  text: string | null | undefined,
  title?: string,
  m: M = mSource,
): LiveActivitySummary | null {
  if (!text) return null;
  let commandFallback: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const command = raw.trim().replace(/^(?:Running|Executing)\s+/i, "");
    if (PROGRESS_KNOWN_COMMAND.test(command)) {
      if (commandFallback === null) {
        const summary = commandPhrase(command, m).phrase;
        if (matterSubagentDetail(summary, title)) {
          commandFallback = conciseLivePhrase(summary);
        }
      }
      continue;
    }
    const line = cleanIntentLabel(matterSubagentDetail(raw, title));
    if (!line) continue;
    const phrase = gerundizePhrase(line);
    return {
      phrase: conciseLivePhrase(
        /^Running\s/i.test(raw) && !/^\w+ing\b/i.test(phrase) ? "Running " + phrase : phrase,
      ),
      quality: "intent",
    };
  }
  return commandFallback !== null ? { phrase: commandFallback, quality: "tool" } : null;
}

export function liveProgressPhrase(
  text: string | null | undefined,
  title?: string,
  m: M = mSource,
): string | null {
  return liveProgressSummary(text, title, m)?.phrase ?? null;
}

function reasoningHeading(text: string, title: string | undefined, m: M): string | null {
  const line = extractReasoningIntentLine(text);
  if (!line) return null;
  const live = liveProgressSummary(line, title, m);
  return live?.quality === "intent" ? live.phrase : null;
}

function filePhrase(path: string | undefined, edit: boolean, m: M, count = 1): string {
  if (count > 1) return m(msg`Updating ${{ count }} files`);
  const file = path && cleanIntentLabel(fileDisplayName(path));
  if (!file) return edit ? m(msg("Editing files")) : m(msg("Reading files"));
  if (edit) return m(msg`Editing ${{ file }}`);
  return /\.(?:png|jpe?g|webp|gif|svg)$/i.test(file)
    ? m(msg`Viewing ${{ file }}`)
    : m(msg`Reading ${{ file }}`);
}

function searchPhrase(pattern: string | undefined, m: M): string {
  if (pattern && /^https?:\/\//i.test(pattern)) return m(msg("Searching codebase"));
  const query = cleanIntentLabel(pattern?.startsWith("/") ? fileDisplayName(pattern) : pattern);
  if (query) return m(msg`Searching ${{ query }}`);
  return m(msg("Searching codebase"));
}

function familyPhrase(name: string, rawName: string, m: M): string | null {
  if (/^device_(?:screenshot|capture)/.test(name)) return m(msg("Capturing screenshot"));
  if (name.startsWith("device_")) return m(msg("Testing on simulator"));
  if (name.startsWith("design_")) return m(msg("Updating design"));
  if (name.startsWith("pull_request_")) return m(msg("Reviewing pull request"));
  if (name === "ci_logs") return m(msg("Checking CI logs"));
  if (name.startsWith("ci_")) return m(msg("Checking CI"));
  if (name.startsWith("t3_thread_")) return m(msg("Checking thread"));
  const full = rawName.replace(/[-. ]+/g, "_");
  const words = name.replace(/_/g, " ");
  if (full.includes("reminder")) return m(msg("Checking reminders"));
  if (full.includes("gmail")) {
    if (full.includes("draft")) return m(msg("Drafting an email"));
    if (full.includes("search")) return m(msg("Searching Gmail"));
    return /\b(?:send|reply|forward)\b/.test(words)
      ? m(msg("Sending email"))
      : m(msg("Checking Gmail"));
  }
  if (full.includes("email") || /\bmail\b/.test(full.replace(/_/g, " "))) {
    return /\b(?:send|reply|forward)\b/.test(words)
      ? m(msg("Sending email"))
      : m(msg("Checking email"));
  }
  if (full.includes("calendar")) return m(msg("Checking calendar"));
  if (full.includes("slack")) {
    return /\b(?:send|post|reply)\b/.test(words)
      ? m(msg("Messaging on Slack"))
      : m(msg("Checking Slack"));
  }
  if (full.includes("imessage")) {
    return /\b(?:send|reply)\b/.test(words)
      ? m(msg("Sending message"))
      : m(msg("Checking Messages"));
  }
  if (full.includes("memory") || full.includes("recall")) return m(msg("Checking memory"));
  return null;
}

function commandPhrase(input: string, m: M, modelSummary?: string | null): LiveActivitySummary {
  if (modelSummary) {
    return { phrase: modelSummary, quality: "intent" };
  }

  const raw = input.slice(0, 4096);
  const cmd = unwrapShellWrapper(raw);
  const program = commandProgramName(raw);
  if (program && /^(?:rg|grep|find|fd)$/.test(program)) {
    return { phrase: m(msg("Searching codebase")), quality: "tool" };
  }
  const git = program === "git" ? cmd.match(/\bgit\s+(?:-C\s+\S+\s+)?([\w-]+)/)?.[1] : undefined;
  switch (git) {
    case "grep":
      return { phrase: m(msg("Searching codebase")), quality: "tool" };
    case "status":
      return { phrase: m(msg("Checking git status")), quality: "tool" };
    case "diff":
    case "log":
    case "show":
    case "blame":
    case "branch":
      return { phrase: m(msg("Inspecting git changes")), quality: "tool" };
    case "commit":
      return { phrase: m(msg("Committing changes")), quality: "tool" };
    case "push":
      return { phrase: m(msg("Pushing branch")), quality: "tool" };
    case "rebase":
    case "cherry-pick":
    case "merge":
    case "checkout":
    case "switch":
      return { phrase: m(msg("Updating branch")), quality: "tool" };
  }

  const shellAction = extractShellFileAction(cmd);
  if (shellAction !== null) {
    if (shellAction.kind === "read") {
      return { phrase: filePhrase(shellAction.target, false, m), quality: "tool" };
    }
    if (shellAction.kind === "edit") {
      return { phrase: filePhrase(shellAction.target, true, m), quality: "tool" };
    }
    return {
      phrase: shellAction.target
        ? m(msg`Inspecting ${{ dir: shellAction.target }}`)
        : m(msg("Inspecting files")),
      quality: "tool",
    };
  }

  if (/\b(?:agent-device|simctl|devicectl|device_open|device_screenshot)\b/.test(cmd)) {
    return {
      phrase: /screenshot/.test(cmd)
        ? m(msg("Capturing screenshot"))
        : m(msg("Testing on simulator")),
      quality: "tool",
    };
  }
  if (/\b(?:playwright|preview_\w+)\b/.test(cmd)) {
    return { phrase: m(msg("Verifying in browser")), quality: "tool" };
  }
  if (
    /\b(?:vitest|jest|pytest|xctest|(?:vp|cargo|go|npm|pnpm|yarn|bun) (?:run )?test)\b/.test(cmd)
  ) {
    const file = cmd.match(
      /(?:^|[\s/"'])([\w.-]+\.(?:test|spec)\.[\w]+|test_[\w.-]+\.py|[\w.-]+_test\.(?:go|py)|\w+Tests\.swift)\b/,
    )?.[1];
    return {
      phrase: file ? m(msg`Testing ${{ file }}`) : m(msg("Running tests")),
      quality: "tool",
    };
  }
  if (/\b(?:fmt|prettier|biome format|format)\b/.test(cmd)) {
    return { phrase: m(msg("Verifying formatting")), quality: "tool" };
  }
  if (/\b(?:vp (?:run )?check|typecheck|lint|tsc|oxlint|eslint|knip|biome)\b/.test(cmd)) {
    return { phrase: m(msg("Checking types & lint")), quality: "tool" };
  }
  if (/\b(?:xcodebuild|pod install|mobile:install ios)\b/.test(cmd)) {
    return { phrase: m(msg("Building iOS app")), quality: "tool" };
  }
  if (/\b(?:mobile:install|(?:vp|vite|npm|pnpm|yarn|cargo) (?:run )?build)\b/.test(cmd)) {
    return { phrase: m(msg("Building project")), quality: "tool" };
  }
  if (/\bci_logs\b/.test(cmd)) {
    return { phrase: m(msg("Checking CI logs")), quality: "tool" };
  }
  if (/\b(?:gh pr|pull_request_\w+)\b/.test(cmd)) {
    return { phrase: m(msg("Checking pull request")), quality: "tool" };
  }
  if (/\b(?:rg|grep|find|fd)\b/.test(cmd)) {
    return { phrase: m(msg("Searching codebase")), quality: "tool" };
  }
  if (/\b(?:(?:vp|pnpm|npm|yarn) (?:i|install|add)|yarn\s*$)\b/.test(cmd)) {
    return { phrase: m(msg("Installing dependencies")), quality: "tool" };
  }
  if (program && /^[a-z][\w.-]{0,25}$/i.test(program) && !/^mcp_/i.test(program)) {
    return {
      phrase: m(msg`Running ${{ program }}`),
      quality: GENERIC_COMMAND_PROGRAMS.has(program.toLowerCase()) ? "generic" : "tool",
    };
  }
  return { phrase: m(msg("Running command")), quality: "generic" };
}

function delegation(
  progress: string | undefined,
  title: string | null | undefined,
  m: M,
): LiveActivitySummary {
  const live = liveProgressSummary(progress, title ?? undefined, m);
  if (live) return live;
  const role = cleanIntentLabel(title);
  return {
    phrase: role ? m(msg`Delegating ${{ role }}`) : m(msg("Running subagent")),
    quality: role ? "tool" : "generic",
  };
}

const botActivity: ReadonlyMap<string, string> = new Map([
  ["tool_search", msg("Finding a tool")],
  ["matter_bot_list", msg("Checking your bots")],
  ["matter_bot_create", msg("Creating a bot")],
  ["matter_bot_update", msg("Updating bot settings")],
  ["matter_bot_message", msg("Messaging a teammate")],
  ["matter_bot_message_user", msg("Sending you an update")],
  ["matter_bot_assign", msg("Assigning work")],
  ["matter_bot_assignment_status", msg("Checking on a teammate")],
  ["matter_bot_desktop", msg("Using desktop apps")],
  ["matter_bot_remember", msg("Saving to memory")],
  ["matter_bot_memory_search", msg("Searching memory")],
  ["matter_bot_memory_read", msg("Checking memory")],
  ["matter_bot_scratchpad_list", msg("Checking notes")],
  ["matter_bot_scratchpad_add", msg("Saving a note")],
  ["matter_bot_scratchpad_update", msg("Updating a note")],
  ["matter_bot_scratchpad_remove", msg("Removing a note")],
  ["matter_bot_show", msg("Showing a card")],
  ["matter_bot_ask", msg("Preparing a question")],
  ["matter_bot_card_read", msg("Checking a card")],
  ["matter_bot_card_update", msg("Updating a card")],
  ["matter_bot_artifact_create", msg("Creating a document")],
  ["matter_bot_artifact_list", msg("Checking documents")],
  ["matter_bot_artifact_read", msg("Reading a document")],
  ["matter_bot_artifact_update", msg("Updating a document")],
  ["matter_bot_attach_file", msg("Attaching a file")],
  ["matter_bot_routine_create", msg("Preparing a routine")],
  ["matter_bot_secret_request", msg("Requesting secure access")],
  ["matter_bot_mac_mail_search", msg("Checking email")],
  ["matter_bot_mac_mail_read", msg("Reading email")],
  ["matter_bot_mac_mail_draft", msg("Drafting an email")],
  ["matter_bot_mac_calendar_list", msg("Checking your calendar")],
  ["matter_bot_mac_calendar_events", msg("Checking your calendar")],
  ["matter_bot_mac_calendar_create", msg("Creating a calendar event")],
  ["matter_bot_mac_reminders_list", msg("Checking reminders")],
  ["matter_bot_mac_reminders_create", msg("Creating a reminder")],
  ["matter_bot_mac_reminders_complete", msg("Completing a reminder")],
  ["matter_bot_mac_contacts_search", msg("Searching contacts")],
  ["matter_bot_mac_notes_search", msg("Checking notes")],
  ["matter_bot_mac_notes_read", msg("Checking notes")],
  ["matter_bot_mac_notes_create", msg("Saving a note")],
  ["matter_bot_calendar_list", msg("Checking your calendar")],
  ["matter_bot_calendar_find_free", msg("Finding a time")],
  ["matter_bot_calendar_propose", msg("Preparing a calendar event")],
  ["matter_bot_gmail_accounts", msg("Checking Gmail")],
  ["matter_bot_gmail_search", msg("Searching Gmail")],
  ["matter_bot_gmail_read", msg("Checking Gmail")],
  ["matter_bot_email_list", msg("Checking email")],
  ["matter_bot_email_read", msg("Reading email")],
  ["matter_bot_email_draft", msg("Drafting an email")],
  ["matter_bot_email_send", msg("Preparing an email")],
  ["matter_bot_gmail_draft_email", msg("Drafting an email")],
  ["matter_bot_gmail_draft", msg("Drafting an email")],
  ["matter_bot_gmail_send", msg("Preparing an email")],
  ["matter_bot_slack_post", msg("Preparing a Slack message")],
  ["matter_bot_telegram_post", msg("Preparing a Telegram message")],
  ["matter_bot_discord_post", msg("Preparing a Discord message")],
  ["matter_bot_imessage_send", msg("Preparing an iMessage")],
  ["matter_room_list", msg("Checking rooms")],
  ["matter_room_read", msg("Reading the discussion")],
  ["matter_room_post", msg("Posting to the room")],
  ["matter_room_reply_file", msg("Sharing a file in the room")],
  ["matter_bot_connector_search_tools", msg("Finding connected tools")],
  ["matter_bot_connector_load_tool", msg("Checking a connected tool")],
  ["preview_status", msg("Checking the browser")],
  ["preview_open", msg("Verifying in browser")],
  ["preview_navigate", msg("Opening a page")],
  ["preview_dialog", msg("Responding to a dialog")],
  ["preview_snapshot", msg("Reading the page")],
  ["preview_click", msg("Clicking on the page")],
  ["preview_press", msg("Pressing a key")],
  ["preview_type", msg("Typing on the page")],
  ["preview_hover", msg("Inspecting the page")],
  ["preview_select", msg("Selecting an option")],
  ["preview_drag", msg("Dragging an item")],
  ["preview_upload", msg("Uploading a file")],
  ["preview_scroll", msg("Scrolling the page")],
  ["preview_resize", msg("Resizing the browser")],
  ["preview_evaluate", msg("Inspecting the page")],
  ["preview_wait_for", msg("Waiting for the page")],
  ["preview_set_appearance", msg("Changing browser appearance")],
  ["preview_recording_start", msg("Starting a recording")],
  ["preview_recording_stop", msg("Finishing a recording")],
  ["preview_act", msg("Using the browser")],
]);

function botPhrase(name: string, args: Record<string, unknown>, m: M): string | null {
  if (/^(?:matter_bot_)?(?:web_?search|search_web|web_run)$/.test(name))
    return m(msg("Searching the web"));
  if (/^(?:matter_bot_)?(?:web_?fetch|fetch|read_url_content|open_url|open_page)$/.test(name))
    return m(msg("Reading the page"));
  if (name === "preview_open" || name === "preview_navigate") {
    const url = args.url;
    if (typeof url === "string" && /^https?:\/\//i.test(url) && URL.canParse(url)) {
      const domain = new URL(url).hostname.replace(/^www\./, "");
      return m(msg`Opening ${{ domain }}`);
    }
  }
  if (name === "preview_act" && typeof args.action === "string") name = "preview_" + args.action;
  const phrase = botActivity.get(name);
  if (phrase) return m(phrase);
  if (name.startsWith("matter_bot_connector_")) {
    const id =
      name === "matter_bot_connector_execute_tool" && typeof args.id === "string" ? args.id : name;
    const tool =
      id
        .toLowerCase()
        .replace(/^matter_bot_connector_/, "")
        .split("__")[0] ?? "";
    if (tool.includes("gmail") || tool.includes("reminder")) return familyPhrase(tool, tool, m);
    if (/(?:^|_)(?:send|post|draft|reply)(?:_|$)/.test(tool)) return m(msg("Preparing a message"));
    if (tool.includes("calendar")) return m(msg("Checking your calendar"));
    if (tool.includes("slack")) return m(msg("Checking Slack"));
    if (/^(search|find|query)/.test(tool)) return m(msg("Searching a connected app"));
    if (/^(get|list|read)/.test(tool)) return m(msg("Reading from a connected app"));
    if (/^(create|update|delete|add)/.test(tool)) return m(msg("Updating a connected app"));
    return m(msg("Using a connected app"));
  }
  if (name.startsWith("preview_")) return m(msg("Using the browser"));
  if (name.startsWith("matter_room_")) return m(msg("Checking the room"));
  if (name.startsWith("matter_bot_")) return m(msg("Working on your request"));
  return null;
}

function dynamicPhrase(item: Extract<Item, { type: "dynamic_tool" }>, m: M): LiveActivitySummary {
  const args = toolInputObject(item.input);
  const field = (...names: string[]) => {
    for (const key of names) {
      const value = args[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  };
  const normalizeName = (tool: string) =>
    (resolveMatterToolName(tool) ?? resolveT3McpToolId(tool) ?? tool)
      .replace(/([a-z])([A-Z])/g, "$1_$2")
      .toLowerCase();
  const outer = normalizeName(item.toolName ?? "");
  const nested = /(?:^|[_.-])tool_call$/.test(outer) ? field("name", "tool") : undefined;
  // An ACP agent's subagents send a call's title for its name: "Read src/api/auth.ts".
  const title = !nested && /\S\s+\S/.test(item.toolName ?? "") ? item.toolName!.trim() : null;
  const titled = title?.match(/^(read|view|edit|write)(?:ing)?\s+`?([^\s`]*[./][^\s`]*)/i);
  const rawName = titled ? titled[1]!.toLowerCase() : nested ? normalizeName(nested) : outer;
  const name = rawName
    .replace(/^mcp__(?:.+?)__|^mcp_t3[-_]code_|^mcp_/, "")
    .replace(/[-. ]+/g, "_");
  const activity = botPhrase(name, nested ? toolInputObject(args.arguments) : args, m);
  if (activity) return { phrase: activity, quality: "tool" };
  if (/gmail|calendar|reminder/.test(rawName)) {
    const known = familyPhrase(name, rawName, m);
    if (known) return { phrase: known, quality: "tool" };
  }
  const modelSummary = extractModelToolSummary(item);
  if (modelSummary !== null) return { phrase: modelSummary, quality: "intent" };
  const paths = collectToolFilePaths(args);
  const path =
    item.viewedImagePath ??
    field("Path", "AbsolutePath", "TargetFile") ??
    paths[0] ??
    titled?.[2] ??
    item.title?.match(/^(?:read|view|edit|write)(?:ing)?\s+(.+)$/i)?.[1];
  if (item.viewedImagePath || /^(?:read|view|read_file|view_file|file_read|view_image)$/.test(name))
    return { phrase: filePhrase(path, false, m), quality: "tool" };
  if (
    /^(?:edit|write|edit_file|write_file|write_to_file|file_change|apply_patch|(?:multi_)?replace_file_content)$/.test(
      name,
    )
  ) {
    const patch = field("patch", "input") ?? (typeof item.input === "string" ? item.input : "");
    const files = Array.from(
      patch.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm),
      (match) => match[1],
    );
    return {
      phrase: filePhrase(files[0] ?? path, true, m, files.length || paths.length),
      quality: "tool",
    };
  }
  if (/^(?:file_search|grep_search|find_by_name|grep|glob)$/.test(name)) {
    return {
      phrase: searchPhrase(field("pattern", "Pattern", "query", "Query", "SearchPath", "path"), m),
      quality: "tool",
    };
  }
  if (/^(?:command_execution|run_command|exec_command|shell|bash)$/.test(name)) {
    return commandPhrase(
      field("command", "CommandLine", "cmd") ?? (typeof item.input === "string" ? item.input : ""),
      m,
    );
  }
  if (/^(?:subagent|delegate_task|invoke_subagent)$/.test(name)) {
    return delegation(field("progress"), field("title", "Role", "role") ?? item.title, m);
  }
  const known = familyPhrase(name, rawName, m);
  if (known) return { phrase: known, quality: "tool" };
  if (title) {
    const command = field("command", "CommandLine", "cmd");
    if (command) return commandPhrase(command, m);
    const label = title.includes("://") ? null : cleanIntentLabel(title);
    if (label) return { phrase: conciseLivePhrase(gerundizePhrase(label)), quality: "tool" };
  }
  const tool = name.replace(/_+/g, " ").trim();
  if (!tool || tool === "tool call" || !/^[\w ]+$/.test(tool)) {
    return { phrase: m(msg("Using tool")), quality: "generic" };
  }
  const phrase = gerundizePhrase(tool);
  return {
    phrase: phrase === tool ? m(msg`Using ${{ tool }}`) : phrase,
    quality: "tool",
  };
}

function toolSummary(item: Item, m: M): LiveActivitySummary | null {
  switch (item.type) {
    case "command_execution":
      return commandPhrase(item.input, m, extractModelToolSummary(item));
    case "file_change":
      return {
        phrase: filePhrase(item.changes?.[0]?.path ?? item.fileName, true, m, item.changes?.length),
        quality: "tool",
      };
    case "file_search":
      return { phrase: searchPhrase(item.pattern, m), quality: "tool" };
    case "web_search":
      return {
        phrase: /^https?:\/\//i.test(item.patterns?.[0] ?? "")
          ? m(msg("Reading the page"))
          : m(msg("Searching the web")),
        quality: "tool",
      };
    case "dynamic_tool":
      return dynamicPhrase(item, m);
    case "subagent":
      return delegation(item.progress, item.title, m);
    // A warning the provider opens a turn with, until the first real step.
    case "system_notice":
      return item.level === "warning"
        ? { phrase: item.message.split(/(?<=\.)\s/u)[0]!.replace(/\.$/u, ""), quality: "tool" }
        : null;
    default:
      return null;
  }
}

/**
 * Intent-first summary for the current run: active todo step, active model-authored tool summary
 * or current-run reasoning heading, then specific tools, with generic fallbacks last.
 */
export function deriveLiveActivitySummary(
  projection: LiveActivityProjection,
  title?: string,
  m: M = mSource,
): LiveActivitySummary | null {
  const works = (run: { readonly status?: string }) =>
    !run.status || run.status === "running" || run.status === "waiting";
  // A message queued behind the run has a run of its own, last in the list.
  const latest = projection.runs.findLast(works);
  if (latest === undefined && projection.runs.length > 0) return null;
  const run = latest?.id;
  const items = projection.visibleTurnItems;

  let todoStep: string | null | undefined;
  let heading: {
    readonly phrase: string;
    readonly index: number;
    readonly active: boolean;
  } | null = null;
  let activeModelTool: { readonly phrase: string; readonly index: number } | null = null;
  let activeSpecificTool: string | null = null;
  let activeGenericTool: string | null = null;
  let recentSpecificTool: string | null = null;
  let recentGenericTool: string | null = null;
  let finalReply: string | null = null;
  let commentaryReply: string | null = null;

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]!.item;
    if (run && item.runId && item.runId !== run) break;
    if (turnItemIsWorkspacePreparation(item)) continue;
    const active =
      item.status === "running" || item.status === "pending" || item.status === "waiting";

    if (item.type === "todo_list" && todoStep === undefined) {
      const liveTodo = liveProgressSummary(
        item.steps.find((s) => s.status === "running")?.text,
        title,
        m,
      );
      if (liveTodo?.quality === "intent") {
        todoStep = liveTodo.phrase;
      } else {
        todoStep = null;
        if (liveTodo !== null) activeSpecificTool ??= liveTodo.phrase;
      }
      continue;
    }

    if (item.type === "reasoning") {
      if (heading === null) {
        const extracted = reasoningHeading(item.text, title, m);
        if (extracted !== null) {
          heading = { phrase: extracted, index: i, active: active || item.streaming };
        }
      }
      continue;
    }

    if (item.type === "assistant_message" || item.type === "proposed_plan") {
      if (active || item.streaming) {
        const label =
          item.type === "proposed_plan" ? m(msg("Drafting plan")) : m(msg("Writing response"));
        if (item.type === "assistant_message" && item.phase === "commentary") {
          commentaryReply ??= label;
        } else {
          finalReply ??= label;
        }
      }
      continue;
    }

    const summary = toolSummary(item, m);
    if (!summary || (title && !matterSubagentDetail(summary.phrase, title))) continue;
    const phrase = conciseLivePhrase(summary.phrase);

    if (active) {
      if (summary.quality === "intent") {
        activeModelTool ??= { phrase, index: i };
      } else if (summary.quality === "tool") {
        activeSpecificTool ??= phrase;
      } else {
        activeGenericTool ??= phrase;
      }
    } else if (i >= items.length - 3 && item.status === "completed") {
      if (summary.quality === "tool" || summary.quality === "intent") {
        recentSpecificTool ??= phrase;
      } else {
        recentGenericTool ??= phrase;
      }
    }
  }

  if (todoStep) {
    return { phrase: todoStep, quality: "intent" };
  }
  const hasActiveTool =
    activeModelTool !== null || activeSpecificTool !== null || activeGenericTool !== null;
  if (finalReply !== null && !hasActiveTool) {
    return { phrase: finalReply, quality: "intent" };
  }
  if (activeModelTool !== null && heading !== null) {
    if (heading.active && heading.index > activeModelTool.index) {
      return { phrase: heading.phrase, quality: "intent" };
    }
    return { phrase: activeModelTool.phrase, quality: "intent" };
  }
  if (activeModelTool !== null) {
    return { phrase: activeModelTool.phrase, quality: "intent" };
  }
  if (heading !== null) {
    return { phrase: heading.phrase, quality: "intent" };
  }
  if (activeSpecificTool !== null) {
    return { phrase: activeSpecificTool, quality: "tool" };
  }
  if (recentSpecificTool !== null && finalReply === null) {
    return { phrase: recentSpecificTool, quality: "tool" };
  }
  if (activeGenericTool !== null) {
    return { phrase: activeGenericTool, quality: "generic" };
  }
  if (recentGenericTool !== null && finalReply === null) {
    return { phrase: recentGenericTool, quality: "generic" };
  }
  const fallbackReply = finalReply ?? commentaryReply;
  return fallbackReply ? { phrase: fallbackReply, quality: "intent" } : null;
}

/** Only inspect the current run. Intent beats low-level tool mechanics; generic fallbacks are last resort. */
export function deriveLiveActivityPhrase(
  projection: LiveActivityProjection,
  title?: string,
  m: M = mSource,
): string | null {
  return deriveLiveActivitySummary(projection, title, m)?.phrase ?? null;
}

/** True when Tier 1 already has real intent so Tier 2 narration must spend zero tokens. */
export function liveActivityHasStrongIntent(
  projection: LiveActivityProjection,
  title?: string,
  m: M = mSource,
): boolean {
  return deriveLiveActivitySummary(projection, title, m)?.quality === "intent";
}

/**
 * Merges Tier 1 summary with an optional Tier 2 server-narrated intent phrase:
 * Tier 1 `"intent"` ALWAYS wins; otherwise Tier 2 narrated intent beats tool/generic fallbacks.
 */
export function resolveLiveActivityPhrase(
  tier1: LiveActivitySummary | null,
  tier2Phrase: string | null | undefined,
  title?: string,
): string | null {
  if (tier1?.quality === "intent") return tier1.phrase;
  const narrated = cleanIntentLabel(matterSubagentDetail(tier2Phrase, title));
  if (narrated) return conciseLivePhrase(gerundizePhrase(narrated));
  return tier1?.phrase ?? null;
}
