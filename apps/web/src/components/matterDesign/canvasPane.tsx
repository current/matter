import type { CanvasWork, ScopedThreadRef } from "@t3tools/contracts";
import { msg, useGT } from "gt-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { useComposerDraftStore } from "~/composerDraftStore";
import { m } from "~/i18n/messages";
import { cn } from "~/lib/utils";
import { useDebouncedValue } from "~/state/queries";

import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import {
  canvasWritesInFlight,
  getCanvasWork,
  invalidateCanvasSummaries,
  refetchCanvasWork,
  subscribeCanvasWrites,
  useCanvasCache,
  type CanvasCache,
} from "./canvasWorkCache";
import { CanvasPageMenu } from "./CanvasPageMenu";
import type { CanvasLibraryConnection } from "./useCanvasLibrary";
import { RenameDialog } from "./ui/RenameDialog";

/** Seeds a chat's composer with a canvas request (after any draft); the user sends it. */
export function askInChat(threadRef: ScopedThreadRef, prompt: string) {
  const store = useComposerDraftStore.getState();
  const current = store.getComposerDraft(threadRef)?.prompt?.trim();
  store.setPrompt(threadRef, current ? `${current}\n\n${prompt}` : prompt);
}

/** The archive of a work or folder offers Undo; a failed restore is reported. */
export function showCanvasArchiveUndo(
  cache: CanvasCache,
  input: { id: string; message: string; failedTitle: string },
) {
  const undo = async () => {
    try {
      await cache.api.update({ id: input.id, archived: false });
      await Promise.all([
        invalidateCanvasSummaries(cache),
        getCanvasWork(cache, input.id) ? refetchCanvasWork(cache, input.id) : undefined,
      ]);
      return true;
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: input.failedTitle,
        description: cause instanceof Error ? cause.message : undefined,
      });
      return false;
    }
  };
  const id = toastManager.add({
    type: "success",
    title: input.message,
    actionProps: {
      children: m(msg("Undo")),
      onClick: () => {
        toastManager.close(id);
        void undo();
      },
    },
  });
}

/** Writes pending this long show "Saving…", so quick ones never flicker in the header. */
const CANVAS_SAVING_DELAY_MS = 400;

/**
 * "saving" once this client's writes to the work have been pending a moment (until a moment
 * after they settle), "unsaved" while they wait for the connection to come back.
 */
function useCanvasSaveState(workId: string, disconnected: boolean): "saving" | "unsaved" | null {
  const cache = useCanvasCache();
  const pending = useSyncExternalStore(
    subscribeCanvasWrites,
    () => canvasWritesInFlight(cache, workId) > 0,
  );
  const saving = useDebouncedValue(pending, CANVAS_SAVING_DELAY_MS);
  if (pending && disconnected) return "unsaved";
  return saving ? "saving" : null;
}

/** After the title in the work's header: saved state, connection and read-only reasons. */
export function CanvasHeaderStatus({
  workId,
  readOnly,
  connection,
  onRestore,
}: {
  workId: string;
  readOnly: boolean;
  connection: CanvasLibraryConnection;
  /** An archived work's Restore, beside "Archived". */
  onRestore?: (() => Promise<void>) | undefined;
}) {
  const gt = useGT();
  const saveState = useCanvasSaveState(workId, connection.disconnected);
  const [restoring, setRestoring] = useState(false);
  const status = "shrink-0 ps-1 text-xs text-muted-foreground";
  return (
    <>
      {connection.disconnected && (
        <span
          role="status"
          data-canvas-header-status="disconnected"
          className={cn(status, "min-w-0 shrink truncate")}
        >
          {gt("Matter Design updates unavailable. Reconnecting…")}
        </span>
      )}
      {saveState && (
        <span role="status" data-canvas-header-status={saveState} className={status}>
          {saveState === "unsaved" ? gt("Unsaved changes") : gt("Saving…")}
        </span>
      )}
      {readOnly && (
        <span data-canvas-header-status="archived" className={status}>
          {gt("Archived", { $context: "state of a design canvas" })}
        </span>
      )}
      {readOnly && onRestore && (
        <Button
          variant="ghost"
          size="compact"
          data-canvas-header-restore=""
          disabled={restoring}
          onClick={() => {
            setRestoring(true);
            void onRestore().finally(() => setRestoring(false));
          }}
        >
          {gt("Restore", { $context: "unarchive a design canvas" })}
        </Button>
      )}
    </>
  );
}

