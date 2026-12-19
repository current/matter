import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { collectToolFilePaths } from "@t3tools/shared/toolActivity";
import { fileDisplayName } from "@t3tools/shared/path";
import { mSource, msg, type M } from "gt-i18n";

import { commandProgramName } from "../work-log/commandLabel.ts";
import { matterSubagentDetail } from "./subagentRows.ts";

export interface LiveActivityProjection {
  readonly runs: ReadonlyArray<{ readonly id: string; readonly status?: string }>;
  readonly visibleTurnItems: ReadonlyArray<{ readonly item: Item }>;
}

const GERUNDS: Record<string, string> = {
  audit: "Auditing",
  build: "Building",
  capture: "Capturing",
  check: "Checking",
  compare: "Comparing",
  create: "Creating",
  debug: "Debugging",
  draft: "Drafting",
  edit: "Editing",
  explore: "Exploring",
  find: "Finding",
  fix: "Fixing",
  get: "Getting",
  inspect: "Inspecting",
  install: "Installing",
  list: "Listing",
  load: "Loading",
  open: "Opening",
  plan: "Planning",
  read: "Reading",
  render: "Rendering",
  review: "Reviewing",
  run: "Running",
  search: "Searching",
  test: "Testing",
  update: "Updating",
  validate: "Validating",
  verify: "Verifying",
  write: "Writing",
};

function concise(text: string) {
  const chars = Array.from(text.slice(0, 90));
  return chars.length <= 44 ? text : chars.slice(0, 43).join("").trimEnd() + "…";
}

const SHELL = /[$|;=<>\r\n]|&&|(?:^|\s)--?\w|^(?:cd|env|export|sudo|bash|sh|zsh)\b|\bmcp[_.-]/i;
const GENERIC =
  /^(?:working|thinking|running(?: command)?|executing(?: command)?|command execution|tool call|bash|shell|subagent|pending|in progress)$/i;

