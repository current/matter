import type { DesignFrame } from "@t3tools/contracts";
import { designFrameLinks } from "@t3tools/shared/matterDesign/designCanvasPrototype";
import { designPageTokenDeclarations } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useGT } from "gt-react";
import { claimShortcuts } from "../lib/shortcutClaims";
import { screenToWorld } from "~/components/matterDesign/lib/designCanvas";
import { useStableCallback } from "~/hooks/useStableCallback";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { Empty, EmptyDescription, EmptyHeader } from "../../ui/empty";
import {
  selectionKey,
  useActiveAgentFrames,
  useCanvasActivityStore,
  useCanvasEditorStore,
  type CanvasSelectionItem,
} from "../canvasStores";
import { useCanvasAssetUrls } from "../canvasAssets";
import { CanvasAgentReveals } from "./CanvasAgentActivity";
import { CANVAS_FILE_DROP_HIGHLIGHT_CLASS_NAME } from "./canvasChrome";
import { CanvasCommentLayer } from "./CanvasComments";
import { useCanvasEditor } from "./CanvasEditorContext";
import { CANVAS_FRAME_LABEL_HEIGHT, CanvasFrameView, frameLabelShowsSize } from "./CanvasFrameView";
import { createCanvasFrameCuller } from "./canvasFrameCulling";
import { canvasBreakpointViewRects } from "./canvasBreakpointViews";
import { CanvasOverlay, type CanvasOverlayHandle } from "./CanvasOverlay";
import { CanvasPenLayer } from "./CanvasPenLayer";
import { startCanvasPathEdit } from "./canvasPathEdit";
import { CanvasPresentHost } from "./CanvasPresent";
import { CanvasPrototypeArrows } from "./CanvasPrototypeArrows";
import { openCanvasPresent, useCanvasPrototypeStore } from "./canvasPrototype";
import { CanvasFloatingToolbar, CanvasZoomMenu } from "./CanvasToolbar";
import {
  pasteIntoCanvas,
  readClipboard,
  readPaste,
  type CanvasPasteMode,
  type ClipboardContent,
} from "./canvasClipboard";
import { showCanvasContextMenu, showCanvasEmptyMenu } from "./canvasContextMenu";
import { showCanvasToast, showHiddenCanvasComments } from "./canvasToasts";
import {
  alignSelection,
  distributeSelection,
  resizeSelectionBy,
  resizeSelectionTo,
} from "../inspector/layoutActions";
import { inspectorModelOf } from "../inspector/useInspectorModel";
import { createCanvasGestureLayer, type CanvasGestureLayer } from "./canvasGestureLayer";
import { toggleSelectionLayoutGrids } from "./canvasLayoutGrid";
import { elementBox, framesWithBlockedLabels, screenToWorldRect } from "./canvasMeasure";
import { exportShortcutItems, makeCanvasExportActions } from "./canvasSelectionExport";
import { parentSelection } from "./canvasSelection";
import {
  CANVAS_OPACITY_DIGIT_MS,
  canvasKeyOf,
  canvasShortcutLabelFor,
  isCanvasKeyTarget,
  matchCanvasShortcut,
  type CanvasShortcut,
} from "./canvasShortcuts";
import { useCanvasCameraCommands, useCanvasViewportCamera } from "./useCanvasCamera";
import {
  useCanvasGestures,
  type CanvasFrameDrafts,
  type CanvasPendingComment,
} from "./useCanvasGestures";
import { mostlyOutOfView, useCanvasAgentReveal } from "./useCanvasAgentReveal";
import { isCanvasTextEditChord, useCanvasTextEditing } from "./useCanvasTextEditing";
import { useCanvasMotionHover } from "./canvasMotion";
import { useDesignCompare } from "../compare/useDesignCompare";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Set on the canvas while an image it takes is dragged over it (the drop highlight shows). */
const FILE_DROP_ATTRIBUTE = "data-canvas-file-drop";

/** Whether a drag carries files (a text or layer drag does not). */
const isFileDrag = (transfer: DataTransfer) => [...transfer.types].includes("Files");

