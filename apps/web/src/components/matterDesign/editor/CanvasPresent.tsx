import type { DesignFrame } from "@t3tools/contracts";
import { DESIGN_LAYER_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasLayers";
import {
  designFlowStart,
  designFrameLinks,
  type DesignLinkTransition,
} from "@t3tools/shared/matterDesign/designCanvasPrototype";
import { designTokenDeclarations } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useGT } from "gt-react";
import { ArrowLeftIcon, ChevronDownIcon, XIcon } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type Ref,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";

import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { Button } from "../../ui/button";
import {
  Menu,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../../ui/menu";
import { useCanvasAssetUrls } from "../canvasAssets";
import { designFrameAtWidth } from "../lib/designBreakpoints";
import {
  attachDesignFrameRenderer,
  type DesignFrameRenderer,
  type DesignRenderContext,
} from "../lib/designCanvas";
import { IconButton } from "../ui/icon-button";
import { CANVAS_FLOATING_SURFACE_CLASS_NAME } from "./canvasChrome";
import { useCanvasEditor } from "./CanvasEditorContext";
import {
  presentFitScale,
  presentTransitionPlan,
  useCanvasPrototypeStore,
  type CanvasPresentRequest,
  type PresentTransitionPlan,
} from "./canvasPrototype";

/** Room kept around a frame that is scaled down to fit the window. */
const PADDING = 32;
/** The control bar's row under the stage: the bar and the space below it. */
const BAR_ROOM = 52;
/** How long a missed click outlines the frame's links. */
const HOTSPOT_MS = 900;
const EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
/** How far a press may travel and still follow a link. */
const MAX_PRESS_TRAVEL = 6;

const prefersReducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The player renders through a portal, whose events React still bubbles into the canvas. */
const contain = (event: SyntheticEvent) => event.stopPropagation();
const CONTAINED = {
  onPointerDown: contain,
  onPointerMove: contain,
  onPointerUp: contain,
  onPointerCancel: contain,
  onKeyDown: contain,
  onContextMenu: contain,
  onDragEnter: contain,
  onDragLeave: contain,
  onDragOver: contain,
  onDrop: contain,
};

/**
 * Mounted once per canvas: shows present mode for its work. When the work is open in two places
 * the canvas mounted first presents, so there is one player.
 */
export function CanvasPresentHost() {
  const workId = useCanvasEditor().work.id;
  const hostId = useId();
  const register = useCanvasPrototypeStore((state) => state.registerPresentHost);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this canvas as able to present its work in the prototype store while mounted
  useEffect(() => register(workId, hostId), [register, workId, hostId]);
  const owner = useCanvasPrototypeStore((state) => state.presentHosts[workId]?.[0] === hostId);
  const request = useCanvasPrototypeStore((state) => state.present);
  if (!owner || !request || request.workId !== workId) return null;
  return createPortal(<CanvasPresentPlayer key={request.nonce} request={request} />, document.body);
}

/** Where the player is: each frame shown, with the link transition that brought it in. */
type Step = { frameId: string; transition: DesignLinkTransition | null };
/** A transition running: the frame being left stays mounted until it ends. */
type Move = { from: string; plan: PresentTransitionPlan };
type Hotspot = { key: string; x: number; y: number; width: number; height: number };

/** A frame as presented at `width`: one of its breakpoints, else the frame itself. */
const presentedAt = (frame: DesignFrame, width: number | null) =>
  width !== null && frame.breakpoints?.some((item) => item.width === width)
    ? designFrameAtWidth(frame, width)
    : frame;

function CanvasPresentPlayer({ request }: { request: CanvasPresentRequest }) {
  const gt = useGT();
  const editor = useCanvasEditor();
  const { work } = editor;
  const stopPresenting = useCanvasPrototypeStore((state) => state.stopPresenting);
  const page = work.pages.find((item) => item.id === request.pageId);
  const frames = (page?.frames ?? []).filter((frame) => frame.hidden !== true);
  const assetUrl = useCanvasAssetUrls(work.id, work.assets);
  const context: DesignRenderContext = {
    assetUrl,
    fonts: editor.fonts,
    tokens: designTokenDeclarations(work.tokens, work.tokenTheme),
  };
  const [history, setHistory] = useState<readonly Step[]>([
    { frameId: request.frameId, transition: null },
  ]);
  const [move, setMove] = useState<Move | null>(null);
  // Starts at the breakpoint being edited; frames without that width show their own.
  const [width, setWidth] = useState(() =>
    editor.breakpointOf({ kind: "frame", frameId: request.frameId }),
  );
  const [hotspots, setHotspots] = useState<{ nonce: number; rects: Hotspot[] } | null>(null);
  const [room, setRoom] = useState(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
  }));
  const dialog = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const arriving = useRef<HTMLDivElement>(null);
  const leaving = useRef<HTMLDivElement>(null);

  const step = history.at(-1)!;
  // A frame deleted or hidden while presenting gives way to the page's start.
  const stored = frames.find((item) => item.id === step.frameId) ?? designFlowStart(frames);
  const frame = stored ? presentedAt(stored, width) : undefined;
  const breakpointName = stored?.breakpoints?.find((item) => item.width === frame?.width)?.name;
  const leavingStored = move ? frames.find((item) => item.id === move.from) : undefined;
  const leavingFrame = leavingStored ? presentedAt(leavingStored, width) : undefined;
  const links = frame
    ? designFrameLinks(frame).filter((link) => frames.some((item) => item.id === link.to))
    : [];
  const scale = frame
    ? presentFitScale(frame, { width: room.width, height: room.height - BAR_ROOM }, PADDING)
    : 1;

  const close = () => stopPresenting();
  const go = (to: string, transition: DesignLinkTransition) => {
    if (!frame) return;
    const plan = presentTransitionPlan(transition, { reducedMotion: prefersReducedMotion() });
    setHotspots(null);
    setHistory((current) => [...current, { frameId: to, transition }]);
    setMove(plan ? { from: frame.id, plan } : null);
  };
  const back = () => {
    if (history.length < 2 || move) return;
    const left = history.at(-1)!;
    const plan = presentTransitionPlan(left.transition, {
      back: true,
      reducedMotion: prefersReducedMotion(),
    });
    setHotspots(null);
    setHistory((current) => current.slice(0, -1));
    setMove(
      plan && frames.some((item) => item.id === left.frameId) ? { from: left.frameId, plan } : null,
    );
  };
  /** Outlines every link on the frame for a moment: a click that hit none shows where they are. */
  const flashHotspots = () => {
    const box = stage.current?.getBoundingClientRect();
    const shadow = arriving.current?.firstElementChild?.shadowRoot;
    if (!box || !shadow) return;
    const rects = links.flatMap((link) => {
      const element = shadow.querySelector(
        `[${DESIGN_LAYER_ATTRIBUTE}="${CSS.escape(link.layerId)}"]`,
      );
      if (!element || element.getClientRects().length === 0) return [];
      const rect = element.getBoundingClientRect();
      return [
        {
          key: link.layerId,
          x: rect.left - box.left,
          y: rect.top - box.top,
          width: rect.width,
          height: rect.height,
        },
      ];
    });
    setHotspots((current) => ({ nonce: (current?.nonce ?? 0) + 1, rects }));
  };
  // Presses, not clicks: the renderer disables buttons, and the browser never clicks a disabled one.
  const pressed = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (event: PointerEvent) => {
    event.stopPropagation();
    pressed.current = event.button === 0 ? { x: event.clientX, y: event.clientY } : null;
  };
  const onPointerUp = (event: PointerEvent) => {
    event.stopPropagation();
    const start = pressed.current;
    pressed.current = null;
    if (!start || event.button !== 0 || move || !frame) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > MAX_PRESS_TRAVEL) return;
    if ((event.target as Element).closest("[data-canvas-present-bar]")) return;
    // A press in a portal (the width menu) bubbles here through React, not the DOM.
    if (!dialog.current?.contains(event.target as Node)) return;
    const byLayer = new Map(links.map((link) => [link.layerId, link]));
    // The pressed layer or the nearest linked layer around it.
    for (const target of event.nativeEvent.composedPath()) {
      if (target === stage.current) break;
      if (!(target instanceof Element)) continue;
      const link = byLayer.get(target.getAttribute(DESIGN_LAYER_ATTRIBUTE) ?? "");
      if (link) return go(link.to, link.transition);
    }
    flashHotspots();
  };

  const onKey = useStableCallback((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // An open width menu has focus and handles its own Esc and arrows.
    if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
    if (event.key === "Escape") close();
    else if (event.key === "ArrowLeft" || event.key === "Backspace") back();
    // → has no "next" to follow: a prototype moves through its links only.
    else if (event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window key listener (capture) so Esc and ← reach the player before the app's own shortcuts
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [onKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the window size, which frames are scaled to fit
  useEffect(() => {
    const resize = () => setRoom({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const restoreFocus = useStableCallback(() => editor.focusCanvas());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- takes the keyboard from the canvas while presenting and gives it back on close
  useLayoutEffect(() => {
    dialog.current?.focus({ preventScroll: true });
    return () => restoreFocus();
  }, [restoreFocus]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the link transition on the frames' DOM with the Web Animations API, then drops the frame left behind
  useLayoutEffect(() => {
    if (!move) return;
    const options = { duration: move.plan.durationMs, easing: EASING, fill: "both" as const };
    const running = [
      move.plan.arriving ? arriving.current?.animate(move.plan.arriving, options) : undefined,
      move.plan.leaving ? leaving.current?.animate(move.plan.leaving, options) : undefined,
    ].filter((animation) => animation !== undefined);
    let cancelled = false;
    void Promise.all(running.map((animation) => animation.finished)).then(
      () => {
        if (!cancelled) setMove(null);
      },
      () => {},
    );
    return () => {
      cancelled = true;
      for (const animation of running) animation.cancel();
    };
  }, [move]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer ends the hotspot flash
  useEffect(() => {
    if (!hotspots) return;
    const timer = window.setTimeout(() => setHotspots(null), HOTSPOT_MS);
    return () => window.clearTimeout(timer);
  }, [hotspots]);

  const leavingView =
    leavingFrame && move ? (
      <PresentFrame
        key={`leaving:${leavingFrame.id}`}
        ref={leaving}
        frame={leavingFrame}
        context={context}
        scale={scale}
      />
    ) : null;
  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={gt("Present")}
      tabIndex={-1}
      data-canvas-present=""
      style={{ "--canvas-page-color": page?.color ?? "var(--canvas-backdrop)" } as CSSProperties}
      className="fixed inset-0 z-50 flex flex-col bg-(--canvas-page-color) outline-none select-none [-webkit-app-region:no-drag]"
      {...CONTAINED}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onClick={contain}
    >
      <div className="flex min-h-0 flex-1 items-center justify-center">
        {frame ? (
          <div
            ref={stage}
            data-canvas-present-stage=""
            className="relative overflow-clip"
            style={{ width: frame.width * scale, height: frame.height * scale }}
          >
            {move?.plan.leavingOnTop ? null : leavingView}
            <PresentFrame
              key={frame.id}
              ref={arriving}
              frame={frame}
              context={context}
              scale={scale}
            />
            {move?.plan.leavingOnTop ? leavingView : null}
            {hotspots ? (
              <div key={hotspots.nonce} className="pointer-events-none absolute inset-0">
                {hotspots.rects.map((rect) => (
                  <div
                    key={rect.key}
                    data-canvas-present-hotspot={rect.key}
                    ref={(node) => {
                      if (node && !prefersReducedMotion())
                        node.animate(
                          [{ opacity: 1 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }],
                          {
                            duration: HOTSPOT_MS,
                            fill: "forwards",
                          },
                        );
                    }}
                    className="absolute rounded-sm border-2 border-(--canvas-accent) bg-(--canvas-accent)/12"
                    style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
                  />
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {gt("This page has no frames to present.")}
          </p>
        )}
      </div>
      <div className="flex shrink-0 justify-center px-2 pb-3">
        <div
          data-canvas-present-bar=""
          className={cn(
            CANVAS_FLOATING_SURFACE_CLASS_NAME,
            "flex max-w-full min-w-0 items-center gap-0.5 p-1",
          )}
        >
          <IconButton
            label={gt("Back")}
            tooltip={gt("Back")}
            size="icon-sm"
            disabled={history.length < 2}
            onClick={back}
          >
            <ArrowLeftIcon />
          </IconButton>
          <span className="min-w-0 truncate px-2 text-xs text-muted-foreground">
            {frame?.title}
            {breakpointName ? ` · ${breakpointName}` : null}
          </span>
          {stored?.breakpoints?.length ? (
            <PresentWidthMenu
              frame={stored}
              shown={frame?.width ?? stored.width}
              onPick={setWidth}
            />
          ) : null}
          <IconButton label={gt("Close")} tooltip={gt("Close")} size="icon-sm" onClick={close}>
            <XIcon />
          </IconButton>
        </div>
      </div>
    </div>
  );
}

/** Picks the width the frame is presented at: its own or one of its breakpoints'. */
function PresentWidthMenu({
  frame,
  shown,
  onPick,
}: {
  frame: DesignFrame;
  shown: number;
  onPick: (width: number | null) => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button variant="ghost" size="xs" aria-label={gt("Width")}>
            <span className="tabular-nums">{shown}</span>
            <ChevronDownIcon />
          </Button>
        }
      />
      <MenuPopup side="top" align="end">
        <MenuRadioGroup
          value={shown}
          onValueChange={(value: number) => onPick(value === frame.width ? null : value)}
        >
          {[{ name: frame.title, width: frame.width }, ...(frame.breakpoints ?? [])].map(
            (option) => (
              <MenuRadioItem key={option.width} value={option.width}>
                <span className="flex min-w-0 items-center gap-2">
                  <span className="flex size-3.5 shrink-0">
                    <MenuRadioItemIndicator />
                  </span>
                  <span className="max-w-48 min-w-0 flex-1 truncate">{option.name}</span>
                  <MenuItemDetail>{option.width}</MenuItemDetail>
                </span>
              </MenuRadioItem>
            ),
          )}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

/** One frame at `scale`, through the canvas's own frame renderer. */
function PresentFrame({
  frame,
  context,
  scale,
  ref,
}: {
  frame: DesignFrame;
  context: DesignRenderContext;
  scale: number;
  ref: Ref<HTMLDivElement>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<DesignFrameRenderer | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- renders the frame's layers into its shadow root, a DOM tree React does not own
  useLayoutEffect(() => {
    const element = host.current!;
    const shadow = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    const current = renderer.current ?? attachDesignFrameRenderer(shadow);
    renderer.current = current;
    current.update(frame, context);
  }, [context, frame]);
  return (
    <div
      ref={ref}
      data-canvas-present-frame={frame.id}
      className="absolute top-0 left-0 overflow-clip"
      style={{ width: frame.width * scale, height: frame.height * scale }}
    >
      <div
        ref={host}
        className="origin-top-left"
        style={{ width: frame.width, height: frame.height, transform: `scale(${scale})` }}
      />
    </div>
  );
}
