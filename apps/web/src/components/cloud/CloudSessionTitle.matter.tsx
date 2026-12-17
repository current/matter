import { useGT } from "gt-react";
import { type KeyboardEvent, useRef, useState } from "react";

import type { MatterApiConfig } from "../../addons/matterApi";
import { WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import { renameCloudSession } from "./cloudSessionCommands";

/**
 * A cloud chat's title, renamed in place like a thread's (double-click, or Rename… in More):
 * the new title shows at once and stays until the session reports it, or the rename fails.
 */
export function CloudSessionTitle({
  config,
  sessionId,
  instanceId,
  title,
  renaming,
  onRenamingChange,
}: {
  config: MatterApiConfig | null;
  sessionId: string;
  instanceId: string | null;
  title: string;
  renaming: boolean;
  onRenamingChange: (renaming: boolean) => void;
}) {
  const gt = useGT();
  const [pending, setPending] = useState<string | null>(null);
  const committedRef = useRef(false);
  // The session reports the new title: from here on, follow the session again.
  if (pending !== null && pending === title) setPending(null);
  const shown = pending ?? title;

  const commit = (value: string) => {
    committedRef.current = true;
    onRenamingChange(false);
    const next = value.trim();
    if (config === null || next === "" || next === shown) return;
    setPending(next);
    void renameCloudSession(config, { sessionId, instanceId }, next, {
      renameFailed: gt`Failed to rename thread`,
    }).then((error) => {
      if (error !== null) setPending(null);
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commit(event.currentTarget.value);
    } else if (event.key === "Escape") {
      event.preventDefault();
      committedRef.current = true;
      onRenamingChange(false);
    }
  };

  if (renaming) {
    return (
      <input
        autoFocus
        dir="auto"
        aria-label={gt`Thread title`}
        data-matter-thread-rename
        className="min-w-0 flex-1 rounded-sm bg-transparent text-sm font-medium text-foreground outline-none ring-1 ring-inset ring-ring/50 focus:ring-ring"
        defaultValue={shown}
        onFocus={(event) => {
          committedRef.current = false;
          event.currentTarget.select();
        }}
        onBlur={(event) => {
          if (!committedRef.current) commit(event.currentTarget.value);
        }}
        onKeyDown={onKeyDown}
      />
    );
  }
  return (
    <h1
      className="min-w-0"
      onDoubleClick={config === null ? undefined : () => onRenamingChange(true)}
    >
      <WorkspaceBreadcrumbText>{shown}</WorkspaceBreadcrumbText>
    </h1>
  );
}