/** Drops each draft value the saved frames now hold, and drafts of frames that are gone. */
function settleDrafts(
  current: CanvasFrameDrafts,
  saved: readonly DesignFrame[],
): CanvasFrameDrafts {
  let changed = false;
  const next: Record<string, Partial<DesignFrame>> = {};
  for (const [id, draft] of Object.entries(current)) {
    const frame = saved.find((item) => item.id === id);
    if (!frame) {
      changed = true;
      continue;
    }
    const pending = Object.entries(draft).filter(
      ([key, value]) => frame[key as keyof DesignFrame] !== value,
    );
    if (pending.length !== Object.keys(draft).length) changed = true;
    if (pending.length) next[id] = Object.fromEntries(pending);
  }
  return changed ? next : current;
}

/**
 * The canvas: frames on an infinite world under this client's camera, with selection chrome,
 * gestures, shortcuts, paste, drop and comments. Gestures and the camera write to the DOM while
 * they run, so this tree renders when one starts or settles, never per pointer move.
 */
export function CanvasViewport({
  className,
  zoomOutside = false,
  toolbar = false,
}: {
  className?: string;
  /**
   * The surrounding surface shows `CanvasZoomMenu` (the app's top bar or the pane header), so
   * the canvas does not.
   */
  zoomOutside?: boolean;
  /** The floating toolbar, bottom-centre (with the zoom menu when `zoomOutside` is off). */
  toolbar?: boolean;
}) {
  const gt = useGT();
  const editor = useCanvasEditor();
  const compare = useDesignCompare({ offer: true });
  const { work, page, readOnly, selection, select, editingText, camera, commands } = editor;
  const tool = useCanvasEditorStore((state) => state.tool);
  const setTool = useCanvasEditorStore((state) => state.setTool);
  const root = useRef<HTMLDivElement>(null);
  // The editor gives the keyboard back to this element after a rename (focusCanvas).
  const { attachViewport } = editor;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the viewport DOM node to the editor, which focuses it outside render
  useLayoutEffect(() => {
    attachViewport(root.current);
    return () => attachViewport(null);
  }, [attachViewport]);
  const world = useRef<HTMLDivElement>(null);
  const live = useRef<HTMLDivElement>(null);
  const reveals = useRef<HTMLDivElement>(null);
  /** Beneath the frames: prototype link curves pass behind frame content. */
  const [arrowUnderlay, setArrowUnderlay] = useState<HTMLDivElement | null>(null);
  const gestureLayer = useRef<CanvasGestureLayer | null>(null);
  const overlay = useRef<CanvasOverlayHandle | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const isSpaceHeld = useStableCallback(() => spaceHeld);
  // Holding ⌥ measures from the selection to the hovered layer (or its parent).
  const [altHeld, setAltHeld] = useState(false);
  const [hover, setHover] = useState<CanvasSelectionItem | null>(null);
  // The layers panel marks the hovered layer's row too (only that row and the last one render).
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the hover, which gestures set through updaters, into the editor store the layers panel reads
  useEffect(() => {
    useCanvasEditorStore.getState().setCanvasHover(hover);
  }, [hover]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears this canvas's hover from the editor store when it unmounts
  useEffect(() => () => useCanvasEditorStore.getState().setCanvasHover(null), []);
  // Hover styles preview on the hovered layer and its ancestors; playback rests when this
  // canvas leaves the page or the work.
  useCanvasMotionHover(editor, hover);
  const [drafts, setDrafts] = useState<CanvasFrameDrafts>({});
  const [pendingComment, setPendingComment] = useState<CanvasPendingComment | null>(null);
  // The comment being written, for code that runs outside a render (gestures, agent reveals).
  const isWritingComment = useStableCallback(() => pendingComment !== null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const agentFrames = useActiveAgentFrames(work.id, page.id);
  // Same `${workId}/${pageId}` key as the activity store: which chat writes each active frame.
  const agentActivity = useCanvasActivityStore((state) => state.frames[`${work.id}/${page.id}`]);
  const assetUrl = useCanvasAssetUrls(work.id, work.assets);
  const renderContext = {
    assetUrl,
    fonts: editor.fonts,
    // Only token fields: a new context re-patches every layer, dropping in-flight previews.
    tokens: designPageTokenDeclarations(
      {
        tokens: work.tokens,
        tokenModes: work.tokenModes,
        tokenTheme: work.tokenTheme,
        tokenLibraries: work.tokenLibraries,
      },
      { tokenMode: page.tokenMode },
    ),
  };
  const uiHidden = useCanvasEditorStore((state) => state.uiHidden);

  // Drafts give way once the saved document catches up with them.
  const [draftedFrames, setDraftedFrames] = useState(page.frames);
  if (draftedFrames !== page.frames) {
    setDraftedFrames(page.frames);
    setDrafts((current) => settleDrafts(current, page.frames));
  }
  // Hidden frames (the layers panel's eye) are not on the canvas at all.
  // oxlint-disable-next-line t3code/no-manual-memo -- the compiler can't tell page.frames is an array, so the later frames.map in JSX ends its cache scope; the overlay and gesture effects need a stable array
  const frames = useMemo(
    () =>
      page.frames
        .filter((frame) => frame.hidden !== true)
        .map((frame) => ({ ...frame, ...drafts[frame.id] })),
    [drafts, page.frames],
  );
  const frameById = new Map(frames.map((frame) => [frame.id, frame]));
  // Labels that would cover a neighbouring frame stay hidden (unless the frame is selected).
  const blockedLabels = framesWithBlockedLabels(
    frames,
    editor.viewport.zoom,
    CANVAS_FRAME_LABEL_HEIGHT,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- creates the imperative gesture layer on its DOM node and clears it on unmount
  useLayoutEffect(() => {
    gestureLayer.current = live.current ? createCanvasGestureLayer(live.current) : null;
    return () => gestureLayer.current?.clear();
  }, []);

  const text = useCanvasTextEditing();
  const panning = tool === "hand" || spaceHeld;
  const gestures = useCanvasGestures({
    root,
    gestureLayer,
    overlay,
    frames,
    tool,
    panning,
    spaceHeld: isSpaceHeld,
    setDrafts,
    setHover,
    text,
    // Comments hidden with ⇧C come back for the comment being placed.
    onComment: (pending) => {
      showHiddenCanvasComments();
      setPendingComment(pending);
    },
    // A comment attaches to a frame; a click beside every frame says where to click instead,
    // unless it only dismissed the comment being written.
    onCommentMissed: () => {
      if (!isWritingComment())
        showCanvasToast(gt("Comments attach to a frame. Click inside one."), "info");
    },
    onRenameFrame: setRenaming,
    onHandleDoubleClick: (axes, fill) =>
      void resizeSelectionTo(inspectorModelOf(editor), fill ? "fill" : "fit", axes),
    newText: gt("Text"),
    countLabel: (count) =>
      gt("{count, plural, one {{count} selected} other {{count} selected}}", { count }),
  });
  const gestureActive = useStableCallback(() => gestures.active());
  const wheelPaused = useStableCallback(() => gestures.panning());
  useCanvasViewportCamera({ root, world, pausedWheel: wheelPaused });
  const viewportElement = useStableCallback(() => root.current);
  const zoom = useCanvasCameraCommands(viewportElement);
  // Frames draw their labels at the live zoom, so a camera commit renders none of them.
  const liveZoom = useStableCallback(() => camera.get().zoom);
  // Frames away from the camera keep their layers out of the DOM (canvasFrameCulling).
  const [culler] = useState(createCanvasFrameCuller);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- feeds the culler the live camera and the viewport's size, which change outside React
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () =>
      culler.update({ size: { width: element.clientWidth, height: element.clientHeight } });
    measure();
    culler.update({ view: camera.get() });
    const unsubscribe = camera.subscribe((view) => culler.update({ view }));
    const unobserve = observeResize(element, measure);
    return () => {
      unsubscribe();
      unobserve();
    };
  }, [camera, culler]);
  // Breakpoint views cull on their own, under their view keys.
  // oxlint-disable-next-line t3code/no-manual-memo -- the culler's frames must stay one array while the frames do
  const cullRects = useMemo(
    () =>
      frames.some((frame) => frame.breakpoints?.length)
        ? frames.flatMap((frame) => [
            frame,
            ...canvasBreakpointViewRects(frame).map((view) => ({ ...view, id: view.key })),
          ])
        : frames,
    [frames],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the culler where the frames are now
  useLayoutEffect(() => culler.update({ frames: cullRects }), [culler, cullRects]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drops the culler's queued builds when the canvas goes
  useEffect(() => () => culler.dispose(), [culler]);
  const exports = makeCanvasExportActions(editor);
  // Choosing the Comment tool shows comments hidden with ⇧C; ⇧C while it is on still hides them.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the tool lives in the editor store and changes from many places; this un-hides comments in that store
  useEffect(() => {
    if (tool === "comment") showHiddenCanvasComments();
  }, [tool]);

  /** The camera's centre, in world pixels: where pastes and inserted images land. */
  const center = () => {
    const element = root.current!;
    return screenToWorld(camera.get(), element.clientWidth / 2, element.clientHeight / 2);
  };
  const pasteContent = async (content: ClipboardContent | null, mode: CanvasPasteMode) => {
    if (content) await pasteIntoCanvas(editor, commands, content, center(), mode);
  };
  const paste = (data: DataTransfer | null) => pasteContent(readPaste(data), "normal");
  /** ⌘⇧V, ⌘⇧R and the menus read the clipboard themselves: no paste event comes with them. */
  const pasteFromClipboard = async (mode: CanvasPasteMode) =>
    pasteContent(await readClipboard(), mode);
  /** Hide UI takes the panels and tools away: a toast says how to bring them back. */
  const toggleUi = () => {
    const store = useCanvasEditorStore.getState();
    store.toggleUi();
    if (useCanvasEditorStore.getState().uiHidden)
      showCanvasToast(
        gt("UI hidden. Press {shortcut} to show it", {
          shortcut: canvasShortcutLabelFor({ id: "toggle-ui" }) ?? ".",
        }),
      );
  };

  /** The last opacity digit, while a second one can still make an exact value. */
  const digits = useRef<{ digit: number; time: number } | null>(null);

  const runShortcut = (shortcut: CanvasShortcut) => {
    switch (shortcut.id) {
      case "export-files":
        // ⌘⇧E exports the selection, else every node on the page with export rows.
        if (!gestures.active()) void exports.exportFiles(exportShortcutItems(editor));
        return;
      case "copy-png":
        return void exports.copyPng(selection);
      case "copy-code":
        return void exports.copyCode(selection[0]!, shortcut.format);
      case "undo":
        return void editor.undo();
      case "redo":
        return void editor.redo();
      case "duplicate":
        return void commands.duplicate();
      case "copy-styles":
        commands.copyStyles();
        return showCanvasToast(gt("Styles copied"));
      case "paste-styles":
        if (!commands.canPasteStyles()) return;
        return void commands.pasteStyles().then(() => showCanvasToast(gt("Styles pasted")));
      case "wrap":
        return void commands.wrap();
      case "create-component":
        return void commands.createComponent();
      case "frame-selection":
        return void commands.frameSelection();
      case "unlock-all":
        return void commands.unlockAll().then(() => showCanvasToast(gt("All layers unlocked")));
      case "remove-flex":
        return void commands.removeFlex();
      case "clip-content":
        return void commands.toggleClip();
      case "text-align":
        return void commands.alignText(shortcut.align);
      case "text-format":
        return void commands.formatText(shortcut.format);
      case "text-step":
        return void commands.stepText(shortcut.step, shortcut.direction);
      case "select-others":
        return commands.selectOthers();
      case "paste-special":
        return void pasteFromClipboard(shortcut.mode);
      case "rename": {
        const only = selection[0];
        if (!only || readOnly) return;
        if (only.kind === "frame") return setRenaming(only.frameId);
        return useCanvasEditorStore
          .getState()
          .requestPanel({ kind: "rename", key: selectionKey(only) });
      }
      case "opacity-digit": {
        // 1 is 10% … 0 is 100%; a second digit within 600 ms makes it exact (4, 5 → 45%).
        const now = performance.now();
        const previous = digits.current;
        const exact = previous !== null && now - previous.time <= CANVAS_OPACITY_DIGIT_MS;
        digits.current = exact ? null : { digit: shortcut.digit, time: now };
        const percent = exact
          ? previous.digit * 10 + shortcut.digit
          : shortcut.digit === 0
            ? 100
            : shortcut.digit * 10;
        showCanvasToast(gt("Opacity {percent}%", { percent }));
        return void commands.setOpacity(percent);
      }
      case "page": {
        const at = work.pages.findIndex((item) => item.id === page.id);
        const next = work.pages[at + shortcut.step];
        if (next && editor.selectPage) editor.selectPage(next.id);
        return;
      }
      case "frame-step": {
        const next = commands.stepFrame(shortcut.step);
        if (next) zoom.fit([next]);
        return;
      }
      case "dashboard":
        return editor.openLibrary?.();
      case "present":
        return void openCanvasPresent(editor);
      case "toggle-ui":
        return toggleUi();
      case "show-layers":
        return useCanvasEditorStore.getState().requestPanel({ kind: "layers" });
      case "collapse-layers":
        return useCanvasEditorStore.getState().requestPanel({ kind: "collapse" });
      case "toggle-comments": {
        const store = useCanvasEditorStore.getState();
        store.toggleComments();
        return showCanvasToast(
          useCanvasEditorStore.getState().commentsHidden
            ? gt("Comments hidden")
            : gt("Comments shown"),
        );
      }
      case "toggle-layout-grid":
        // The grid appearing or going is its own feedback; a toast would cover the inspector.
        return void toggleSelectionLayoutGrids(editor);
      case "ungroup":
        return void commands.ungroup();
      case "toggle-hidden":
        return void commands.toggleHidden();
      case "toggle-locked":
        return void commands.toggleLocked();
      case "copy":
        return void commands.copy();
      case "cut":
        return void commands.cut();
      case "select-all":
        return commands.selectSiblings();
      case "zoom":
        return zoom.zoomBy(shortcut.factor);
      case "zoom-100":
        return zoom.actualSize();
      case "fit-all":
        return zoom.fitAll();
      case "fit-selection":
        return zoom.fitSelection();
      case "delete":
        return void commands.remove();
      case "escape": {
        if (tool !== "move") return setTool("move");
        const only = selection.length === 1 ? selection[0]! : null;
        const parent =
          only && !shortcut.deselect ? parentSelection(editor.layers(only.frameId), only) : null;
        return select(parent ? [parent] : []);
      }
      case "select-parent":
        return commands.selectParent();
      case "enter": {
        const item = selection[0];
        if (!item || readOnly) return;
        if (item.kind === "layer" && (text.start(item) || startCanvasPathEdit(editor, item)))
          return;
        return commands.selectChildren();
      }
      case "cycle-sibling":
        return commands.cycleSibling(shortcut.step);
      case "add-flex":
        return void commands.addFlex();
      case "arrange":
        return void commands.arrange(shortcut.mode);
      case "nudge":
        return void commands.nudge(shortcut.dx, shortcut.dy);
      case "tool": {
        // Choosing the Text tool with one text layer selected edits it.
        const only = selection.length === 1 ? selection[0]! : null;
        if (shortcut.tool === "text" && only?.kind === "layer" && text.start(only)) return;
        return setTool(shortcut.tool);
      }
      case "hold-space":
        return setSpaceHeld(true);
      case "align":
        return void alignSelection(inspectorModelOf(editor), shortcut.mode);
      case "distribute":
        return void distributeSelection(inspectorModelOf(editor), shortcut.axis);
      case "resize-to":
        return void resizeSelectionTo(inspectorModelOf(editor), shortcut.mode);
      case "resize-by":
        return void resizeSelectionBy(inspectorModelOf(editor), shortcut.dw, shortcut.dh);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (editingText) return;
    if (event.key === "Alt") setAltHeld(true);
    if (event.key === "Escape" && gestures.cancel()) {
      event.preventDefault();
      return;
    }
    if (!isCanvasKeyTarget(event.target, root.current!)) return;
    const shortcut = matchCanvasShortcut(canvasKeyOf(event, isMac), {
      selection: selection.length,
      singleLayer: selection.length === 1 && selection[0]!.kind === "layer",
      readOnly,
      spaceHeld,
    });
    if (!shortcut) return;
    event.preventDefault();
    event.stopPropagation();
    runShortcut(shortcut);
  };
  // The app's shortcuts listen on the window and see every key first. While the canvas has
  // focus it claims the presses it handles itself (a live text edit's ⌘B / ⌘I / ⌘U and undo,
  // otherwise its own shortcuts), so ⌘B bolds instead of toggling the sidebar. Elsewhere the
  // app's shortcuts are untouched.
  const claimState = useStableCallback(() => ({
    editing: editingText !== null,
    selection: selection.length,
    singleLayer: selection.length === 1 && selection[0]!.kind === "layer",
    readOnly,
    spaceHeld,
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the canvas's claim with the app's window-level shortcut handler while mounted
  useEffect(
    () =>
      claimShortcuts((event) => {
        const element = root.current;
        const target = event.target;
        if (!element || !(target instanceof Node) || !element.contains(target)) return false;
        const state = claimState();
        if (state.editing) return isCanvasTextEditChord(event, isMac);
        if (!isCanvasKeyTarget(target, element)) return false;
        return matchCanvasShortcut(canvasKeyOf(event, isMac), state) !== null;
      }),
    [claimState],
  );
  // The canvas shows what an agent works on: a frame it starts writing off screen comes into view,
  // unless the user is mid-gesture, typing into a layer or writing a comment.
  useCanvasAgentReveal({
    root,
    workId: work.id,
    pageId: page.id,
    frames,
    cameraPlaced: editor.cameraPlaced,
    camera,
    commands: zoom,
    busy: () => gestureActive() || claimState().editing || isWritingComment(),
  });
  // An undo or redo shows what it changed: once its page shows, the camera brings it into view
  // when less than a quarter of it is on the canvas (the agent reveal's rule), never zooming in.
  const revealRequest = useCanvasEditorStore((state) => state.revealRequest);
  const revealed = useRef(revealRequest?.nonce ?? 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the DOM and moves the live camera when the editor store asks for a reveal
  useEffect(() => {
    const request = revealRequest;
    const element = root.current;
    if (!request || !element || request.nonce === revealed.current) return;
    if (request.workId !== work.id || request.pageId !== page.id || !editor.cameraPlaced) return;
    revealed.current = request.nonce;
    const origin = element.getBoundingClientRect();
    const view = camera.get();
    const rects = request.items.flatMap((item) => {
      const frame = frameById.get(item.frameId);
      if (!frame) return [];
      const layer = item.kind === "layer" ? editor.elementFor(item) : null;
      const box = layer ? elementBox(layer, origin) : null;
      return [
        box
          ? screenToWorldRect(box, view)
          : { x: frame.x, y: frame.y, width: frame.width, height: frame.height },
      ];
    });
    if (mostlyOutOfView(rects, view, element.clientWidth, element.clientHeight))
      zoom.fit(rects, { maxZoom: view.zoom });
  }, [camera, editor, frameById, page.id, revealRequest, revealed, work.id, zoom]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keyup and blur listeners notice ⌥ released outside the canvas
  useEffect(() => {
    if (!altHeld) return;
    const release = (event: KeyboardEvent) => {
      if (event.key === "Alt") setAltHeld(false);
    };
    const blur = () => setAltHeld(false);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", blur);
    };
  }, [altHeld]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- window keyup and blur listeners notice space released outside the canvas
  useEffect(() => {
    if (!spaceHeld) return;
    const release = (event: KeyboardEvent) => {
      if (event.key === " ") setSpaceHeld(false);
    };
    const blur = () => setSpaceHeld(false);
    window.addEventListener("keyup", release);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", blur);
    };
  }, [spaceHeld]);

  const pasteNow = useStableCallback(paste);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- document paste listener; paste events go to the document, not the focused canvas
  useEffect(() => {
    const element = root.current!;
    const onPaste = (event: ClipboardEvent) => {
      if (editingText) return;
      if (document.activeElement !== element && !element.contains(document.activeElement)) return;
      event.preventDefault();
      void pasteNow(event.clipboardData);
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [editingText, pasteNow]);

  /**
   * Files dragged over the canvas: an image on an editable work is taken (a copy, with the drop
   * highlight); anything else is refused, and the browser never opens a file dropped here.
   */
  const fileDrop = useRef(0);
  const setFileDropShown = (shown: boolean) => {
    if (!shown) fileDrop.current = 0;
    root.current?.toggleAttribute(FILE_DROP_ATTRIBUTE, shown);
  };
  const takesFiles = (transfer: DataTransfer) =>
    !readOnly &&
    [...transfer.items].some((item) => item.kind === "file" && item.type.startsWith("image/"));
  const onDragEnter = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    fileDrop.current++;
    if (takesFiles(event.dataTransfer)) setFileDropShown(true);
  };
  const onDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    if (--fileDrop.current <= 0) setFileDropShown(false);
  };
  const onDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = takesFiles(event.dataTransfer) ? "copy" : "none";
  };
  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDrag(event.dataTransfer)) return;
    event.preventDefault();
    setFileDropShown(false);
    const file = [...event.dataTransfer.files].find((item) => item.type.startsWith("image/"));
    if (!file || readOnly) return;
    const box = root.current!.getBoundingClientRect();
    const at = screenToWorld(camera.get(), event.clientX - box.left, event.clientY - box.top);
    void commands.placeImage(file, at, center());
  };

  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    // A right-click in a popup the canvas's controls opened reaches here through the portal.
    if (!root.current?.contains(event.target as Node)) return;
    event.preventDefault();
    if (
      tool !== "move" ||
      (event.target as HTMLElement).closest(
        "[data-canvas-comments],[data-canvas-toolbar],[data-canvas-zoom-corner]",
      )
    )
      return;
    // Right-click selects what is under the pointer (unless already selected).
    const label = (event.target as HTMLElement).closest<HTMLElement>("[data-canvas-frame-label]");
    const pressed: CanvasSelectionItem | null = label
      ? { kind: "frame", frameId: label.dataset.canvasFrameLabel! }
      : gestures.hitAt(event.clientX, event.clientY, isMac ? event.metaKey : event.ctrlKey);
    if (!pressed) {
      // Empty canvas: paste, step through the frames, show or hide the UI.
      if (selection.length) select([]);
      return void showCanvasEmptyMenu({
        position: { x: event.clientX, y: event.clientY },
        readOnly,
        hasFrames: page.frames.length > 0,
        uiHidden,
        onPaste: () => void pasteFromClipboard("normal"),
        onFrameStep: (step) => {
          const next = commands.stepFrame(step);
          if (next) zoom.fit([next]);
        },
        onToggleUi: toggleUi,
      });
    }
    if (!selection.some((item) => selectionKey(item) === selectionKey(pressed))) select([pressed]);
    const position = { x: event.clientX, y: event.clientY };
    // The menu reads the editor once the new selection has rendered.
    requestAnimationFrame(
      () =>
        void showCanvasContextMenu({
          commands,
          position,
          onPaste: (mode) => void pasteFromClipboard(mode),
          layersAt: gestures.layersAt(position.x, position.y),
          onCompare: compare,
          onRename: (item) =>
            item.kind === "frame"
              ? setRenaming(item.frameId)
              : useCanvasEditorStore
                  .getState()
                  .requestPanel({ kind: "rename", key: selectionKey(item) }),
        }),
    );
  };

  // A frame is renamed in its label. A stable callback keeps the memoised frames still.
  const renameFrame = useStableCallback((frameId: string, title: string | null) => {
    setRenaming(null);
    const value = title?.trim().slice(0, 120);
    if (value && value !== editor.frame(frameId)?.title)
      void editor.run({ kind: "layout", frames: [{ id: frameId, title: value }] });
  });
  /** A rename ended with Enter or Escape: the canvas takes the keyboard back. */
  const focusViewport = useStableCallback(() => root.current?.focus({ preventScroll: true }));

  const selectedFrames = new Set(
    selection.filter((item) => item.kind === "frame").map((item) => item.frameId),
  );
  // Frames whose layers stay built wherever the camera is: what the selection, a text edit, an
  // agent or the prototype arrows measure. A comment pin waits for its frame (registerFrame).
  const prototypeShown = useCanvasPrototypeStore(
    (state) => state.tab === "prototype" && (state.inspectors[work.id] ?? 0) > 0,
  );
  const pinnedFrames = new Set([
    ...selection.map((item) => item.frameId),
    ...(editingText ? [editingText.frameId] : []),
    ...agentFrames,
    ...(prototypeShown
      ? frames.filter((frame) => designFrameLinks(frame).length > 0).map((frame) => frame.id)
      : []),
  ]);
  const hoveredFrame = hover?.kind === "frame" ? hover.frameId : null;
  const agentKey = [...agentFrames].join(",");
  // Built from the key, so the memoised overlay re-renders only when the active frames change.
  const agentFrameSet = new Set(agentKey ? agentKey.split(",") : []);
  const worldRect = (frameId: string, layerId: string) => {
    const element = editor.elementFor({ kind: "layer", frameId, layerId });
    const box =
      element && root.current ? elementBox(element, root.current.getBoundingClientRect()) : null;
    return box ? screenToWorldRect(box, camera.get()) : null;
  };

  return (
    <div
      ref={root}
      tabIndex={0}
      role="application"
      aria-label={gt("Design canvas")}
      data-canvas-viewport=""
      data-canvas-page={page.id}
      style={
        { "--canvas-page-color": page.color ?? "var(--canvas-backdrop)" } as React.CSSProperties
      }
      className={cn(
        "relative size-full touch-none overflow-hidden bg-(--canvas-page-color) outline-none select-none",
        panning
          ? "cursor-grab data-[canvas-gesture=pan]:cursor-grabbing"
          : tool === "move"
            ? "cursor-default"
            : tool === "text"
              ? "cursor-text"
              : tool === "comment"
                ? "cursor-(--canvas-comment-cursor)"
                : "cursor-crosshair",
        className,
      )}
      onKeyDown={onKeyDown}
      onPointerDown={gestures.onPointerDown}
      onPointerMove={(event) => {
        if (!gestures.active() && event.altKey !== altHeld) setAltHeld(event.altKey);
        gestures.onPointerMove(event);
      }}
      onPointerUp={gestures.onPointerUp}
      onPointerCancel={gestures.onPointerCancel}
      onPointerLeave={gestures.onPointerLeave}
      onDragEnter={onDragEnter}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onContextMenu={onContextMenu}
    >
      <div ref={setArrowUnderlay} className="pointer-events-none absolute inset-0" aria-hidden />
      {/* The camera transform is written by useCanvasViewportCamera, outside React. */}
      <div ref={world} data-canvas-world="" className="absolute top-0 left-0 origin-top-left">
        {frames.map((frame) => (
          <CanvasFrameView
            key={frame.id}
            workId={work.id}
            frame={frame}
            context={renderContext}
            liveZoom={liveZoom}
            showSize={frameLabelShowsSize(frame, editor.viewport.zoom)}
            selected={selectedFrames.has(frame.id)}
            hovered={hoveredFrame === frame.id}
            agentActive={agentFrames.has(frame.id)}
            agentThreadId={agentActivity?.[frame.id]?.threadId ?? null}
            cover={work.cover?.pageId === page.id && work.cover.frameId === frame.id}
            labelHidden={blockedLabels.has(frame.id)}
            canRename={!readOnly}
            editingLayerId={editingText?.frameId === frame.id ? editingText.layerId : null}
            renaming={renaming === frame.id}
            culler={culler}
            pinned={pinnedFrames.has(frame.id)}
            activeBreakpoint={
              editor.breakpoint?.frameId === frame.id ? editor.breakpoint.width : null
            }
            onRename={renameFrame}
            onRenameDone={focusViewport}
            onRegister={editor.registerFrame}
          />
        ))}
      </div>
      {/* A blank page says how to start; it takes no pointer, so drawing works through it. */}
      {page.frames.length === 0 && !readOnly && !uiHidden ? (
        <Empty data-canvas-empty-hint="" className="pointer-events-none absolute inset-0">
          <EmptyHeader>
            <EmptyDescription>
              {gt("Press {key} to draw a frame, or ask the agent in the chat.", {
                key: canvasShortcutLabelFor({ id: "tool", tool: "frame" }),
              })}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : null}
      <div ref={reveals} className="pointer-events-none absolute inset-0" aria-hidden />
      <CanvasAgentReveals editor={editor} container={reveals} viewport={root} />
      <CanvasOverlay
        root={root}
        handle={overlay}
        frames={frames}
        hover={hover}
        altHeld={altHeld}
        agentFrames={agentFrameSet}
      />
      <CanvasPrototypeArrows root={root} underlay={arrowUnderlay} frames={frames} />
      <CanvasPresentHost />
      <div
        ref={live}
        data-canvas-gesture-layer=""
        className="pointer-events-none absolute inset-0"
        aria-hidden
      />
      <CanvasPenLayer root={root} frames={frames} panning={panning} />
      {uiHidden ? null : toolbar ? (
        <CanvasFloatingToolbar
          viewportElement={viewportElement}
          trailing={zoomOutside ? undefined : <CanvasZoomMenu viewportElement={viewportElement} />}
        />
      ) : zoomOutside ? null : (
        <div className="absolute end-2 bottom-2" data-canvas-ui="" data-canvas-zoom-corner="">
          <CanvasZoomMenu viewportElement={viewportElement} />
        </div>
      )}
      {/* The app's file-drop tint (the chat's composer drop), while an image is dragged in. */}
      <div
        aria-hidden
        data-canvas-file-drop-highlight=""
        className={cn(
          CANVAS_FILE_DROP_HIGHLIGHT_CLASS_NAME,
          "opacity-0 [[data-canvas-file-drop]_&]:opacity-100",
        )}
      />
      <CanvasCommentLayer
        frameRect={(frameId) => {
          const frame = frameById.get(frameId);
          return frame
            ? { x: frame.x, y: frame.y, width: frame.width, height: frame.height }
            : null;
        }}
        layerRect={worldRect}
        pending={pendingComment}
        onPendingDone={() => {
          setPendingComment(null);
          setTool("move");
        }}
      />
    </div>
  );
}
