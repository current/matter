// The floating toolbar over the canvas (tools, image insert, comment, undo and redo) and the zoom
// menu the toolbar, pane headers and the app top bar show.

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { msg, useGT, useMessages } from "gt-react";
import {
  ChevronDownIcon,
  CommentIcon,
  CursorIcon,
  FrameToolIcon,
  HandIcon,
  ImageIcon,
  RedoIcon,
  RectangleIcon,
  TextToolIcon,
  UndoIcon,
} from "../icons";
import { cn } from "~/lib/utils";
import { screenToWorld } from "~/components/matterDesign/lib/designCanvas";
import { Button } from "../../ui/button";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
  MenuPopup,
} from "../../ui/menu";
import { Toggle } from "../../ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../ui/tooltip";
import { useCanvasEditorStore, type CanvasTool } from "../canvasStores";
import {
  CANVAS_FADE_MOTION_CLASS_NAME,
  CANVAS_FLOATING_SURFACE_CLASS_NAME,
  formatZoomPercent,
} from "./canvasChrome";
import { useCanvasEditor } from "./CanvasEditorContext";
import { CanvasZoomField } from "./CanvasZoomField";
import { ShortcutTooltip } from "./ShortcutTooltip";
import type { CanvasLiveCamera } from "./canvasCamera";
import { canvasHistoryFor } from "./canvasHistory";
import { canvasShortcutLabel, canvasShortcutLabelFor } from "./canvasShortcuts";
import { useCanvasPixelGrid } from "./canvasPixelGrid";
import { useCanvasCameraCommands } from "./useCanvasCamera";
import { setCanvasAgentMotionReduced, useCanvasAgentMotionPreference } from "./canvasAgentMotion";

type ToolEntry = { tool: CanvasTool; key: string; icon: typeof CursorIcon; label: string };

const tool = (
  value: CanvasTool,
  key: string,
  icon: typeof CursorIcon,
  label: string,
): ToolEntry => ({ tool: value, key, icon, label });

// The toolbar's groups: navigate, create (insert image sits with the shapes), comment, history.
const NAVIGATE_TOOLS = [
  tool("move", "v", CursorIcon, msg("Move")),
  tool("hand", "h", HandIcon, msg("Hand")),
];
const CREATE_TOOLS = [
  tool("frame", "f", FrameToolIcon, msg("Frame")),
  tool("rectangle", "r", RectangleIcon, msg("Rectangle")),
  tool("text", "t", TextToolIcon, msg("Text")),
];
const COMMENT_TOOL = tool("comment", "c", CommentIcon, msg("Comment"));

const TOOLBAR_SEPARATOR = <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />;

/**
 * The toolbar's surface: Matter's menu surface. It fades out while a gesture drags (the viewport carries
 * `data-canvas-dragging`, see canvasGestureHidesChrome) and takes no pointer events meanwhile.
 */
const FLOATING_TOOLBAR_CLASS_NAME = cn(
  CANVAS_FLOATING_SURFACE_CLASS_NAME,
  CANVAS_FADE_MOTION_CLASS_NAME,
  "pointer-events-auto flex max-w-full shrink-0 items-center gap-0.5 overflow-x-auto p-1 [scrollbar-width:none]",
  "[[data-canvas-dragging]_&]:pointer-events-none [[data-canvas-dragging]_&]:opacity-0",
);

function ToolTooltip({
  label,
  shortcut,
  trigger,
  children,
}: {
  label: string;
  shortcut?: string | undefined;
  trigger: React.ReactElement;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={trigger}>{children}</TooltipTrigger>
      <TooltipPopup side="top" sideOffset={8}>
        <ShortcutTooltip label={label} shortcut={shortcut} />
      </TooltipPopup>
    </Tooltip>
  );
}

/** A one-shot toolbar action (insert image, undo, redo), in the same chrome as the tools. */
function ActionButton({
  label,
  shortcut,
  disabled,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <ToolTooltip
      label={label}
      shortcut={shortcut}
      trigger={
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        />
      }
    >
      {children}
    </ToolTooltip>
  );
}

/**
 * The floating toolbar, bottom-centre over the canvas: V/H, F/R/T with image insert, C, undo and
 * redo, and `trailing` (the zoom menu where no header shows it). Same tools, shortcuts and
 * tooltips as the canvas's keys. Only the bar itself takes pointer events; a narrow pane scrolls
 * it sideways rather than letting it cover more of the canvas.
 */
