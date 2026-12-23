import { extractToolActivityPresentation } from "@t3tools/client-runtime/work-log/tool-presentation";
import type {
  WorkLogPresentationEntry,
  WorkLogToolLifecycleStatus,
} from "@t3tools/client-runtime/work-log/presentation";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../../../../i18n/messages";
import { workEntryRowLabel } from "@t3tools/client-runtime/work-log/thread-feed";

function lifecycle(item: OrchestrationV2TurnItem): WorkLogToolLifecycleStatus {
  switch (item.status) {
    case "pending":
    case "running":
    case "waiting":
      return "inProgress";
    case "idle":
      return "idle";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
      return item.toolNonExecutionKind === "declined" ? "declined" : "stopped";
  }
}

function buildWorkEntry(item: OrchestrationV2TurnItem): WorkLogPresentationEntry {
  const title = item.title?.trim() || null;
  const common = {
    ...extractToolActivityPresentation(item),
    id: item.id,
    createdAt: DateTime.formatIso(item.startedAt ?? item.updatedAt),
    label: title ?? "",
    tone: item.type === "reasoning" ? ("thinking" as const) : ("tool" as const),
    itemType: item.type,
    toolLifecycleStatus: lifecycle(item),
    structuredPayload: item,
  };
  switch (item.type) {
    case "command_execution":
      return { ...common, command: item.input, rawCommand: item.input, toolData: item };
    case "file_change":
      return {
        ...common,
        changedFiles: item.changes?.length
          ? item.changes.map((change) => change.path)
          : [item.fileName],
        toolData: item,
      };
    case "file_search":
      return { ...common, ...(item.pattern ? { detail: item.pattern } : {}), toolData: item };
    case "web_search":
      return {
        ...common,
        ...(item.patterns?.length ? { detail: item.patterns.join(", ") } : {}),
        toolData: item,
      };
    case "dynamic_tool":
      return {
        ...common,
        toolTitle: title ?? item.toolName ?? undefined,
        toolData: { input: item.input, output: item.output },
      };
    default:
      return { ...common, toolData: item };
  }
}

const workEntries = new WeakMap<OrchestrationV2TurnItem, WorkLogPresentationEntry>();

/** The work log's entry for a turn item, with only the fields its label and outcome read. */
export function chatWorkEntry(item: OrchestrationV2TurnItem): WorkLogPresentationEntry {
  let entry = workEntries.get(item);
  if (!entry) {
    entry = buildWorkEntry(item);
    workEntries.set(item, entry);
  }
  return entry;
}

/**
 * A work step's one-line label, as the classic work log words it (the command, the file read,
 * the search, the tool's own label).
 */
export function chatWorkLabel(
  item: OrchestrationV2TurnItem,
  workspaceRoot: string | null,
  resolve: MessageResolver,
): string {
  const title = item.title?.trim() || null;
  const entry = chatWorkEntry(item);
  // Reasoning reads as Thinking or Thought; its text belongs to the reply, not the row.
  const label = workEntryRowLabel(entry, item.type === "reasoning", resolve).trim();
  // Files read as paths inside the chat's folder; a command keeps the text it ran.
  const root = workspaceRoot?.replace(/\/+$/, "");
  const shown =
    root && item.type !== "command_execution" ? label.replaceAll(`${root}/`, "") : label;
  return shown || title || resolve(msg({ context: "noun, one agent action" })`Step`);
}
