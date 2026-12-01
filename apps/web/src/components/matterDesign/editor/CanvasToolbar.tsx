// The floating toolbar over the canvas (tools, image insert, comment, undo and redo) and the zoom
// menu the toolbar, pane headers and the app top bar show.

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { MousePointerClickIcon, PauseIcon, PlayIcon, PresentationIcon } from "lucide-react";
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
  ShaderIcon,
  TextToolIcon,
  UndoIcon,
  VectorIcon,
} from "../icons";
import { cn } from "~/lib/utils";
import { screenToWorld } from "~/components/matterDesign/lib/designCanvas";
import {
  designLayerHasHover,
  measureDesignMotion,
  prefersReducedMotion,
} from "~/components/matterDesign/lib/designMotion";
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
import { COMPACT_SLIDER_CLASS_NAME, compactSliderFill } from "../ui/compactSlider";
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
import { openCanvasPresent, presentStartFrameId } from "./canvasPrototype";
import { canvasShortcutLabel, canvasShortcutLabelFor } from "./canvasShortcuts";
import { useCanvasPixelGrid } from "./canvasPixelGrid";
import { useCanvasCameraCommands } from "./useCanvasCamera";
import { setCanvasAgentMotionReduced, useCanvasAgentMotionPreference } from "./canvasAgentMotion";
import {
  CANVAS_MOTION_MAX_MS,
  canvasMotionTargets,
  canvasMotionTime,
  setCanvasHoverPreview,
  setCanvasMotionPlayback,
  useCanvasMotionStore,
  type CanvasMotionPlayback,
} from "./canvasMotion";
import { showCanvasToast } from "./canvasToasts";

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
  tool("pen", "p", VectorIcon, msg("Pen")),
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

/** Whether this work has anything to undo or redo; re-renders only when either flips. */
function useCanvasHistoryAvailability(workId: string) {
  const history = canvasHistoryFor(workId);
  const canUndo = useSyncExternalStore(history.subscribe, () => history.canUndo);
  const canRedo = useSyncExternalStore(history.subscribe, () => history.canRedo);
  return { canUndo, canRedo };
}

/**
 * The floating toolbar, bottom-centre over the canvas, with the canvas's own tools and shortcuts.
 * A page with motion adds a second bar for playback, beside the tools where both fit and stacked
 * above them where they don't, so neither is clipped; a pane too narrow for the tools alone
 * scrolls them sideways.
 */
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
  const presentShortcut = canvasShortcutLabelFor({ id: "present" });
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
  const viewportCenter = () => {
    const element = viewportElement();
    return element
      ? screenToWorld(editor.camera.get(), element.clientWidth / 2, element.clientHeight / 2)
      : { x: 0, y: 0 };
  };
  const insertImage = (selected: File) =>
    void editor.commands.placeImage(selected, null, viewportCenter());
  return (
    <div className="pointer-events-none @container/canvas-toolbar absolute inset-x-2 bottom-3 z-20 flex flex-wrap-reverse items-center justify-center gap-1.5">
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
        <ActionButton
          label={gt("Insert shader")}
          disabled={editor.readOnly}
          onClick={() => {
            void editor.commands.insertShader(viewportCenter());
            refocus();
          }}
        >
          <ShaderIcon />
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
        {TOOLBAR_SEPARATOR}
        <ActionButton
          label={gt("Present")}
          {...(presentShortcut ? { shortcut: presentShortcut } : {})}
          disabled={presentStartFrameId(editor.page.frames, editor.selection) === null}
          onClick={() => openCanvasPresent(editor)}
        >
          <PresentationIcon />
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
      <CanvasMotionControls refocus={refocus} />
    </div>
  );
}