/** Whether this work has anything to undo or redo; re-renders only when either flips. */
function useCanvasHistoryAvailability(workId: string) {
  const history = canvasHistoryFor(workId);
  const canUndo = useSyncExternalStore(history.subscribe, () => history.canUndo);
  const canRedo = useSyncExternalStore(history.subscribe, () => history.canRedo);
  return { canUndo, canRedo };
}

export function CanvasFloatingToolbar({
  viewportElement,
  trailing,
}: {
  /** The canvas this toolbar drives: inserted images land in its centre, picks focus it. */
  viewportElement: () => HTMLElement | null;
  trailing?: ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const editor = useCanvasEditor();
  const active = useCanvasEditorStore((state) => state.tool);
  const setTool = useCanvasEditorStore((state) => state.setTool);
  const file = useRef<HTMLInputElement>(null);
  const { canUndo, canRedo } = useCanvasHistoryAvailability(editor.work.id);
  // Hands focus back to the canvas, so single-key shortcuts keep working and the clicked
  // button never shows a keyboard focus ring.
  const refocus = () => viewportElement()?.focus({ preventScroll: true });
  const renderTool = ({ tool: value, key, icon: Icon, label }: ToolEntry) => (
    <ToolTooltip
      key={value}
      label={messages(label)}
      shortcut={canvasShortcutLabel(key)}
      trigger={
        <Toggle
          size="sm"
          pressed={active === value}
          aria-label={messages(label)}
          disabled={editor.readOnly && value !== "move" && value !== "hand"}
          onPressedChange={() => {
            setTool(value);
            refocus();
          }}
        />
      }
    >
      <Icon />
    </ToolTooltip>
  );
  const insertImage = (selected: File) => {
    const element = viewportElement();
    const center = element
      ? screenToWorld(editor.camera.get(), element.clientWidth / 2, element.clientHeight / 2)
      : { x: 0, y: 0 };
    void editor.commands.placeImage(selected, null, center);
  };
  return (
    <div className="pointer-events-none absolute inset-x-2 bottom-3 z-20 flex justify-center">
      <div
        role="toolbar"
        aria-orientation="horizontal"
        aria-label={gt("Canvas tools")}
        data-canvas-ui=""
        data-canvas-toolbar=""
        className={FLOATING_TOOLBAR_CLASS_NAME}
      >
        {NAVIGATE_TOOLS.map(renderTool)}
        {TOOLBAR_SEPARATOR}
        {CREATE_TOOLS.map(renderTool)}
        <ActionButton
          label={gt("Insert image")}
          disabled={editor.readOnly}
          onClick={() => file.current?.click()}
        >
          <ImageIcon />
        </ActionButton>
        {TOOLBAR_SEPARATOR}
        {renderTool(COMMENT_TOOL)}
        {TOOLBAR_SEPARATOR}
        <ActionButton
          label={gt("Undo")}
          shortcut={canvasShortcutLabel("z", { modKey: true })}
          disabled={editor.readOnly || !canUndo}
          onClick={() => {
            void editor.undo();
            refocus();
          }}
        >
          <UndoIcon />
        </ActionButton>
        <ActionButton
          label={gt("Redo")}
          shortcut={canvasShortcutLabel("z", { modKey: true, shiftKey: true })}
          disabled={editor.readOnly || !canRedo}
          onClick={() => {
            void editor.redo();
            refocus();
          }}
        >
          <RedoIcon />
        </ActionButton>
        {trailing ? (
          <>
            {TOOLBAR_SEPARATOR}
            {trailing}
          </>
        ) : null}
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(event) => {
            const selected = event.target.files?.[0];
            if (selected) insertImage(selected);
            event.target.value = "";
          }}
        />
      </div>
    </div>
  );
}

type ZoomCommand = { label: string; shortcut: string; run: () => void };

const zoomMenuItem = (command: ZoomCommand) => (
  <MenuItem key={command.label} onClick={command.run}>
    {command.label}
    <MenuShortcut>{command.shortcut}</MenuShortcut>
  </MenuItem>
);

/** The zoom percentage, following a wheel zoom before it is committed. */
function ZoomPercent({ camera, zoom }: { camera: CanvasLiveCamera; zoom: number }) {
  const text = useRef<HTMLSpanElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the live camera, which changes outside React during a gesture
  useLayoutEffect(
    () =>
      camera.subscribe((view) => {
        if (text.current) text.current.textContent = formatZoomPercent(view.zoom);
      }),
    [camera],
  );
  return (
    <span ref={text} className="tabular-nums">
      {formatZoomPercent(zoom)}
    </span>
  );
}

