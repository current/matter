import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffectEvent, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { useCanvasEditor } from "./editor/CanvasEditorContext";
import { canvasShortcutLabelFor } from "./editor/canvasShortcuts";
import { ShortcutTooltip } from "./editor/ShortcutTooltip";

export type CanvasSideTab = "chat" | "layers" | "comments";
export const CANVAS_SIDE_TABS: readonly CanvasSideTab[] = ["chat", "layers", "comments"];

/** A 240px left panel; the chat reads better a little wider. */
const DEFAULT_WIDTHS: Readonly<Record<CanvasSideTab, number>> = {
  chat: 360,
  layers: 240,
  comments: 240,
};
const MIN_WIDTH = 200;
const MAX_WIDTH = 560;
const KEYBOARD_STEP = 16;
const widthKey = (tab: CanvasSideTab) => `mattr:design:left-width:${tab}:v1`;

const clampWidth = (width: number) => Math.round(Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)));

function readWidth(tab: CanvasSideTab): number {
  try {
    const stored = Number(localStorage.getItem(widthKey(tab)));
    return Number.isFinite(stored) && stored > 0 ? clampWidth(stored) : DEFAULT_WIDTHS[tab];
  } catch {
    return DEFAULT_WIDTHS[tab];
  }
}

function saveWidth(tab: CanvasSideTab, width: number) {
  try {
    localStorage.setItem(widthKey(tab), String(width));
  } catch {
    // A remembered width is a convenience only.
  }
}

/**
 * The chat's state on the Chat tab while another tab is open: working, waiting for an answer,
 * and a reply that arrived while the tab was closed (until the chat is shown again).
 */
function ChatTabStatus({ threadRef, active }: { threadRef: ScopedThreadRef; active: boolean }) {
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  const waiting =
    shell?.hasPendingApprovals || shell?.pendingSubagentRequest === "approval"
      ? gt("Needs approval")
      : shell?.hasPendingUserInput || shell?.pendingSubagentRequest === "user_input"
        ? gt("Needs input")
        : null;
  const running = shell !== null && threadRuntimeIsActive(shell.runtime);
  const [wasRunning, setWasRunning] = useState(running);
  const [unread, setUnread] = useState(false);
  if (running !== wasRunning) {
    setWasRunning(running);
    if (!running && !active) setUnread(true);
  }
  if (active && unread) setUnread(false);
  if (waiting)
    return (
      <span
        role="img"
        aria-label={waiting}
        className="size-1.5 shrink-0 rounded-full bg-info"
        data-canvas-chat-status="waiting"
      />
    );
  if (running)
    return <Spinner size="xs" tone="muted" aria-label={gt("Working")} data-canvas-chat-status="" />;
  return unread ? (
    <span
      role="img"
      aria-label={gt("Unread reply")}
      className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
      data-canvas-chat-status="unread"
    />
  ) : null;
}

/**
 * The full-size design's left panel: Chat, Layers and Comments as tabs, then the open tab. Its
 * width is per tab and resizable from its right edge; the canvas keeps its frames in place on
 * screen when the width changes.
 */