/** Where the work is not shown yet: loading, a host without the canvas, or a failed load. */
export function CanvasStatus({
  connection,
  error,
  onRetry,
}: {
  connection: CanvasLibraryConnection;
  error: boolean;
  onRetry?: (() => void) | undefined;
}) {
  const gt = useGT();
  if (error && onRetry)
    return (
      <div
        className="m-auto flex flex-col items-center gap-3 p-6 text-center text-sm text-destructive-foreground"
        role="alert"
        data-canvas-load-error=""
      >
        <p>{gt("Could not load this canvas.")}</p>
        <Button variant="outline" size="sm" onClick={onRetry}>
          {gt("Retry")}
        </Button>
      </div>
    );
  return (
    <p className="m-auto p-6 text-center text-sm text-muted-foreground" role="status">
      {error
        ? gt("Could not load this canvas.")
        : !connection.negotiating && !connection.supported
          ? gt("Update this computer’s Matter server to use Matter Design.")
          : gt("Loading canvas…")}
    </p>
  );
}

/** Archives or restores a work, then reloads it; archiving offers Undo. */
export function useCanvasWorkArchiving(workId: string, reload: () => Promise<unknown>) {
  const gt = useGT();
  const cache = useCanvasCache();
  return async (archiving: boolean) => {
    try {
      await cache.api.update({ id: workId, archived: archiving });
      await reload();
      if (archiving)
        showCanvasArchiveUndo(cache, {
          id: workId,
          message: gt("Canvas archived"),
          failedTitle: gt("Could not save the change. Retry before leaving."),
        });
    } catch (cause) {
      toastManager.add({
        type: "error",
        title: gt("Could not save the change. Retry before leaving."),
        description: cause instanceof Error ? cause.message : undefined,
      });
    }
  };
}

/**
 * The work's title in the headers: truncated, the whole title in a tooltip when cut short, and
 * a double-click opening the rename dialog while the work is editable.
 */
function CanvasWorkTitle({
  workId,
  title,
  editable,
  heading = false,
  className,
  reload,
}: {
  workId: string;
  title: string;
  editable: boolean;
  /** The full layout's page heading (`h1`); the side pane's title is a plain span. */
  heading?: boolean;
  className?: string;
  reload: () => Promise<unknown>;
}) {
  const gt = useGT();
  const cache = useCanvasCache();
  const element = useRef<HTMLElement | null>(null);
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const props = {
    ref: (node: HTMLElement | null) => {
      element.current = node;
    },
    "data-canvas-work-title": "",
    className: cn("min-w-0 truncate", className),
    onDoubleClick: editable ? () => setRenaming(true) : undefined,
  };
  return (
    <>
      <Tooltip
        open={tooltipOpen}
        onOpenChange={(open) => {
          const node = element.current;
          setTooltipOpen(open && node !== null && node.scrollWidth > node.clientWidth);
        }}
      >
        <TooltipTrigger
          render={heading ? <h1 {...props}>{title}</h1> : <span {...props}>{title}</span>}
        />
        <TooltipPopup side="bottom" className="max-w-96 break-words">
          {title}
        </TooltipPopup>
      </Tooltip>
      <RenameDialog
        open={renaming}
        title={gt("Rename canvas")}
        initialValue={title}
        maxLength={120}
        onOpenChange={setRenaming}
        onSave={async (next) => {
          if (next === title) return;
          try {
            await cache.api.update({ id: workId, title: next });
            await reload();
          } catch (cause) {
            toastManager.add({
              type: "error",
              title: gt("Could not save the change. Retry before leaving."),
              description: cause instanceof Error ? cause.message : undefined,
            });
            throw cause;
          }
        }}
      />
    </>
  );
}

/** The full editor's title-bar crumb, "Work / Page ⌄", with the native crumb's "/" between. */
export function CanvasWorkCrumb({
  work,
  pageId,
  editable,
  reload,
  onSelectPage,
}: {
  work: CanvasWork;
  pageId: string | undefined;
  editable: boolean;
  reload: () => Promise<unknown>;
  onSelectPage: (pageId: string) => void;
}) {
  return (
    <>
      <CanvasWorkTitle
        heading
        workId={work.id}
        title={work.title}
        editable={editable}
        className="px-1 text-sm font-medium"
        reload={reload}
      />
      {pageId !== undefined && (
        <>
          <span
            aria-hidden
            data-canvas-crumb-separator=""
            className="shrink-0 px-1 text-sm font-medium text-icon-muted"
          >
            /
          </span>
          <CanvasPageMenu work={work} pageId={pageId} onSelect={onSelectPage} />
        </>
      )}
    </>
  );
}
