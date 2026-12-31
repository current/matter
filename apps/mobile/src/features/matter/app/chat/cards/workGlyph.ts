import type { MatterAiStatusPhase } from "@t3tools/client-runtime/matter/ai-status";
import {
  toolGroupAction,
  type ToolGroupAction,
} from "@t3tools/client-runtime/work-log/presentation";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { resolveT3McpToolDefinition } from "@t3tools/shared/t3McpToolPresentation";
import type { SFSymbol, SymbolWeight } from "expo-symbols";

import { PullRequestGlyph } from "../../../../pull-requests/pullRequestGlyphs";
import { matterSymbol } from "../../ui/matterGlyphs";
import { toolEntry } from "./chatAiStatus";

/**
 * The work log's glyphs: one symbol per kind of step, at the sidebar's weight and its
 * glyph-to-text ratio, so the two read as one set. The live status row uses the same symbol for
 * the same work.
 */
export const WORK_GLYPH_WEIGHT: SymbolWeight = "medium";

const THINKING: SFSymbol = "ellipsis";

const ACTION_GLYPHS: Record<ToolGroupAction, SFSymbol> = {
  read: matterSymbol("read"),
  edit: matterSymbol("edit"),
  command: matterSymbol("terminal"),
  "file-search": matterSymbol("search"),
  "code-search": matterSymbol("search"),
  search: matterSymbol("web"),
  browser: matterSymbol("browser"),
  device: matterSymbol("phone"),
  "thread-create": matterSymbol("subagent"),
  "link-pr": PullRequestGlyph.pullRequest,
  "unlink-pr": PullRequestGlyph.pullRequest,
  "list-prs": PullRequestGlyph.pullRequest,
  "watch-pr": PullRequestGlyph.pullRequest,
  "unwatch-pr": PullRequestGlyph.pullRequest,
  other: matterSymbol("tool"),
  update: "arrow.clockwise",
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
  if (item.type === "subagent" || item.type === "thread_created") return matterSymbol("subagent");
  if (!TOOL_TYPES.has(item.type)) return "circle";
  const cached = cache.get(item);
  if (cached) return cached;
  const action = toolGroupAction(toolEntry(item));
  const delegated =
    action === "other" &&
    item.type === "dynamic_tool" &&
    resolveT3McpToolDefinition(item.toolName, item.input)?.summaryAction === "delegate";
  const glyph = delegated ? matterSymbol("subagent") : ACTION_GLYPHS[action];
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
  delegating: matterSymbol("subagent"),
  working: "rays",
  writing: "text.alignleft",
  compacting: "arrow.down.forward.and.arrow.up.backward",
  setup: "folder",
};