const subscribeReducedMotion = (onChange: () => void) => {
  if (typeof matchMedia !== "function") return () => {};
  const query = matchMedia("(prefers-reduced-motion: reduce)");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

const tenthsFormat = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});
const secondsFormat = new Intl.NumberFormat(undefined, {
  style: "unit",
  unit: "second",
  unitDisplay: "narrow",
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const timelineLabel = (time: number, length: number) =>
  `${tenthsFormat.format(time / 1000)} / ${secondsFormat.format(length / 1000)}`;

/** The playhead as the timeline shows it: a looping playback wraps, a finite one stops at its end. */
const shownTime = (playback: CanvasMotionPlayback, time: number) =>
  playback.loops && playback.length > 0 ? time % playback.length : Math.min(time, playback.length);

/** The range input's fill at `fraction` of the timeline. */
const timelineStyle = compactSliderFill;

/** Stop, drawn a size under Play and Pause so the filled square doesn't outweigh them. */
function StopGlyph() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" fill="currentColor">
      <rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.5" />
    </svg>
  );
}

/**
 * Motion on the page, in its own bar: Play / Pause, a timeline to scrub, Stop (back to the still
 * design) and the hover preview. It acts on the selected frames with motion, else every frame with motion; shown
 * only when the page has motion or hover styles. Under reduced motion the canvas stays still.
 */
