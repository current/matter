import type { OrchestrationV2TurnItem as Item } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { fileDisplayName } from "./path.ts";

const LIVE_ACTIVITY_GERUNDS: Readonly<Record<string, string>> = {
  add: "Adding",
  analyze: "Analyzing",
  audit: "Auditing",
  build: "Building",
  capture: "Capturing",
  check: "Checking",
  clean: "Cleaning",
  compare: "Comparing",
  create: "Creating",
  debug: "Debugging",
  design: "Designing",
  diagnose: "Diagnosing",
  draft: "Drafting",
  edit: "Editing",
  examine: "Examining",
  explore: "Exploring",
  extract: "Extracting",
  find: "Finding",
  fix: "Fixing",
  get: "Getting",
  handle: "Handling",
  implement: "Implementing",
  inspect: "Inspecting",
  install: "Installing",
  investigate: "Investigating",
  list: "Listing",
  load: "Loading",
  look: "Looking",
  map: "Mapping",
  measure: "Measuring",
  migrate: "Migrating",
  open: "Opening",
  parse: "Parsing",
  plan: "Planning",
  polish: "Polishing",
  profile: "Profiling",
  read: "Reading",
  refactor: "Refactoring",
  refine: "Refining",
  remove: "Removing",
  render: "Rendering",
  resolve: "Resolving",
  review: "Reviewing",
  run: "Running",
  search: "Searching",
  simplify: "Simplifying",
  sync: "Syncing",
  test: "Testing",
  trace: "Tracing",
  trim: "Trimming",
  tune: "Tuning",
  update: "Updating",
  validate: "Validating",
  verify: "Verifying",
  wire: "Wiring",
  write: "Writing",
};

const SHELL_SYNTAX =
  /[$|;=<>\r\n]|&&|(?:^|\s)--?\w|^(?:cd|env|export|sudo|bash|sh|zsh)\b|\bmcp[_.-]/i;
const GENERIC_ACTIVITY =
  /^(?:working|thinking|processing|running(?: (?:a |the )?(?:shell |bash |zsh |terminal |cli )?command)?|executing(?: (?:a |the )?(?:shell |bash |zsh |terminal |cli )?command)?|run(?:ning)? (?:bash|shell|zsh|command)|execute(?: a)? command|command execution|tool call|using tool|bash|shell|subagent|pending|in progress|helper|status|none|null)$/i;
const CONVERSATIONAL_HEADING =
  /^(?:yes|no|ok|okay|note|wait|actually|hmm|now|next|first|second|third|finally|summary|important|update|context|background|observations?|analysis|details?|results?|conclusion|plan|step\s*\d*)$/i;
const STANDALONE_LEADIN =
  /^(?:(?:ok(?:ay)?|alright|so|now|next|first|let(?:'s| me)|i(?:'ll| will|'m going to| am going to| need to| should| want to)|we(?:'ll| will| need to| should))\s+)+/i;
const BARE_PRONOUN_INTENT =
  /^(?:checking|looking at|inspecting|reading|fixing|updating|testing|verifying|reviewing|debugging|exploring)\s+(?:this|that|it|them|here|now|next|more|again)$/i;
const RAW_TOOL_EXECUTION =
  /^(?:running|executing)\s+(?:git|vp|npm|pnpm|yarn|bash|sh|zsh|command|mcp_|\/)\b/i;

export function conciseLivePhrase(text: string): string {
  const chars = Array.from(text.slice(0, 90));
  return chars.length <= 44 ? text : chars.slice(0, 43).join("").trimEnd() + "…";
}