function clean(text: string | null | undefined) {
  const line = text
    ?.replace(/`/g, "")
    .replace(/^\*\*(.+)\*\*$/, "$1")
    .trim()
    .replace(/[.:…]+$/, "")
    .trim();
  return !line || SHELL.test(line) || GENERIC.test(line) ? null : line;
}

function gerund(line: string) {
  return line.replace(/^([a-z]+)\s+/i, (prefix, verb: string) => {
    const form = GERUNDS[verb.toLowerCase()];
    return typeof form === "string" ? form + " " : prefix;
  });
}

export function liveProgressPhrase(
  text: string | null | undefined,
  title?: string,
  m: M = mSource,
): string | null {
  if (!text) return null;
  for (const raw of text.split(/\r?\n/)) {
    const command = raw.trim().replace(/^(?:Running|Executing)\s+/i, "");
    if (
      /^(?:git|vp|npm|pnpm|yarn|rg|grep|npx|xcrun|agent-device|playwright|vitest|pytest)\s/i.test(
        command,
      )
    ) {
      const summary = commandPhrase(command, m);
      if (matterSubagentDetail(summary, title)) return concise(summary);
      continue;
    }
    const line = clean(matterSubagentDetail(raw, title));
    if (!line) continue;
    const phrase = gerund(line);
    return concise(
      /^Running\s/i.test(raw) && !/^\w+ing\b/i.test(phrase) ? "Running " + phrase : phrase,
    );
  }
  return null;
}

function reasoningHeading(text: string, title: string | undefined, m: M) {
  for (const match of Array.from(
    text.matchAll(/^[ \t]*(?:#{1,6}[ \t]+([^\n]+)|\*\*([^\n]+?)\*\*)/gm),
  ).reverse()) {
    const line = clean(match[1] ?? match[2]);
    if (line && line.length <= 48) {
      const phrase = liveProgressPhrase(line, title, m);
      if (phrase) return phrase;
    }
  }
  return null;
}

function filePhrase(path: string | undefined, edit: boolean, m: M, count = 1) {
  if (count > 1) return m(msg`Updating ${{ count }} files`);
  const file = path && clean(fileDisplayName(path));
  if (!file) return edit ? m(msg("Editing files")) : m(msg("Reading files"));
  if (edit) return m(msg`Editing ${{ file }}`);
  return /\.(?:png|jpe?g|webp|gif|svg)$/i.test(file)
    ? m(msg`Viewing ${{ file }}`)
    : m(msg`Reading ${{ file }}`);
}

function searchPhrase(pattern: string | undefined, web: boolean, m: M) {
  if (pattern && /^https?:\/\//i.test(pattern)) {
    try {
      const domain = new URL(pattern).hostname.replace(/^www\./, "");
      return m(msg`Reading ${{ domain }}`);
    } catch {
      return m(msg("Searching the web"));
    }
  }
  const query = clean(pattern?.startsWith("/") ? fileDisplayName(pattern) : pattern);
  if (query) return m(msg`Searching ${{ query }}`);
  return web ? m(msg("Searching the web")) : m(msg("Searching codebase"));
}

function familyPhrase(name: string, m: M) {
  if (/^device_(?:screenshot|capture)/.test(name)) return m(msg("Capturing screenshot"));
  if (name.startsWith("device_")) return m(msg("Testing on simulator"));
  if (name.startsWith("preview_")) return m(msg("Verifying in browser"));
  if (name.startsWith("design_")) return m(msg("Updating design"));
  if (name.startsWith("pull_request_")) return m(msg("Reviewing pull request"));
  if (name === "ci_logs") return m(msg("Checking CI logs"));
  if (name.startsWith("ci_")) return m(msg("Checking CI"));
  if (name.startsWith("t3_thread_")) return m(msg("Checking thread"));
  return null;
}

function commandPhrase(input: string, m: M, ...labels: (string | null | undefined)[]) {
  for (const label of labels) {
    const line = clean(label);
    if (!line || line.length > 48 || line === input.trim()) continue;
    const phrase = gerund(line);
    if (
      /^\w+ing\s/i.test(phrase) &&
      !/^(?:running|executing) (?:git|vp|npm|pnpm|yarn|bash|command|mcp_|\/)\b/i.test(phrase)
    )
      return phrase;
  }

  const cmd = input.slice(0, 4096);
  const program = commandProgramName(cmd);
  if (program && /^(?:rg|grep|find|fd)$/.test(program)) return m(msg("Searching codebase"));
  const git = program === "git" ? cmd.match(/\bgit\s+(?:-C\s+\S+\s+)?([\w-]+)/)?.[1] : undefined;
  switch (git) {
    case "grep":
      return m(msg("Searching codebase"));
    case "status":
      return m(msg("Checking git status"));
    case "diff":
    case "log":
    case "show":
    case "blame":
    case "branch":
      return m(msg("Inspecting git changes"));
    case "commit":
      return m(msg("Committing changes"));
    case "push":
      return m(msg("Pushing branch"));
    case "rebase":
    case "cherry-pick":
    case "merge":
    case "checkout":
    case "switch":
      return m(msg("Updating branch"));
  }
  if (/\b(?:agent-device|simctl|devicectl|device_open|device_screenshot)\b/.test(cmd)) {
    return /screenshot/.test(cmd) ? m(msg("Capturing screenshot")) : m(msg("Testing on simulator"));
  }
  if (/\b(?:playwright|preview_\w+)\b/.test(cmd)) return m(msg("Verifying in browser"));
  if (
    /\b(?:vitest|jest|pytest|xctest|(?:vp|cargo|go|npm|pnpm|yarn|bun) (?:run )?test)\b/.test(cmd)
  ) {
    const file = cmd.match(
      /(?:^|[\s/"'])([\w.-]+\.(?:test|spec)\.[\w]+|test_[\w.-]+\.py|[\w.-]+_test\.(?:go|py)|\w+Tests\.swift)\b/,
    )?.[1];
    return file ? m(msg`Testing ${{ file }}`) : m(msg("Running tests"));
  }
  if (/\b(?:fmt|prettier|biome format|format)\b/.test(cmd)) return m(msg("Verifying formatting"));
  if (/\b(?:vp (?:run )?check|typecheck|lint|tsc|oxlint|eslint|knip|biome)\b/.test(cmd))
    return m(msg("Checking types & lint"));
  if (/\b(?:xcodebuild|pod install|mobile:install ios)\b/.test(cmd))
    return m(msg("Building iOS app"));
  if (/\b(?:mobile:install|(?:vp|vite|npm|pnpm|yarn|cargo) (?:run )?build)\b/.test(cmd))
    return m(msg("Building project"));
  if (/\bci_logs\b/.test(cmd)) return m(msg("Checking CI logs"));
  if (/\b(?:gh pr|pull_request_\w+)\b/.test(cmd)) return m(msg("Checking pull request"));
  if (/\b(?:rg|grep|find|fd)\b/.test(cmd)) return m(msg("Searching codebase"));
  if (/\b(?:(?:vp|pnpm|npm|yarn) (?:i|install|add)|yarn\s*$)\b/.test(cmd))
    return m(msg("Installing dependencies"));
  return program && /^[a-z][\w.-]{0,25}$/i.test(program) && !/^mcp_/i.test(program)
    ? m(msg`Running ${{ program }}`)
    : m(msg("Running command"));
}

function argumentsOf(input: unknown): Record<string, unknown> {
  if (typeof input === "string" && input.trimStart().startsWith("{")) {
    try {
      input = JSON.parse(input);
    } catch {
      return {};
    }
  }
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {};
}

function delegation(progress: string | undefined, title: string | null | undefined, m: M) {
  const role = clean(title);
  return (
    liveProgressPhrase(progress, title ?? undefined, m) ??
    (role ? m(msg`Delegating ${{ role }}`) : m(msg("Running subagent")))
  );
}

function dynamicPhrase(item: Extract<Item, { type: "dynamic_tool" }>, m: M) {
  const args = argumentsOf(item.input);
  const field = (...names: string[]) => {
    for (const key of names) {
      const value = args[key];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  };
  const name = (resolveT3McpToolId(item.toolName) ?? item.toolName ?? "")
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/^mcp__(?:.+?)__|^mcp_t3[-_]code_|^mcp_/, "")
    .replace(/[-. ]+/g, "_");
  const paths = collectToolFilePaths(args);
  const path =
    item.viewedImagePath ??
    field("Path", "AbsolutePath", "TargetFile") ??
    paths[0] ??
    item.title?.match(/^(?:read|view|edit|write)(?:ing)?\s+(.+)$/i)?.[1];
  if (item.viewedImagePath || /^(?:read|view|read_file|view_file|file_read|view_image)$/.test(name))
    return filePhrase(path, false, m);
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
    return filePhrase(files[0] ?? path, true, m, files.length || paths.length);
  }
  if (/^(?:file_search|grep_search|find_by_name|grep|glob)$/.test(name)) {
    return searchPhrase(
      field("pattern", "Pattern", "query", "Query", "SearchPath", "path"),
      false,
      m,
    );
  }
  if (/^(?:web_search|search_web|read_url_content|web_fetch|fetch)$/.test(name)) {
    return searchPhrase(field("url", "Url", "URL", "query", "Query"), true, m);
  }
  if (/^(?:command_execution|run_command|exec_command|shell|bash)$/.test(name)) {
    return commandPhrase(
      field("command", "CommandLine", "cmd") ?? (typeof item.input === "string" ? item.input : ""),
      m,
      field("toolSummary", "description"),
      item.title,
    );
  }
  if (/^(?:subagent|delegate_task|invoke_subagent)$/.test(name)) {
    return delegation(field("progress"), field("title", "Role", "role") ?? item.title, m);
  }
  const known = familyPhrase(name, m);
  if (known) return known;
  const tool = name.replace(/_+/g, " ").trim();
  if (!tool || tool === "tool call" || !/^[\w ]+$/.test(tool)) return m(msg("Using tool"));
  const phrase = gerund(tool);
  return phrase === tool ? m(msg`Using ${{ tool }}`) : phrase;
}

function toolPhrase(item: Item, m: M) {
  switch (item.type) {
    case "command_execution":
      return commandPhrase(item.input, m, item.description, item.title);
    case "file_change":
      return filePhrase(item.changes?.[0]?.path ?? item.fileName, true, m, item.changes?.length);
    case "file_search":
      return searchPhrase(item.pattern, false, m);
    case "web_search":
      return searchPhrase(item.patterns?.[0], true, m);
    case "dynamic_tool":
      return dynamicPhrase(item, m);
    case "subagent":
      return delegation(item.progress, item.title, m);
    default:
      return null;
  }
}

/** Only inspect the current run. A new answer ends the short hold after a completed tool. */
export function deriveLiveActivityPhrase(
  projection: LiveActivityProjection,
  title?: string,
  m: M = mSource,
): string | null {
  const latest = projection.runs.at(-1);
  if (latest?.status && latest.status !== "running" && latest.status !== "waiting") return null;
  const run = latest?.id;
  const items = projection.visibleTurnItems;
  let heading: string | null = null;
  let step: string | null | undefined;
  let recent: string | null = null;
  let reply: string | null = null;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!.item;
    if (run && item.runId && item.runId !== run) break;
    const active =
      item.status === "running" || item.status === "pending" || item.status === "waiting";
    if (item.type === "todo_list" && step === undefined) {
      step = liveProgressPhrase(item.steps.find((s) => s.status === "running")?.text, title, m);
    } else if (item.type === "reasoning" && (active || item.streaming)) {
      heading ??= reasoningHeading(item.text, title, m);
    } else if (item.type === "assistant_message" || item.type === "proposed_plan") {
      if (active || item.streaming)
        reply ??=
          item.type === "proposed_plan" ? m(msg("Drafting plan")) : m(msg("Writing response"));
    } else if (
      active ||
      (!recent &&
        !reply &&
        !heading &&
        !step &&
        i >= items.length - 3 &&
        item.status === "completed")
    ) {
      const phrase = toolPhrase(item, m);
      if (!phrase || (title && !matterSubagentDetail(phrase, title))) continue;
      if (active) return concise(phrase);
      recent = concise(phrase);
    }
  }
  return heading ?? step ?? recent ?? reply;
}
