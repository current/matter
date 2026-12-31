import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { T } from "gt-react";

import { useIsClaudeCloudThread } from "../lib/claudeCloudThread.matter";
import { cn } from "../lib/utils";

/** Says whose files a cloud thread's terminal shows: its worktree here, not the session's sandbox. */
export function ClaudeCloudTerminalNote({
  threadRef,
  className,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly className?: string;
}) {
  if (!useIsClaudeCloudThread(threadRef)) return null;
  return (
    <p className={cn("min-w-0 text-xs text-muted-foreground", className)}>
      <T>This machine’s copy, not the cloud machine’s</T>
    </p>
  );
}