function CanvasMotionControls({ refocus }: { refocus: () => void }) {
  const gt = useGT();
  const { work, page, selection, elementFor, buildFrame } = useCanvasEditor();
  const targets = canvasMotionTargets(page.frames, selection);
  const hasHover = page.frames.some(
    (frame) => frame.hidden !== true && frame.layers.nodes.some(designLayerHasHover),
  );
  const stored = useCanvasMotionStore((state) => state.playback[work.id]);
  const playback = stored?.pageId === page.id ? stored : undefined;
  const preview = useCanvasMotionStore((state) => state.hoverPreview[work.id] === true);
  const reduced = useSyncExternalStore(subscribeReducedMotion, prefersReducedMotion, () => false);
  const slider = useRef<HTMLInputElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  // While playing (only then), the playhead follows the motion once per frame, outside React.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the timeline's DOM with the running motion, which plays on the document timeline outside React
  useEffect(() => {
    if (!playback?.playing || playback.length <= 0) return;
    let frame = 0;
    const tick = () => {
      const time = shownTime(playback, canvasMotionTime(playback));
      const fraction = time / playback.length;
      if (slider.current) {
        slider.current.value = String(fraction);
        for (const [name, value] of Object.entries(timelineStyle(fraction)))
          slider.current.style.setProperty(name, String(value));
      }
      slider.current?.setAttribute("aria-valuetext", timelineLabel(time, playback.length));
      if (clock.current) clock.current.textContent = timelineLabel(time, playback.length);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playback]);
  if (targets.length === 0 && !hasHover) return null;

  const sameTargets = (current: CanvasMotionPlayback) =>
    current.frameIds.length === targets.length &&
    current.frameIds.every((id, index) => id === targets[index]);
  /** The targets' motion length, measured on their rendered roots. */
  const measure = () => {
    if (playback && sameTargets(playback))
      return { length: playback.length, loops: playback.loops };
    let length = 0;
    let loops = false;
    for (const frameId of targets) {
      // A frame off camera may not hold its layers, whose animations are what is measured.
      buildFrame(frameId);
      const root = elementFor({ kind: "frame", frameId });
      if (!root) continue;
      const measured = measureDesignMotion(root);
      length = Math.max(length, measured.length);
      loops = loops || measured.loops;
    }
    return { length: Math.min(CANVAS_MOTION_MAX_MS, length), loops };
  };
  const play = () => {
    if (reduced) {
      showCanvasToast(gt("Reduced motion is on, so the canvas stays still"), "info");
      return;
    }
    const resume =
      playback && !playback.playing && (playback.loops || playback.time < playback.length);
    setCanvasMotionPlayback(work.id, {
      pageId: page.id,
      frameIds: targets,
      playing: true,
      time: resume ? playback.time : 0,
      startedAt: performance.now(),
      ...measure(),
    });
  };
  const pause = () => {
    if (!playback) return;
    setCanvasMotionPlayback(work.id, {
      ...playback,
      playing: false,
      time: canvasMotionTime(playback),
    });
  };
  const scrub = (fraction: number) => {
    const timing = measure();
    setCanvasMotionPlayback(work.id, {
      pageId: page.id,
      frameIds: targets,
      playing: false,
      time: fraction * timing.length,
      startedAt: 0,
      ...timing,
    });
  };
  const playing = playback?.playing === true;
  const time = playback ? shownTime(playback, canvasMotionTime(playback)) : 0;
  const fraction = playback && playback.length > 0 ? time / playback.length : 0;
  const playLabel = reduced
    ? gt("Reduced motion is on, so the canvas stays still")
    : playing
      ? gt("Pause")
      : gt("Play motion");
  return (
    <div
      role="toolbar"
      aria-orientation="horizontal"
      aria-label={gt("Motion")}
      data-canvas-ui=""
      data-canvas-toolbar=""
      className={FLOATING_TOOLBAR_CLASS_NAME}
    >
      {targets.length > 0 ? (
        <span data-canvas-motion="" className="flex items-center gap-0.5">
          <ActionButton
            label={playLabel}
            disabled={false}
            onClick={() => {
              if (playing) pause();
              else play();
              refocus();
            }}
          >
            {playing ? <PauseIcon /> : <PlayIcon />}
          </ActionButton>
          <input
            ref={slider}
            type="range"
            min={0}
            max={1}
            step="any"
            value={fraction}
            disabled={reduced}
            aria-label={gt("Motion timeline")}
            aria-valuetext={playback ? timelineLabel(time, playback.length) : undefined}
            className={cn(
              COMPACT_SLIDER_CLASS_NAME,
              "mx-1 w-24 min-w-0 disabled:cursor-default disabled:opacity-64",
            )}
            style={timelineStyle(fraction)}
            onChange={(event) => scrub(Number(event.currentTarget.value))}
          />
          {/* Stop and the clock keep their place at rest, so Play never moves under the pointer. */}
          <span
            ref={clock}
            aria-hidden
            className="hidden w-19 shrink-0 px-1 text-xs whitespace-nowrap text-muted-foreground tabular-nums @min-[20rem]/canvas-toolbar:block"
          >
            {playback ? timelineLabel(time, playback.length) : secondsFormat.format(0)}
          </span>
          <ActionButton
            label={gt("Stop motion")}
            disabled={!playback}
            onClick={() => {
              setCanvasMotionPlayback(work.id, null);
              refocus();
            }}
          >
            <StopGlyph />
          </ActionButton>
        </span>
      ) : null}
      {targets.length > 0 && hasHover ? TOOLBAR_SEPARATOR : null}
      {hasHover ? (
        <ToolTooltip
          label={gt("Preview interactions")}
          trigger={
            <Toggle
              size="sm"
              pressed={preview}
              aria-label={gt("Preview interactions")}
              onPressedChange={(pressed) => {
                setCanvasHoverPreview(work.id, pressed);
                refocus();
              }}
            />
          }
        >
          <MousePointerClickIcon />
        </ToolTooltip>
      ) : null}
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
      {/* The app's tooltip names the percentage: beside a header's (below, it would cover the
          inspector's tabs), above the canvas's own bar. */}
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
        <TooltipPopup
          side={variant === "default" ? "top" : variant === "topbar" ? "left" : "bottom"}
        >
          {zoomLabel}
        </TooltipPopup>
      </Tooltip>
      {/* Focus goes back to the trigger only after a keyboard close, so a click leaves no ring. */}
      <MenuPopup align="end" className="w-60" finalFocus={(closeType) => closeType === "keyboard"}>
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
          {/* Checkbox rows pad 8px more on the right; this lines the key up with the rows above. */}
          <span className="-me-2 flex items-center gap-2">
            {gt("Show comments")}
            <MenuShortcut>{canvasShortcutLabelFor({ id: "toggle-comments" })}</MenuShortcut>
          </span>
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
