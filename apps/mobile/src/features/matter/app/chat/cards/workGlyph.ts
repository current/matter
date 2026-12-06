import type { MatterAiStatusPhase } from "@t3tools/client-runtime/matter/ai-status";
import {
  toolGroupAction,
  type ToolGroupAction,
} from "@t3tools/client-runtime/work-log/presentation";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import type { SFSymbol, SymbolWeight } from "expo-symbols";

import { PullRequestGlyph } from "../../../../pull-requests/pullRequestGlyphs";
import { toolEntry } from "./chatAiStatus";

/**
 * The work log's glyphs: one outline symbol per kind of step, at the sidebar's weight and its
 * glyph-to-text ratio, so the two read as one set. The live status row uses the same symbol for
 * the same work.
 */
export const WORK_GLYPH_WEIGHT: SymbolWeight = "medium";

const THINKING: SFSymbol = "brain";

const ACTION_GLYPHS: Record<ToolGroupAction, SFSymbol> = {
  read: "doc.text",
  edit: "pencil.line",
  command: "apple.terminal",
  "file-search": "doc.text.magnifyingglass",
  "code-search": "magnifyingglass",
  search: "globe",
  browser: "safari",
  device: "iphone",
  "thread-create": "person.2",
  "link-pr": PullRequestGlyph.pullRequest,
  "unlink-pr": PullRequestGlyph.pullRequest,
  "list-prs": PullRequestGlyph.pullRequest,
  "watch-pr": PullRequestGlyph.pullRequest,
  "unwatch-pr": PullRequestGlyph.pullRequest,
  other: "wrench.and.screwdriver",
  update: "ellipsis.circle",
};

const TOOL_TYPES: ReadonlySet<string> = new Set([
  "command_execution",
  "file_change",
  "file_search",
  "web_search",
  "dynamic_tool",
]);

// Items are immutable snapshots, so each one is classified once however often its row renders.
const cache = new WeakMap<OrchestrationV2TurnItem, SFSymbol>();

/** A step's glyph: what it did (read, edit, search…), not only its wire type. */
export function workStepGlyph(item: OrchestrationV2TurnItem): SFSymbol {
  if (item.type === "reasoning") return THINKING;
  if (item.type === "subagent" || item.type === "thread_created") return "person.2";
  if (!TOOL_TYPES.has(item.type)) return "circle.dotted";
  const cached = cache.get(item);
  if (cached) return cached;
  const action = toolGroupAction(toolEntry(item));
  const delegated =
    action === "other" &&
    item.type === "dynamic_tool" &&
    resolveT3McpToolDefinition(item.toolName, item.input)?.summaryAction === "delegate";
  const glyph = delegated ? "person.2" : ACTION_GLYPHS[action];
  cache.set(item, glyph);
  return glyph;
}

/** The live status row's glyph per phase, from the same set as the steps it summarizes. */
export const PHASE_GLYPHS: Record<Exclude<MatterAiStatusPhase, "input">, SFSymbol> = {
  thinking: THINKING,
  searching: "magnifyingglass",
  reading: ACTION_GLYPHS.read,
  browsing: ACTION_GLYPHS.browser,
  editing: ACTION_GLYPHS.edit,
  running: ACTION_GLYPHS.command,
  delegating: "person.2",
  working: "gearshape",
  writing: "text.cursor",
  compacting: "arrow.down.right.and.arrow.up.left",
  setup: "folder.badge.gearshape",
};