export function cleanIntentLabel(text: string | null | undefined): string | null {
  const line = text
    ?.replace(/`/g, "")
    .replace(/^\*\*(.+)\*\*$/, "$1")
    .trim()
    .replace(/[.:…]+$/, "")
    .trim();
  return !line || SHELL_SYNTAX.test(line) || GENERIC_ACTIVITY.test(line) ? null : line;
}

export function gerundizePhrase(line: string): string {
  return line.replace(/^([a-z]+)\s+/i, (prefix, verb: string) => {
    const form = LIVE_ACTIVITY_GERUNDS[verb.toLowerCase()];
    return typeof form === "string" ? form + " " : prefix;
  });
}

function isUsableHeading(line: string | null, maxLength: number): line is string {
  return (
    line !== null &&
    line.length >= 4 &&
    line.length <= maxLength &&
    !CONVERSATIONAL_HEADING.test(line) &&
    !BARE_PRONOUN_INTENT.test(line)
  );
}

/**
 * Extracts a concise intent heading from a reasoning block: prefers markdown `# Heading`,
 * whole-line `**Heading**`, or bold-prefix `**Heading** — ...` (newest first), then falls back
 * to a clean action-verb opening line without capturing rambling prose.
 */
export function extractReasoningIntentLine(text: string): string | null {
  if (!text) return null;
  const headingMatches = Array.from(
    text.matchAll(
      /^[ \t]*(?:#{1,6}[ \t]+([^\n]+)|\*\*([^*\n]{2,64}?)\*\*(?:[ \t]*(?:[:\-–—]|\.(?:\s|$)|$).*)$)/gm,
    ),
  );
  for (let i = headingMatches.length - 1; i >= 0; i -= 1) {
    const match = headingMatches[i]!;
    const raw = (match[1] ?? match[2] ?? "").trim();
    const cleaned = cleanIntentLabel(raw);
    if (isUsableHeading(cleaned, 52)) return cleaned;
  }

  // Fallback: a single short action-oriented first line when the provider emits no bold headings.
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return null;
  if (/^(?:[-*>]|\d+\.|```|#|\*\*)/.test(firstLine) || firstLine.includes("?")) return null;
  const sentence = firstLine.split(/\.\s+(?=[A-Z])/)[0]?.trim() ?? firstLine;
  const stripped = sentence.replace(STANDALONE_LEADIN, "").trim();
  const cleaned = cleanIntentLabel(stripped);
  if (!isUsableHeading(cleaned, 56)) return null;
  const phrase = gerundizePhrase(cleaned);
  if (!/^[A-Za-z]+ing\s+\S/.test(phrase)) return null;
  if (BARE_PRONOUN_INTENT.test(phrase) || RAW_TOOL_EXECUTION.test(phrase)) return null;
  const words = phrase.split(/\s+/);
  if (words.length < 2 || words.length > 8) return null;
  return phrase;
}

export function toolInputObject(input: unknown): Record<string, unknown> {
  if (typeof input === "string" && input.trimStart().startsWith("{")) {
    try {
      input = JSON.parse(input);
    } catch {
      return {};
    }
  }
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function firstStringField(
  args: Record<string, unknown>,
  ...names: ReadonlyArray<string>
): string | undefined {
  for (const key of names) {
    const value = args[key];
    if (typeof value === "string" && value.trim().length > 0) return value.trim();
  }
  return undefined;
}

/**
 * Extracts an explicit model-authored intent label (`description` / `toolSummary`, or a clean
 * human `title` on `command_execution`). Rejects raw shell text, generic labels, and command echoes.
 */
export function extractModelToolSummary(item: Item): string | null {
  if (item.type === "command_execution") {
    const trimmedInput = item.input.trim();
    const candidates: ReadonlyArray<{
      readonly value: string | null | undefined;
      readonly explicit: boolean;
    }> = [
      { value: item.description, explicit: true },
      { value: item.title, explicit: false },
    ];
    for (const candidate of candidates) {
      const summary = normalizeModelSummary(candidate.value, trimmedInput, candidate.explicit);
      if (summary !== null) return summary;
    }
    return null;
  }

  if (item.type === "dynamic_tool") {
    const args = toolInputObject(item.input);
    const rawCmd =
      firstStringField(args, "command", "CommandLine", "cmd") ??
      (typeof item.input === "string" ? item.input : "");
    const rawTool = item.toolName ?? "";
    const explicitSummary = firstStringField(args, "toolSummary", "description", "summary");
    if (explicitSummary !== undefined) {
      const normalized = normalizeModelSummary(explicitSummary, rawCmd, true, rawTool);
      if (normalized !== null) return normalized;
    }
    if (
      item.title &&
      item.toolName &&
      /^(?:command_execution|run_command|exec_command|shell|bash)$/i.test(item.toolName)
    ) {
      return normalizeModelSummary(item.title, rawCmd, false, rawTool);
    }
  }

  return null;
}

function normalizeModelSummary(
  label: string | null | undefined,
  rawInput: string,
  explicitField: boolean,
  rawToolName = "",
): string | null {
  const line = cleanIntentLabel(label);
  if (!line || line.length > 52) return null;
  if (rawInput.length > 0 && line === rawInput.trim()) return null;
  if (rawToolName.length > 0 && line.toLowerCase() === rawToolName.toLowerCase()) return null;
  const phrase = gerundizePhrase(line);
  if (RAW_TOOL_EXECUTION.test(phrase) || BARE_PRONOUN_INTENT.test(phrase)) return null;
  if (/^[A-Za-z]+ing\s+\S/.test(phrase)) return phrase;
  if (!explicitField) return null;
  // Explicit `toolSummary` / `description` fields often use concise noun phrases ("Git status check").
  const words = phrase.split(/\s+/);
  if (words.length < 2 || words.length > 7) return null;
  if (/[\\/]/.test(phrase)) return null;
  return phrase;
}

const SHELL_WRAPPER_RE =
  /^(?:(?:\/[^\s'"]+\/)?(?:env\s+)?(?:\/[^\s'"]+\/)?(?:zsh|bash|sh|dash))\s+(?:-[a-zA-Z]*c[a-zA-Z]*)\s+(['"])([\s\S]+)\1\s*$/;

/** Unwraps `/bin/zsh -lc '...'` / `bash -lc "..."` shell wrappers (up to two layers). */
export function unwrapShellWrapper(input: string): string {
  let current = input.trim();
  for (let depth = 0; depth < 2; depth += 1) {
    const match = SHELL_WRAPPER_RE.exec(current);
    if (!match?.[2]) break;
    current = match[2].trim();
  }
  return current;
}

function stripLeadingShellSetup(cmd: string): string {
  let current = cmd.trim();
  for (let i = 0; i < 4; i += 1) {
    const stripped = current
      .replace(/^(?:cd|pushd)\s+(?:'[^']*'|"[^"]*"|[^\s;&|]+)\s*(?:&&|;)\s*/, "")
      .replace(
        /^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*=(?:'[^']*'|"[^"]*"|\S*)\s*(?:&&\s*|;\s*)?/,
        "",
      )
      .trim();
    if (stripped === current) break;
    current = stripped;
  }
  return current;
}

function splitSimpleArgs(segment: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i]!;
    if (quote !== null) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"' && i + 1 < segment.length) {
        current += segment[i + 1]!;
        i += 1;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = "";
      }
      continue;
    }
    if (ch === "|" || ch === ";" || ch === "&" || ch === ">" || ch === "<") break;
    current += ch;
  }
  if (current.length > 0) args.push(current);
  return args;
}

function looksLikePathTarget(token: string): boolean {
  if (!token || token === "-" || token.startsWith("-") || token.startsWith("$")) return false;
  if (/^\d+$/.test(token)) return false;
  return true;
}

export type ShellFileAction =
  | { readonly kind: "read"; readonly target: string }
  | { readonly kind: "edit"; readonly target: string }
  | { readonly kind: "inspect_dir"; readonly target: string | null };

const SIMPLE_FILE_READERS = new Set(["nl", "cat", "head", "tail", "bat", "less", "more", "wc"]);
const FILE_READER_VALUE_FLAGS = new Set(["-n", "-c", "-b", "-v", "-w", "-s", "-i", "-l", "-d"]);
const DIR_INSPECTORS = new Set(["ls", "ll", "tree", "exa", "eza"]);
const DIR_INSPECTOR_VALUE_FLAGS = new Set(["-L", "-I", "-P", "-T", "-w"]);

/**
 * Inspects unwrapped shell commands for file reads (`sed`/`nl`/`cat`/`head`/`tail`/`awk`),
 * in-place `sed -i` edits, directory listings (`ls`/`tree`), or inline `node -e`/`python3 -c`
 * file inspections.
 */
export function extractShellFileAction(input: string): ShellFileAction | null {
  const unwrapped = stripLeadingShellSetup(unwrapShellWrapper(input.slice(0, 4096)));
  if (!unwrapped) return null;
  // Inspect the leading command segment before any pipe or chained command.
  const firstSegment = unwrapped.split(/\s*(?:\|\||&&|\||;)\s*/)[0]?.trim() ?? "";
  const tokens = splitSimpleArgs(firstSegment);
  const rawProgram = tokens[0];
  if (!rawProgram) return null;
  const program = rawProgram.includes("/")
    ? rawProgram.slice(rawProgram.lastIndexOf("/") + 1)
    : rawProgram;

  if (program === "sed") {
    let inPlace = false;
    let hasExplicitScript = false;
    let seenScript = false;
    for (let i = 1; i < tokens.length; i += 1) {
      const tok = tokens[i]!;
      if (tok === "--") {
        const next = tokens[i + 1];
        if (next && looksLikePathTarget(next)) {
          return { kind: inPlace ? "edit" : "read", target: next };
        }
        return null;
      }
      if (tok === "-i" || tok === "--in-place") {
        inPlace = true;
        // BSD `sed -i ''` takes an empty backup-suffix arg when followed by '' or a short suffix before script.
        if (tokens[i + 1] === "") i += 1;
        continue;
      }
      if (tok.startsWith("-i") || tok.startsWith("--in-place=")) {
        inPlace = true;
        continue;
      }
      if (tok === "-e" || tok === "-f") {
        hasExplicitScript = true;
        i += 1;
        continue;
      }
      if (tok.startsWith("-")) continue;
      if (!hasExplicitScript && !seenScript) {
        seenScript = true;
        continue;
      }
      if (looksLikePathTarget(tok)) {
        return { kind: inPlace ? "edit" : "read", target: tok };
      }
    }
    return null;
  }

  if (program === "awk" || program === "gawk") {
    let hasExplicitProgram = false;
    let seenProgram = false;
    for (let i = 1; i < tokens.length; i += 1) {
      const tok = tokens[i]!;
      if (tok === "-f") {
        hasExplicitProgram = true;
        i += 1;
        continue;
      }
      if (tok === "-F" || tok === "-v") {
        i += 1;
        continue;
      }
      if (tok.startsWith("-")) continue;
      if (!hasExplicitProgram && !seenProgram) {
        seenProgram = true;
        continue;
      }
      if (looksLikePathTarget(tok)) return { kind: "read", target: tok };
    }
    return null;
  }

  if (SIMPLE_FILE_READERS.has(program)) {
    for (let i = 1; i < tokens.length; i += 1) {
      const tok = tokens[i]!;
      if (tok === "--") {
        const next = tokens[i + 1];
        return next && looksLikePathTarget(next) ? { kind: "read", target: next } : null;
      }
      if (FILE_READER_VALUE_FLAGS.has(tok)) {
        i += 1;
        continue;
      }
      if (tok.startsWith("-")) continue;
      if (looksLikePathTarget(tok)) return { kind: "read", target: tok };
    }
    return null;
  }

  if (DIR_INSPECTORS.has(program)) {
    for (let i = 1; i < tokens.length; i += 1) {
      const tok = tokens[i]!;
      if (tok === "--") {
        const next = tokens[i + 1];
        if (!next || next === "." || next === ".." || next === "/") {
          return { kind: "inspect_dir", target: null };
        }
        return { kind: "inspect_dir", target: cleanIntentLabel(fileDisplayName(next)) };
      }
      if (DIR_INSPECTOR_VALUE_FLAGS.has(tok)) {
        i += 1;
        continue;
      }
      if (tok.startsWith("-")) continue;
      if (tok === "." || tok === ".." || tok === "/") {
        return { kind: "inspect_dir", target: null };
      }
      return { kind: "inspect_dir", target: cleanIntentLabel(fileDisplayName(tok)) };
    }
    return { kind: "inspect_dir", target: null };
  }

  // Inline `node -e` / `python3 -c` snippets that directly read a named file.
  if (
    (program === "node" && tokens.includes("-e")) ||
    (/^python3?$/.test(program) && tokens.includes("-c"))
  ) {
    const fileMatch =
      /(?:readFileSync|readFile|open)\(\s*['"]([^'"\r\n]{2,160}\.[A-Za-z0-9]{1,10})['"]/.exec(
        unwrapped,
      );
    if (fileMatch?.[1]) {
      return { kind: "read", target: fileMatch[1] };
    }
  }

  return null;
}

export const GENERIC_COMMAND_PROGRAMS: ReadonlySet<string> = new Set([
  "sh",
  "bash",
  "zsh",
  "dash",
  "node",
  "python",
  "python3",
  "ruby",
  "perl",
  "curl",
  "wget",
  "jq",
  "echo",
  "printf",
  "mkdir",
  "rm",
  "cp",
  "mv",
  "touch",
  "sleep",
  "xargs",
  "tr",
  "cut",
  "sort",
  "uniq",
  "tee",
  "env",
  "chmod",
  "chown",
  "pwd",
  "which",
  "command",
]);

function isActiveStatus(status: Item["status"]): boolean {
  return status === "running" || status === "pending" || status === "waiting";
}

function isToolItemType(type: Item["type"]): boolean {
  return (
    type === "command_execution" ||
    type === "dynamic_tool" ||
    type === "file_change" ||
    type === "file_search" ||
    type === "web_search" ||
    type === "subagent"
  );
}

export interface CurrentRunIntentAnalysis {
  /** True when Tier 1 already has strong human intent (todo, reasoning heading, model tool summary, or streaming reply). */
  readonly hasStrongIntent: boolean;
  /** Number of tool calls in the current run that lack model-authored intent. */
  readonly lowLevelToolCount: number;
  /** True when an active generic/low-level command or tool has been running long enough on its own. */
  readonly hasActiveLowLevelTool: boolean;
  /** Earliest start timestamp (ms) of the currently running low-level tool, if any. */
  readonly activeLowLevelToolStartedAtMs: number | null;
  /** Deterministic fingerprint of the last 3 tool items in the current run, for dedupe. */
  readonly toolFingerprint: string;
  /** Last 4 tool items in the current run (oldest to newest) for compact narration digest. */
  readonly recentToolItems: ReadonlyArray<Item>;
  /** True when the run was launched by an unattended scheduled task, idle compaction, or workflow script. */
  readonly isUnattendedRun: boolean;
}

/**
 * Shared server/client intent analysis for a single active run. Guarantees Tier 2 spends zero
 * tokens whenever Tier 1 already produces strong intent.
 */
export function analyzeCurrentRunIntent(input: {
  readonly items: ReadonlyArray<Item>;
  readonly runId: string | null;
}): CurrentRunIntentAnalysis {
  const { items, runId } = input;
  let hasActiveReply = false;
  let hasActiveTodo = false;
  let seenTodo = false;
  let hasActiveModelToolSummary = false;
  let hasReasoningHeading = false;
  let lowLevelToolCount = 0;
  let hasActiveLowLevelTool = false;
  let activeLowLevelToolStartedAtMs: number | null = null;
  let isUnattendedRun = false;
  const toolItemsReversed: Item[] = [];

  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i]!;
    if (runId !== null && item.runId !== null && item.runId !== runId) break;
    const active = isActiveStatus(item.status);

    if (item.type === "user_message") {
      if (
        item.scheduledTaskId !== undefined ||
        item.idleCompaction !== undefined ||
        item.workflowScript === true
      ) {
        isUnattendedRun = true;
      }
      continue;
    }

    if (item.type === "todo_list" && !seenTodo) {
      seenTodo = true;
      const runningStep = item.steps.find((s) => s.status === "running");
      if (runningStep && cleanIntentLabel(runningStep.text) !== null) {
        hasActiveTodo = true;
      }
      continue;
    }

    if (item.type === "reasoning") {
      if (!hasReasoningHeading && extractReasoningIntentLine(item.text) !== null) {
        hasReasoningHeading = true;
      }
      continue;
    }

    if (item.type === "assistant_message" || item.type === "proposed_plan") {
      if (active || item.streaming) {
        hasActiveReply = true;
      }
      continue;
    }

    if (isToolItemType(item.type)) {
      toolItemsReversed.push(item);
      const modelSummary = extractModelToolSummary(item);
      if (active && modelSummary !== null) {
        hasActiveModelToolSummary = true;
      } else if (modelSummary === null) {
        lowLevelToolCount += 1;
        if (active && (item.type === "command_execution" || item.type === "dynamic_tool")) {
          hasActiveLowLevelTool = true;
          const startedAt = item.startedAt ?? item.updatedAt;
          const startedMs = DateTime.toEpochMillis(startedAt);
          if (activeLowLevelToolStartedAtMs === null || startedMs < activeLowLevelToolStartedAtMs) {
            activeLowLevelToolStartedAtMs = startedMs;
          }
        }
      }
    }
  }

  const recentTools = toolItemsReversed.slice(0, 4).reverse();
  const fingerprintItems = toolItemsReversed.slice(0, 3).reverse();
  const toolFingerprint = fingerprintItems
    .map((item) => `${item.id}:${item.type}:${item.status}`)
    .join("|");

  return {
    hasStrongIntent:
      hasActiveReply || hasActiveTodo || hasActiveModelToolSummary || hasReasoningHeading,
    lowLevelToolCount,
    hasActiveLowLevelTool,
    activeLowLevelToolStartedAtMs,
    toolFingerprint,
    recentToolItems: recentTools,
    isUnattendedRun,
  };
}
