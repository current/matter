import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";

/** The run, when it is live and has used the browser (`preview_open`, `preview_act` or `preview_navigate`). */
export function browserTurn(
  detail: EnvironmentThreadStructure,
  ref: ScopedThreadRef,
  runId: RunId | null,
) {
  const { projection } = detail;
  if (!runId || detail.environmentId !== ref.environmentId || projection.thread.id !== ref.threadId)
    return null;
  const run = projection.runs.findLast((entry) => entry.id === runId);
  if (
    !run ||
    run.threadId !== ref.threadId ||
    run.status !== "running" ||
    run.completedAt !== null ||
    run.userMessageId?.startsWith("matter-room:")
  )
    return null;

  const match = projection.visibleTurnItems.findLast(({ visibility, sourceThreadId, item }) => {
    if (
      item.runId !== runId ||
      item.threadId !== ref.threadId ||
      item.type !== "dynamic_tool" ||
      visibility !== "local" ||
      sourceThreadId !== ref.threadId ||
      item.toolNonExecutionKind ||
      (item.status !== "running" && item.status !== "completed")
    )
      return false;
    const tool = resolveT3McpToolId(item.toolName);
    if (tool === "preview_act" || tool === "preview_navigate") return true;
    if (tool !== "preview_open") return false;
    const input = item.input;
    return !(
      input &&
      typeof input === "object" &&
      (("open" in input && input.open === false) || ("show" in input && input.show === false))
    );
  });
  return match ? runId : null;
}
