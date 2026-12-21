import { useGT } from "gt-react";
import { ArrowLeftToLineIcon, ArrowRightToLineIcon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { isElectron } from "../../../env";
import { RightPanelMaximizeControl } from "../../chat/PanelLayoutControls";
import { PreviewPanelShell, RightPanelTabBar } from "../../preview/PreviewPanelShell";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { observeResize } from "../../../lib/observeResize";
import { cn } from "../../../lib/utils";
import { KeepComposerStopVisible } from "../../chat/ComposerPrimaryActions";
import { RightPanelResizeHandle } from "../../preview/RightPanelResizeHandle";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Button } from "../../ui/button";
import { useControlledPanelWidth } from "./chat/botStageState";

const MIN_PANEL = 416;
const MIN_CHAT = 390;
const FLOAT_GAP = 12;
const MIN_FLOAT_VIEWER = 164;
const REPLY_SPACE = 96;

export type ComputerLayout = {
  floating: boolean;
  float: (() => void) | null;
  dock: () => void;
  /** The panel hides the chat: a narrow page, or the panel expanded. */
  covers: boolean;
  showChat: () => void;
};

/** Keeping the composer mounted preserves its draft and selection during a computer handoff. */
export function MatterBotWorkspace({
  title,
  viewKey,
  header,
  floatingHeader,
  tabs,
  renderPanel,
  panelHidden = false,
  floatable = false,
  storedWidth,
  onWidthChange,
  onClose,
  onChatShown,
  children,
}: {
  title: string;
  /** Identifies the active view inside the panel so focus stays inside it across in-place view switches. */
  viewKey?: string | undefined;
  header: ReactNode;
  /** Centered floating identity capsule overlay inside the top of the chat pane. */
  floatingHeader?: ReactNode;
  tabs: ReactNode;
  panelHidden?: boolean;
  floatable?: boolean;
  renderPanel: ((controls: ReactNode, layout: ComputerLayout) => ReactNode) | null;
  /** The panel's width is the caller's to keep (one per bot). */
  storedWidth: number | null;
  onWidthChange: (width: number) => void;
  onClose: () => void;
  /** The chat is on screen again after the panel covered it. */
  onChatShown?: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const [extent, measure] = useState(0);
  const [expanded, expand] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const open = renderPanel !== null && !panelHidden;
  const wide = extent >= 880;
  const [side, setSide] = useState<"left" | "right" | null>(null);
  const [tall, setTall] = useState(false);
  const canFloat = open && floatable && extent >= 640 && tall;
  const floating = side !== null && canFloat;
  if (side && !canFloat) setSide(null);
  const split = wide && !expanded && !floating;
  const dock = useStableCallback(() => setSide(null));
  const covers = !split && !floating;
  const showChat = useStableCallback(() => (wide ? expand(false) : onClose()));
  const layout = {
    floating,
    float: canFloat ? () => setSide("right") : null,
    dock,
    covers,
    showChat,
  };
  const maxWidth = Math.max(MIN_PANEL, extent - MIN_CHAT);
  const { width, handlers, setWidth } = useControlledPanelWidth({
    stored: storedWidth,
    onCommit: onWidthChange,
    minWidth: MIN_PANEL,
    maxWidth,
    defaultWidth: Math.round(extent * 0.42),
  });
  const chatShown = useStableCallback(() => onChatShown?.());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the timeline cannot scroll to a message until the panel stops covering it
  useLayoutEffect(() => {
    if (!open || !covers) chatShown();
  }, [open, covers, chatShown]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- transfer keyboard focus between the chat toolbar and the newly opened panel
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node || !open) return;
    const previous = node.ownerDocument.activeElement;
    node.focus({ preventScroll: true });
    return () => {
      if (
        previous instanceof HTMLElement &&
        previous.isConnected &&
        (node.contains(node.ownerDocument.activeElement) ||
          (!node.isConnected && node.ownerDocument.activeElement === node.ownerDocument.body))
      )
        previous.focus({ preventScroll: true });
    };
  }, [open]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep focus inside the panel when switching views unmounts the control that triggered it
  useLayoutEffect(() => {
    const node = panel.current;
    if (!node || !open || !viewKey) return;
    if (!node.contains(node.ownerDocument.activeElement)) {
      node.focus({ preventScroll: true });
    }
  }, [open, viewKey]);
  const moveLabel = side === "right" ? gt`Move to left` : gt`Move to right`;
  const controls = (
    <>
      {floating ? (
        <SharedTooltipTrigger
          label={moveLabel}
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={moveLabel}
              onClick={() => setSide(side === "right" ? "left" : "right")}
            />
          }
        >
          {side === "right" ? <ArrowLeftToLineIcon /> : <ArrowRightToLineIcon />}
        </SharedTooltipTrigger>
      ) : wide ? (
        <RightPanelMaximizeControl
          maximized={expanded}
          onToggle={() => expand(!expanded)}
          shortcutLabel={null}
        />
      ) : null}
      <SharedTooltipTrigger
        side="bottom"
        label={gt`Back to chat`}
        render={
          <Button size="icon-sm" variant="ghost" aria-label={gt`Back to chat`} onClick={onClose} />
        }
      >
        <XIcon />
      </SharedTooltipTrigger>
    </>
  );
  const content = renderPanel ? (
    <aside
      ref={panel}
      tabIndex={-1}
      aria-label={title}
      data-matter-bot-stage={floating ? "floating" : ""}
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col outline-none",
        floating &&
          "absolute top-3 z-30 w-[clamp(440px,46%,560px)] overflow-hidden rounded-xl border bg-background shadow-xl",
        floating && (side === "right" ? "right-3" : "left-3"),
      )}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.repeat &&
          !event.currentTarget.ownerDocument.fullscreenElement &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          event.currentTarget.contains(event.target as Node)
        ) {
          event.preventDefault();
          onClose();
        }
      }}
    >
      {floating ? (
        renderPanel(controls, layout)
      ) : (
        <>
          <RightPanelTabBar ownsDesktopTitleBar={isElectron} maximized={covers}>
            {tabs}
            {controls}
          </RightPanelTabBar>
          <div
            className="relative flex min-h-0 flex-1 flex-col overflow-clip bg-background"
            data-right-panel-surface-content
          >
            {renderPanel(null, layout)}
          </div>
        </>
      )}
    </aside>
  ) : null;
  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1"
      data-matter-bot-workspace={covers ? "cover" : "split"}
      ref={(node) => {
        if (!node || !open) return;
        const update = () => {
          measure(node.clientWidth);
          if (floatable) setTall(node.clientHeight >= 440);
        };
        update();
        if (!floating) return observeResize(node, update);

        // The overlay includes banners, attachments and Stop. Measure again after chat
        // takes the full width, including when it was hidden behind an expanded panel.
        const composer = node.querySelector("[data-matter-bot-chat] [data-chat-composer-overlay]");
        const aside = panel.current;
        const viewer = aside?.querySelector("iframe");
        if (!composer || !aside || !viewer) {
          setSide(null);
          return;
        }
        const chat = node.querySelector("[data-matter-bot-chat]");
        const fit = () => {
          update();
          const top = node.getBoundingClientRect().top;
          const space = Math.floor(composer.getBoundingClientRect().top - top) - FLOAT_GAP;
          const chrome = aside.offsetHeight - viewer.clientHeight;
          // Use the gap below a short exchange, even while the draft grows. In a longer chat
          // float over older messages so the latest reply and the composer stay within reach.
          let end = 0;
          for (const row of chat?.querySelectorAll("[data-timeline-root]") ?? []) {
            end = Math.max(end, Math.ceil(row.getBoundingClientRect().bottom - top));
          }
          const minHeight = chrome + MIN_FLOAT_VIEWER;
          const below = end > 0 && space - end >= minHeight;
          const limit = below
            ? space - end
            : Math.min(
                space - FLOAT_GAP,
                Math.max(minHeight, Math.min(end || space, space) - FLOAT_GAP - REPLY_SPACE),
              );
          aside.style.maxHeight = `${Math.max(0, limit)}px`;
          if (!composer.isConnected || viewer.clientHeight < MIN_FLOAT_VIEWER) {
            setSide(null);
            return;
          }
          aside.style.top = `${below ? space - aside.offsetHeight : FLOAT_GAP}px`;
        };
        fit();
        const stop = observeResize([node, composer, viewer], fit);
        return () => {
          stop();
          aside.style.removeProperty("max-height");
          aside.style.removeProperty("top");
        };
      }}
    >
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col",
          floating && "[&_[data-empty-timeline-hint]]:sr-only",
          open && covers && "invisible",
        )}
        inert={open && covers}
      >
        {header}
        <div
          className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
          data-matter-bot-has-floating-header={floatingHeader ? "" : undefined}
        >
          {floatingHeader}
          <KeepComposerStopVisible value={floatable && (floating || split)}>
            {children}
          </KeepComposerStopVisible>
        </div>
      </div>
      {floating ? (
        content
      ) : content ? (
        <PreviewPanelShell
          mode="inline"
          open={open}
          inlineSize={{ width: covers ? extent : width, handlers }}
          resizeHandle={
            split ? (
              <RightPanelResizeHandle
                handlers={handlers}
                label={gt`Resize panel`}
                tabIndex={0}
                aria-valuenow={width}
                aria-valuemin={MIN_PANEL}
                aria-valuemax={maxWidth}
                onKeyDown={(event) => {
                  if (event.altKey || event.ctrlKey || event.metaKey) return;
                  const next = {
                    ArrowLeft: width + 16,
                    ArrowRight: width - 16,
                    Home: MIN_PANEL,
                    End: maxWidth,
                  }[event.key];
                  if (next === undefined) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setWidth(next);
                }}
              />
            ) : null
          }
        >
          {content}
        </PreviewPanelShell>
      ) : null}
    </div>
  );
}
