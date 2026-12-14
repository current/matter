import type { EnvironmentThreadStructure } from "@t3tools/client-runtime/state/models";
import type { RunId, ScopedThreadRef } from "@t3tools/contracts";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import { useGT } from "gt-react";
import { MonitorIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useQuietThreadProjection, useThreadError, useThreadStatus } from "../../../state/entities";
import { Button } from "../../ui/button";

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

export function MatterBotComputerLink({
  threadRef,
  runId,
  onOpen,
}: {
  threadRef: ScopedThreadRef;
  runId: RunId | null;
  onOpen: () => void;
}) {
  const detail = useQuietThreadProjection(threadRef);
  const status = useThreadStatus(threadRef);
  const error = useThreadError(threadRef);
  if (!detail || status !== "live" || error) return null;
  return <ComputerLink run={browserTurn(detail, threadRef, runId)} onOpen={onOpen} />;
}

function ComputerLink({ run, onOpen }: { run: RunId | null; onOpen: () => void }) {
  const gt = useGT();
  // A call already present on entry or reconnect counts as seen. Opening Computer can wake it.
  const [seen, setSeen] = useState(run);
  if (!run || seen === run) return null;
  return (
    <div className="flex items-center gap-0.5 px-3 pt-1">
      <Button
        variant="ghost-muted"
        size="compact"
        onClick={() => {
          setSeen(run);
          onOpen();
        }}
      >
        <MonitorIcon aria-hidden />
        {gt`Open Computer`}
      </Button>
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label={gt`Dismiss Computer shortcut`}
        onClick={() => setSeen(run)}
      >
        <XIcon aria-hidden />
      </Button>
    </div>
  );
}
