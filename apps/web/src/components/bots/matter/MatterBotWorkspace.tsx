import { useGT } from "gt-react";
import { Maximize2Icon, MessageSquareIcon, Minimize2Icon, XIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "../../../hooks/useResizableWidth";
import { observeResize } from "../../../lib/observeResize";
import { cn } from "../../../lib/utils";
import { RightPanelResizeHandle } from "../../preview/RightPanelResizeHandle";
import { Button } from "../../ui/button";

const MIN_PANEL = 416;
const MIN_CHAT = 390;

/** Keeping the composer mounted preserves its draft and selection during a computer handoff. */
export function MatterBotWorkspace({
  title,
  renderPanel,
  panelHidden = false,
  onClose,
  children,
}: {
  title: string;
  panelHidden?: boolean;
  renderPanel: ((controls: ReactNode) => ReactNode) | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const gt = useGT();
  const [extent, measure] = useState(0);
  const [expanded, expand] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const open = renderPanel !== null && !panelHidden;
  const wide = extent >= 880;
  const split = open && wide && !expanded;
  const maxWidth = Math.max(MIN_PANEL, extent - MIN_CHAT);
  const { width, handlers, setWidth } = useResizableWidth({
    storageKey: "mattr:bot-workspace:width:v1",
    minWidth: MIN_PANEL,
    maxWidth,
    defaultWidth: Math.round(extent * 0.57),
    edge: "left",
  });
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
        node.contains(node.ownerDocument.activeElement)
      )
        previous.focus({ preventScroll: true });
    };
  }, [open]);
  const label = expanded ? gt`Show chat` : gt`Expand panel`;
  const controls = (
    <>
      {wide && (
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={label}
          title={label}
          onClick={() => expand(!expanded)}
        >
          {expanded ? <Minimize2Icon /> : <Maximize2Icon />}
        </Button>
      )}
      <Button
        size="icon-sm"
        variant="ghost-muted"
        title={gt`Back to chat`}
        aria-label={gt`Back to chat`}
        onClick={onClose}
      >
        {wide ? <XIcon /> : <MessageSquareIcon />}
      </Button>
    </>
  );
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1"
      ref={(node) => {
        if (!node || !open) return;
        const update = () => measure(node.clientWidth);
        update();
        return observeResize(node, update);
      }}
    >
      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", open && !split && "hidden")}>
        {children}
      </div>
      {renderPanel && (
        <aside
          ref={panel}
          tabIndex={-1}
          aria-label={title}
          className={cn(
            "relative flex min-h-0 min-w-0 flex-col bg-background outline-none",
            split ? "w-(--resizable-width) shrink-0 border-s" : "flex-1",
            panelHidden && "hidden",
          )}
          style={
            split ? ({ [RESIZABLE_WIDTH_PROPERTY]: `${width}px` } as CSSProperties) : undefined
          }
          onKeyDown={(event) => {
            if (
              event.key === "Escape" &&
              !event.defaultPrevented &&
              !event.nativeEvent.isComposing &&
              event.currentTarget.contains(event.target as Node)
            ) {
              event.preventDefault();
              onClose();
            }
          }}
        >
          {split && (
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
          )}
          {renderPanel(controls)}
        </aside>
      )}
    </div>
  );
}