/**
 * The zoom percentage with a typed zoom field and the zoom commands: "30% ⌄" in the app's top
 * bar (the chat header's control chrome), in the floating toolbar or the canvas corner, or the
 * quieter pane-header variant.
 */
export function CanvasZoomMenu({
  viewportElement,
  variant = "default",
  className,
}: {
  viewportElement: () => HTMLElement | null;
  /**
   * `topbar`: a control of the app's top bar. `header`: a pane title bar's (24px tall).
   * `default`: inside the canvas (toolbar or corner).
   */
  variant?: "default" | "header" | "topbar";
  className?: string;
}) {
  const gt = useGT();
  const { viewport, camera } = useCanvasEditor();
  const zoom = useCanvasCameraCommands(viewportElement);
  const [open, setOpen] = useState(false);
  const commentsHidden = useCanvasEditorStore((state) => state.commentsHidden);
  const toggleComments = useCanvasEditorStore((state) => state.toggleComments);
  const pixelGrid = useCanvasPixelGrid();
  const reduceAgentMotion = useCanvasAgentMotionPreference();
  const zoomCommands: ZoomCommand[] = [
    {
      label: gt("Zoom in"),
      shortcut: canvasShortcutLabel("+", { modKey: true }),
      run: () => zoom.zoomBy(1.25),
    },
    {
      label: gt("Zoom out"),
      shortcut: canvasShortcutLabel("-", { modKey: true }),
      run: () => zoom.zoomBy(0.8),
    },
    {
      label: gt("Zoom to 100%"),
      shortcut: canvasShortcutLabel("0", { shiftKey: true }),
      run: zoom.actualSize,
    },
  ];
  const fitCommands: ZoomCommand[] = [
    {
      label: gt("Zoom to fit"),
      shortcut: canvasShortcutLabel("1", { shiftKey: true }),
      run: zoom.fitAll,
    },
    {
      label: gt("Zoom to selection"),
      shortcut: canvasShortcutLabel("2", { shiftKey: true }),
      run: zoom.fitSelection,
    },
  ];
  const zoomLabel = gt("Zoom level");
  return (
    <Menu open={open} onOpenChange={setOpen}>
      {/* The app's tooltip names the percentage: below a header, above the canvas's own bar. */}
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                variant === "topbar" ? (
                  <Button variant="ghost" size="xs" className={className} />
                ) : (
                  <Button
                    variant="ghost"
                    size={variant === "default" ? "sm" : "xs"}
                    data-canvas-ui=""
                    className={className}
                  />
                )
              }
            >
              <ZoomPercent camera={camera} zoom={viewport.zoom} />
              <ChevronDownIcon aria-hidden className="size-3 text-muted-foreground" />
            </MenuTrigger>
          }
        />
        <TooltipPopup side={variant === "default" ? "top" : "bottom"}>{zoomLabel}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end" className="w-54">
        <CanvasZoomField
          autoFocus
          zoom={viewport.zoom}
          className="mb-1"
          onZoom={(value) => {
            zoom.zoomTo(value);
            setOpen(false);
          }}
        />
        {zoomCommands.map(zoomMenuItem)}
        <MenuSeparator />
        {fitCommands.map(zoomMenuItem)}
        <MenuSeparator />
        {/* The ⇧C state: comment pins on the canvas. */}
        <MenuCheckboxItem checked={!commentsHidden} onCheckedChange={() => toggleComments()}>
          {gt("Show comments")}
          <MenuShortcut>{canvasShortcutLabelFor({ id: "toggle-comments" })}</MenuShortcut>
        </MenuCheckboxItem>
        <MenuCheckboxItem checked={pixelGrid.shown} onCheckedChange={pixelGrid.toggle}>
          {gt("Pixel grid")}
        </MenuCheckboxItem>
        {/* Stills the agent rain and skips reveal flashes on this device. */}
        <MenuCheckboxItem
          checked={reduceAgentMotion}
          onCheckedChange={(checked) => setCanvasAgentMotionReduced(checked)}
        >
          {gt("Reduce agent animations")}
        </MenuCheckboxItem>
      </MenuPopup>
    </Menu>
  );
}