export function CanvasSidePanel({
  tab,
  onTab,
  chatThreadRef = null,
  commentCount,
  hidden,
  panels,
}: {
  tab: CanvasSideTab;
  onTab: (tab: CanvasSideTab) => void;
  /** The chat the Chat tab shows: its state shows on the tab. */
  chatThreadRef?: ScopedThreadRef | null;
  /** Open threads on every page, beside "Comments" (what the panel lists). */
  commentCount: number;
  /** `.` hides the editor chrome: the panel steps aside with it. */
  hidden: boolean;
  /** Each tab's panel; only the chat stays mounted while its tab is closed. */
  panels: Readonly<Record<CanvasSideTab, ReactNode>>;
}) {
  const gt = useGT();
  const { camera } = useCanvasEditor();
  const tabsId = useId();
  const aside = useRef<HTMLElement>(null);
  const [widths, setWidths] = useState<Record<CanvasSideTab, number>>(() => ({
    chat: readWidth("chat"),
    layers: readWidth("layers"),
    comments: readWidth("comments"),
  }));
  const width = widths[tab];
  /** The width the panel shows right now, a drag in progress included. */
  const shown = useRef(width);

  /**
   * Gives the panel `next` px. The canvas starts where the panel ends, so the camera moves by
   * the same amount the other way and the frames stay where they were on screen.
   */
  const applyWidth = (next: number, commit: boolean) => {
    const delta = next - shown.current;
    shown.current = next;
    if (aside.current) aside.current.style.width = `${next}px`;
    if (delta !== 0) {
      const view = camera.get();
      camera.preview({ ...view, x: view.x - delta });
    }
    if (commit) camera.commit();
  };

  const showWidth = useEffectEvent((next: number) => applyWidth(next, true));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a tab switch changes the panel's width before paint and moves the imperative camera with it.
  useLayoutEffect(() => {
    if (!hidden) showWidth(width);
  }, [width, hidden]);

  const settle = (next: number) => {
    applyWidth(next, true);
    saveWidth(tab, next);
    setWidths((current) => ({ ...current, [tab]: next }));
  };
  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const startX = event.clientX;
    const startWidth = shown.current;
    // While dragging only the DOM and the live camera move: nothing re-renders.
    const move = (next: PointerEvent) =>
      applyWidth(clampWidth(startWidth + next.clientX - startX), false);
    const finish = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);
      settle(shown.current);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
  };

  const layersShortcut = canvasShortcutLabelFor({ id: "show-layers" });
  const tabs: ReadonlyArray<readonly [CanvasSideTab, string, string | null]> = [
    ["chat", gt("Chat", { $context: "design panel tab" }), null],
    ["layers", gt("Layers"), layersShortcut],
    ["comments", gt("Comments"), null],
  ];
  return (
    <aside
      ref={aside}
      data-canvas-side-panel={tab}
      className={cn("relative flex shrink-0 flex-col border-e border-border", hidden && "hidden")}
      style={{ width }}
    >
      <div
        role="tablist"
        aria-label={gt("Design panels")}
        className="flex h-9 shrink-0 items-center gap-0.5 border-b border-border px-2"
      >
        {tabs.map(([value, label, shortcut]) => {
          const selected = tab === value;
          const button = (
            <button
              key={value}
              type="button"
              role="tab"
              id={`${tabsId}-${value}`}
              aria-selected={selected}
              aria-controls={
                value === "chat" || selected ? `${tabsId}-${value}-panel` : undefined
              }
              data-canvas-side-tab={value}
              className={cn(
                "flex h-6 items-center gap-1.5 rounded-md px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                selected
                  ? "bg-muted font-medium text-foreground"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
              onClick={() => onTab(value)}
            >
              {label}
              {value === "comments" && commentCount > 0 ? (
                <span className="text-2xs text-muted-foreground tabular-nums">
                  {commentCount}
                </span>
              ) : value === "chat" && chatThreadRef ? (
                <ChatTabStatus threadRef={chatThreadRef} active={selected} />
              ) : null}
            </button>
          );
          return shortcut ? (
            <SharedTooltipTrigger
              key={value}
              side="bottom"
              label={<ShortcutTooltip label={label} shortcut={shortcut} />}
              render={button}
            />
          ) : (
            button
          );
        })}
      </div>
      {CANVAS_SIDE_TABS.map((value) =>
        value === "chat" || tab === value ? (
          <div
            key={value}
            role="tabpanel"
            id={`${tabsId}-${value}-panel`}
            aria-labelledby={`${tabsId}-${value}`}
            className={cn("min-h-0 flex-1 flex-col", tab === value ? "flex" : "hidden")}
          >
            {panels[value]}
          </div>
        ) : null,
      )}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={gt("Resize the panel")}
        aria-valuenow={width}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        tabIndex={0}
        className="absolute inset-y-0 -end-1 z-20 w-2 cursor-col-resize touch-none outline-none before:absolute before:inset-y-0 before:start-1/2 before:w-px before:-translate-x-1/2 before:bg-transparent hover:before:bg-ring focus-visible:before:w-0.5 focus-visible:before:bg-ring"
        onPointerDown={startResize}
        onDoubleClick={() => settle(DEFAULT_WIDTHS[tab])}
        onKeyDown={(event) => {
          const step =
            event.key === "ArrowLeft"
              ? -KEYBOARD_STEP
              : event.key === "ArrowRight"
                ? KEYBOARD_STEP
                : 0;
          if (step === 0) return;
          event.preventDefault();
          settle(clampWidth(shown.current + step));
        }}
      />
    </aside>
  );
}
