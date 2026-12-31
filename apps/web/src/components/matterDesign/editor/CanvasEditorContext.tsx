import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasPage, CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  DesignFrame,
  DesignLayerEdit,
  DesignViewport,
} from "@t3tools/contracts/matterDesign/designCanvas";
import {
  createContext,
  useContext,
  useDeferredValue,
  useEffect,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useGT } from "gt-react";
import { matterErrorText } from "../../../addons/matterErrorText";
import {
  sanitizeDesignStyle,
  type DesignLayerElement,
} from "~/components/matterDesign/lib/designCanvas";
import { randomUUID } from "~/lib/utils";
import { toastManager } from "../../ui/toast";
import { useCanvasAssetUrls, useCanvasFonts } from "../canvasAssets";
import {
  selectionKey,
  useCanvasEditorStore,
  type CanvasBreakpointView,
  type CanvasSelectionItem,
} from "../canvasStores";
import { getCanvasWork, runCanvasWrite, useCanvasCache } from "../canvasWorkCache";
import {
  boundCamera,
  canvasCameraKey,
  createLiveCamera,
  openCanvasCamera,
  saveCanvasCamera,
  type CanvasCamera,
  type CanvasLiveCamera,
} from "./canvasCamera";
import { makeCanvasCommands, type CanvasCommands } from "./canvasCommands";
import { addCanvasFonts } from "./figmaPaste";
import {
  canvasHistoryFor,
  canvasHistoryTargets,
  CanvasHistoryRecorder,
  deletedLayerRows,
  holdCanvasHistory,
  invertEdit,
  invertExportSettings,
  invertLayout,
  invertRestore,
  replayableEdit,
  replayCanvasHistory,
  type CanvasChange,
  type CanvasHistoryStep,
} from "./canvasHistory";
import { canvasViewKey } from "./canvasBreakpointViews";
import { indexLayers, type LayerIndex } from "./canvasSelection";
import { runCanvasJob, showHiddenCanvasComments } from "./canvasToasts";

export type FrameDom = {
  host: HTMLElement;
  shadow: ShadowRoot;
  root: HTMLElement;
  /** A layer's element, from the frame renderer's map rather than a DOM query. */
  layer: (layerId: string) => DesignLayerElement | null;
  /** Rewrites a layer (the frame root for null) from the model, dropping a live preview. */
  restore: (layerId: string | null) => void;
  /** Puts the frame's layers in the DOM now; off camera they come in only once it nears. */
  build: () => void;
  /** Whether its layers are in the DOM yet. */
  built: boolean;
};
export type StylePatch = Readonly<Record<string, string | null>>;

export type CanvasEditorApi = {
  work: CanvasWork;
  page: CanvasPage;
  readOnly: boolean;
  /** The chat this canvas is shown beside, if any (comments are sent there). */
  threadId: ThreadId | null;
  selection: readonly CanvasSelectionItem[];
  /**
   * Selects, as an undo step. `record: false` leaves history alone (a gesture's
   * intermediate state); `from` records the change from that selection instead of the current.
   */
  select: (
    items: readonly CanvasSelectionItem[],
    options?: { record?: boolean; from?: readonly CanvasSelectionItem[] },
  ) => void;
  frame: (frameId: string) => DesignFrame | undefined;
  layers: (frameId: string) => LayerIndex | undefined;
  /**
   * The breakpoint view the user works in (one of a frame's breakpoints), or null. Elements of
   * that frame resolve in the view, and style edits on it go to that width's overrides.
   */
  breakpoint: CanvasBreakpointView | null;
  /** Makes a frame's breakpoint view active (null: the frame itself). */
  setBreakpoint: (frameId: string, width: number | null) => void;
  /**
   * The width an item's element and edits are at: its own `breakpoint` when it names one, else
   * the active view's when it is on that frame, else null (the frame itself).
   */
  breakpointOf: (item: CanvasSelectionItem) => number | null;
  /** Live element of a selection item: the frame root for frames, an `SVGElement` for an SVG. */
  elementFor: {
    (item: Extract<CanvasSelectionItem, { kind: "frame" }>): HTMLElement | null;
    (item: CanvasSelectionItem): DesignLayerElement | null;
  };
  /**
   * A frame's DOM was (re)built or patched (null: it is gone), under `canvasViewKey`. A `quiet`
   * build (the canvas's culler) bumps `domVersion` only if something looked for one of its
   * layers before.
   */
  registerFrame: (key: string, dom: FrameDom | null, options?: { quiet?: boolean }) => void;
  /**
   * Puts a frame's layers in the DOM now, so they can be measured: frames away from the camera
   * hold only their root until they near it (canvasFrameCulling).
   */
  buildFrame: (frameId: string) => void;
  /** Increments whenever rendered frames change; re-measure DOM when it does. */
  domVersion: number;
  bumpDom: () => void;
  fonts: ReadonlyMap<string, string>;
  /**
   * Applies a style patch to the live DOM only (scrubbing, color dragging). `quiet` previews
   * (canvas gestures) do not bump `domVersion`, so nothing re-renders while the pointer moves.
   */
  previewStyles: (
    items: readonly CanvasSelectionItem[],
    patch: StylePatch,
    options?: { quiet?: boolean },
  ) => void;
  /** Drops live previews on these items: they show their saved styles again. */
  discardPreview: (items: readonly CanvasSelectionItem[]) => void;
  /** Saves a style patch as one undo step. Frames receive frame styles. False if refused. */
  commitStyles: (items: readonly CanvasSelectionItem[], patch: StylePatch) => Promise<boolean>;
  run: (change: CanvasChange, options?: { record?: boolean }) => Promise<CanvasChangeResult | null>;
  /** Groups every `run` inside `task` into one undo step. */
  batch: <A>(task: () => Promise<A>) => Promise<A>;
  /** Drops cancelled writes from the open batch. Omit the predicate to discard the whole batch. */
  discardBatch: (matches?: (step: CanvasHistoryStep) => boolean) => void;
  undo: () => Promise<void>;
  redo: () => Promise<void>;
  /** The shared editor commands (keyboard, menus, layers panel, tools). */
  commands: CanvasCommands;
  /** This client's saved camera on the page; it is never written to the shared work. */
  viewport: DesignViewport;
  /**
   * Moves the camera and remembers it for this page. `automatic` placements (an empty page
   * centred on first visit) are not remembered, so the first frames still fit the camera; a
   * `fitted` first fit is remembered as one, so a canvas of another size fits again.
   */
  setViewport: (
    viewport: DesignViewport,
    options?: { automatic?: boolean; fitted?: boolean },
  ) => void;
  /** The camera as shown, previews included; pans and wheel zooms move it without a render. */
  camera: CanvasLiveCamera;
  /** False until the camera was moved or placed on this page in this client. */
  cameraPlaced: boolean;
  editingText: Extract<CanvasSelectionItem, { kind: "layer" }> | null;
  setEditingText: (item: Extract<CanvasSelectionItem, { kind: "layer" }> | null) => void;
  /**
   * Opens a thread by ID (on its page, switching to it; comments hidden with ⇧C show again), or
   * closes the open one.
   */
  openComment: (target: { threadId: string; pageId?: string } | null) => void;
  activeCommentId: string | null;
  /** After "Ask the agent" sent a comment to a chat; the host can show that chat. */
  onAgentAsked: ((chat: ThreadId) => void) | null;
  /** Shows another page of this work (PageUp / PageDown); null where the host cannot. */
  selectPage: ((pageId: string) => void) | null;
  /** Opens the canvas library (⌘⇧D); null where the host cannot. */
  openLibrary: (() => void) | null;
  /**
   * Gives the keyboard back to the canvas (a rename ended with Enter or Escape), so single-key
   * shortcuts work again.
   */
  focusCanvas: () => void;
  /** The canvas element `focusCanvas` focuses; CanvasViewport sets it. */
  attachViewport: (element: HTMLElement | null) => void;
};

export type CanvasChangeResult = { work: CanvasWork; createdNodeIds: readonly string[] };

const CanvasEditorContext = createContext<CanvasEditorApi | null>(null);

export function useCanvasEditor(): CanvasEditorApi {
  const value = useContext(CanvasEditorContext);
  if (!value) throw new Error("useCanvasEditor must be used inside CanvasEditorProvider.");
  return value;
}

/**
 * The editor for a side panel (layers, inspector): a change shows on the canvas first and the
 * panel follows in a deferred render, which React splits into short tasks and drops when a newer
 * change comes in. Until its first such render the panel shows `fallback`, so mounting it never
 * lengthens the canvas's own task.
 */
export function DeferredCanvasEditor({
  fallback = null,
  children,
}: {
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const editor = useCanvasEditor();
  const deferred = useDeferredValue<CanvasEditorApi | null>(editor, null);
  if (!deferred) return fallback;
  return <CanvasEditorContext.Provider value={deferred}>{children}</CanvasEditorContext.Provider>;
}

const mutationId = () => `m_${randomUUID().replaceAll("-", "")}`;

/** Everything `task` changes through `run` becomes one undo step. */
async function inUndoGroup<A>(recorder: CanvasHistoryRecorder, task: () => Promise<A>): Promise<A> {
  recorder.open();
  try {
    return await task();
  } finally {
    recorder.close();
  }
}

export function CanvasEditorProvider({
  work,
  pageId,
  readOnly,
  threadId = null,
  onAgentAsked = null,
  onSelectPage = null,
  onOpenLibrary = null,
  children,
}: {
  work: CanvasWork;
  pageId: string;
  readOnly: boolean;
  threadId?: ThreadId | null;
  onAgentAsked?: ((chat: ThreadId) => void) | null;
  onSelectPage?: ((pageId: string) => void) | null;
  onOpenLibrary?: (() => void) | null;
  children: ReactNode;
}) {
  const gt = useGT();
  const cache = useCanvasCache();
  const page = work.pages.find((item) => item.id === pageId) ?? work.pages[0]!;
  const workRef = useRef(work);
  const frames = useRef(new Map<string, FrameDom>());
  /** Unbuilt frames something looked for a layer in. */
  const missed = useRef(new Set<string>());
  const [domVersion, setDomVersion] = useState(0);
  const bumpDom = () => setDomVersion((value) => value + 1);
  // Cameras by page for this provider; a page not moved yet opens where openCanvasCamera says.
  const cameraKey = canvasCameraKey(work.id, page.id);
  const [cameras, setCameras] = useState<Readonly<Record<string, CanvasCamera>>>({});
  const camera =
    cameras[cameraKey] ?? openCanvasCamera(work.id, { id: page.id, viewport: page.viewport });
  /** Saves a camera under the page it belongs to, so a page switch never mixes them up. */
  const saveCamera = (key: string, viewport: DesignViewport, placed: boolean, fit = false) => {
    setCameras((current) => ({ ...current, [key]: { key, viewport, placed } }));
    if (placed) saveCanvasCamera(key, viewport, { fit });
  };
  const setViewport: CanvasEditorApi["setViewport"] = (next, options) =>
    saveCamera(cameraKey, boundCamera(next), !options?.automatic, options?.fitted);
  const [liveCamera] = useState(() =>
    createLiveCamera(cameraKey, camera.viewport, (key, viewport) =>
      saveCamera(key, viewport, true),
    ),
  );
  const { x: savedX, y: savedY, zoom: savedZoom } = camera.viewport;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the live camera lives outside React (pans and wheel zooms move it without a render); a saved camera catches it up
  useLayoutEffect(
    () => liveCamera.sync(cameraKey, { x: savedX, y: savedY, zoom: savedZoom }),
    [cameraKey, liveCamera, savedX, savedY, savedZoom],
  );
  // A camera previewed when the editor closes is still this page's.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- saves the live camera's unsaved preview when the editor unmounts
  useLayoutEffect(() => () => liveCamera.commit(), [liveCamera]);

  /** The editor as last rendered, for callbacks that run after an await (commands, undo). */
  const latestEditor = useRef<CanvasEditorApi | null>(null);
  const [getEditor] = useState(() => () => latestEditor.current!);
  const [editingText, setEditingText] = useState<CanvasEditorApi["editingText"]>(null);
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const history = canvasHistoryFor(work.id);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the module-level undo history for this work alive while mounted
  useEffect(() => holdCanvasHistory(work.id), [work.id]);
  // This editor's undo groups; another editor on the same work has its own.
  // oxlint-disable-next-line t3code/no-manual-memo -- the recorder holds the open undo group across renders; the compiler rebuilds values it sees mutated later on every render
  const recorder = useMemo(() => new CanvasHistoryRecorder(history), [history]);
  const storedSelection = useCanvasEditorStore((state) => state.selection[work.id]);
  const setStoredSelection = useCanvasEditorStore((state) => state.setSelection);

  // oxlint-disable-next-line t3code/no-manual-memo -- indexing walks every layer; the compiler folds it into the selection's scope and would re-index on every selection change
  const indexes = useMemo(
    () => new Map(page.frames.map((frame) => [frame.id, indexLayers(frame.layers)])),
    [page.frames],
  );
  const frameById = new Map(page.frames.map((frame) => [frame.id, frame]));
  // Agents may delete what the user selected; drop what no longer exists.
  const selection =
    storedSelection?.pageId === page.id
      ? storedSelection.items.filter((item) =>
          item.kind === "frame"
            ? frameById.has(item.frameId)
            : indexes.get(item.frameId)?.nodes.has(item.layerId) === true,
        )
      : [];
  const select: CanvasEditorApi["select"] = (items, options) => {
    const stored = useCanvasEditorStore.getState().selection[work.id];
    const before = options?.from ?? (stored?.pageId === page.id ? stored.items : []);
    setStoredSelection(work.id, page.id, items);
    if (options?.record === false || readOnly) return;
    if (
      before.length === items.length &&
      before.every((item, at) => selectionKey(item) === selectionKey(items[at]!))
    )
      return;
    recorder.record(page.id, {
      undo: [{ kind: "selection", items: before }],
      redo: [{ kind: "selection", items }],
    });
  };
  // A thread opened from another page's row opens once that page shows.
  const [pendingComment, setPendingComment] = useState<string | null>(null);
  // Switching pages leaves text editing and open comments behind; each page has its camera.
  const [shownPageId, setShownPageId] = useState(page.id);
  if (shownPageId !== page.id) {
    setShownPageId(page.id);
    setEditingText(null);
    setActiveCommentId(pendingComment);
    setPendingComment(null);
  }
  const openComment: CanvasEditorApi["openComment"] = (target) => {
    if (target) showHiddenCanvasComments();
    if (target?.pageId && target.pageId !== page.id && onSelectPage) {
      setPendingComment(target.threadId);
      onSelectPage(target.pageId);
      return;
    }
    setActiveCommentId(target?.threadId ?? null);
  };
  const viewportElement = useRef<HTMLElement | null>(null);
  const attachViewport = (element: HTMLElement | null) => {
    viewportElement.current = element;
  };
  const focusCanvas = () => viewportElement.current?.focus({ preventScroll: true });

  const fonts = useCanvasFonts(work.id, work.assets);
  // Previews resolve work images too, so a fill stack holding an image previews whole.
  const assetUrl = useCanvasAssetUrls(work.id, work.assets);
  const showBeside = useCanvasEditorStore((state) => state.showBeside);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this canvas as shown beside its chat in the editor store while mounted
  useEffect(
    () => (threadId ? showBeside(threadId, work.id) : undefined),
    [showBeside, threadId, work.id],
  );

  const storedBreakpoint = useCanvasEditorStore((state) => state.breakpoints[work.id]);
  const hasBreakpoint = (view: CanvasBreakpointView | undefined): view is CanvasBreakpointView =>
    view !== undefined &&
    frameById.get(view.frameId)?.breakpoints?.some((item) => item.width === view.width) === true;
  const breakpoint = hasBreakpoint(storedBreakpoint) ? storedBreakpoint : null;
  const setBreakpoint: CanvasEditorApi["setBreakpoint"] = (frameId, width) =>
    useCanvasEditorStore
      .getState()
      .setBreakpoint(work.id, width === null ? null : { frameId, width });
  // Read at call time: a press activates a view and hit-tests in it before the next render.
  const breakpointOf: CanvasEditorApi["breakpointOf"] = (item) => {
    if (item.breakpoint !== undefined) return item.breakpoint;
    const active = useCanvasEditorStore.getState().breakpoints[work.id];
    return active?.frameId === item.frameId && hasBreakpoint(active) ? active.width : null;
  };
  /** The registered DOM an item is in, under its key (a view falls back to the frame's own). */
  const domOf = (item: CanvasSelectionItem) => {
    const width = breakpointOf(item);
    const key = canvasViewKey(item.frameId, width);
    const view = width === null ? undefined : frames.current.get(key);
    return view
      ? { dom: view, key, width }
      : { dom: frames.current.get(item.frameId), key: item.frameId, width: null };
  };

  const elementFor = ((item: CanvasSelectionItem) => {
    const { dom, key } = domOf(item);
    if (!dom) return null;
    if (item.kind === "frame") return dom.root;
    if (!dom.built) missed.current.add(key);
    return dom.layer(item.layerId);
  }) as CanvasEditorApi["elementFor"];

  const registerFrame: CanvasEditorApi["registerFrame"] = (key, dom, options) => {
    if (dom) frames.current.set(key, dom);
    else frames.current.delete(key);
    if (!options?.quiet || missed.current.delete(key)) bumpDom();
  };

  const fail = (cause: unknown) =>
    toastManager.add({
      type: "error",
      title: gt`Could not save the change. Retry before leaving.`,
      description: matterErrorText(cause),
    });

  /**
   * The newest saved work. A queued send runs right after the previous one resolved, before
   * React re-renders, so it reads the cache the previous write updated, not the render's copy.
   */
  const latestWork = (): CanvasWork => {
    const rendered = workRef.current;
    const cached = getCanvasWork(cache, rendered.id);
    return cached && Date.parse(cached.updatedAt) >= Date.parse(rendered.updatedAt)
      ? cached
      : rendered;
  };
  /** One write: its saved work goes to the cache, and its own echo is not refetched. */
  const write = <A,>(task: () => Promise<A>, savedWork?: (result: A) => CanvasWork) =>
    runCanvasWrite(cache, workRef.current.id, task, savedWork);

  /** Sends one change, in order, and records how to revert it unless this is an undo/redo. */
  const send = async (
    change: CanvasChange,
    targetPageId: string,
    record: boolean,
  ): Promise<CanvasChangeResult> => {
    const api = cache.api;
    const latest = latestWork();
    const before = latest.pages.find((item) => item.id === targetPageId);
    if (!before) throw new Error(gt`Could not save the change. Retry before leaving.`);
    const base = { workId: latest.id, pageId: targetPageId };
    if (change.kind === "selection") {
      setStoredSelection(latest.id, targetPageId, change.items);
      return { work: latest, createdNodeIds: [] };
    }
    if (change.kind === "edit") {
      const previous = before.frames.find((frame) => frame.id === change.frameId);
      const result = await write(
        () =>
          api.editLayers({
            ...base,
            edit: {
              frameId: change.frameId,
              mutationId: mutationId(),
              operations: [...change.operations],
            },
          }),
        (saved) => saved.work,
      );
      const after = result.work.pages
        .find((item) => item.id === targetPageId)
        ?.frames.find((frame) => frame.id === change.frameId);
      if (record && previous && after)
        recorder.record(targetPageId, {
          undo: [
            {
              kind: "edit",
              frameId: change.frameId,
              operations: invertEdit(previous, change.operations, result.createdNodeIds, after),
            },
            ...deletedLayerRows(before, previous, change.operations),
          ],
          redo: [
            {
              kind: "edit",
              frameId: change.frameId,
              operations: replayableEdit(change.operations, result.createdNodeIds, after),
            },
          ],
        });
      return result;
    }
    if (change.kind === "layout") {
      const next = await write(() =>
        api.layout({
          ...base,
          frames: [...change.frames],
          ...(change.order ? { order: [...change.order] } : {}),
        }),
      );
      if (record)
        recorder.record(targetPageId, {
          undo: invertLayout(before, change.frames, change.order),
          redo: [change],
        });
      return { work: next, createdNodeIds: [] };
    }
    if (change.kind === "exports") {
      const next = await write(() =>
        api.layout({
          ...base,
          exportSettings: change.settings.map((patch) => ({
            key: patch.key,
            entries: patch.entries ? [...patch.entries] : null,
          })),
        }),
      );
      if (record)
        recorder.record(targetPageId, {
          undo: [invertExportSettings(before, change.settings)],
          redo: [change],
        });
      return { work: next, createdNodeIds: [] };
    }
    const next = await write(() =>
      api.restoreFrames({
        ...base,
        frames: [...change.frames],
        removeFrameIds: [...change.removeFrameIds],
        ...(change.comments?.length ? { comments: [...change.comments] } : {}),
      }),
    );
    if (record)
      recorder.record(targetPageId, { undo: invertRestore(before, change), redo: [change] });
    return { work: next, createdNodeIds: [] };
  };

  const enqueue = <A,>(task: () => Promise<A>): Promise<A> => {
    const next = queue.current.catch(() => {}).then(task);
    queue.current = next;
    return next;
  };

  const run: CanvasEditorApi["run"] = (change, options) => {
    if (readOnly) return Promise.resolve(null);
    return enqueue(() => send(change, page.id, options?.record ?? true)).catch((cause) => {
      fail(cause);
      return null;
    });
  };

  const replay = (direction: "undo" | "redo") => {
    // A read-only canvas (archived, or a viewer) never writes, undo included.
    if (readOnly) return Promise.resolve();
    return enqueue(async () => {
      const result = await replayCanvasHistory(history, direction, (change, entryPage) =>
        send(change, entryPage, false),
      );
      if (result.status === "failed") fail(result.cause);
      if (result.status !== "done") return;
      // The step shows where it happened: on its page (switched to when it is another one),
      // with what it changed brought into view when it is off screen.
      const { pageId: target } = result.entry;
      const current = latestEditor.current;
      if (target !== current?.page.id && current?.selectPage) current.selectPage(target);
      useCanvasEditorStore.getState().requestReveal({
        workId: workRef.current.id,
        pageId: target,
        items: canvasHistoryTargets(result.entry, direction),
      });
    });
  };

  const batch = <A,>(task: () => Promise<A>): Promise<A> => inUndoGroup(recorder, task);

  const previewStyles: CanvasEditorApi["previewStyles"] = (items, patch, options) => {
    const context = { fonts, assetUrl };
    for (const item of items) {
      const element = elementFor(item);
      if (!element) continue;
      // In a breakpoint view, the view's override rules are `!important`: a preview must be too.
      const view = domOf(item).width !== null;
      for (const [property, value] of Object.entries(patch)) {
        if (value === null) {
          element.style.removeProperty(property);
          continue;
        }
        for (const [name, safe, priority] of sanitizeDesignStyle(`${property}:${value}`, context))
          element.style.setProperty(name, safe, view ? "important" : priority);
      }
    }
    if (!options?.quiet) bumpDom();
  };

  const discardPreview = (items: readonly CanvasSelectionItem[]) => {
    for (const item of items) domOf(item).dom?.restore(item.kind === "frame" ? null : item.layerId);
  };

  const commitStyles = async (items: readonly CanvasSelectionItem[], patch: StylePatch) => {
    // The layer being typed into keeps its element until the edit ends (the inspector can
    // stay open beside it): the change shows on it now and is saved like any other.
    const typing = editingText
      ? items.filter((item) => selectionKey(item) === selectionKey(editingText))
      : [];
    if (typing.length > 0) previewStyles(typing, patch, { quiet: true });
    const byFrame = new Map<string, DesignLayerEdit[]>();
    for (const item of items) {
      const operations = byFrame.get(item.frameId) ?? [];
      byFrame.set(item.frameId, operations);
      // In a breakpoint view the change is that width's override.
      const width = breakpointOf(item);
      const at = width === null ? {} : { breakpoint: width };
      operations.push(
        item.kind === "frame"
          ? { type: "set_frame_styles", styles: { ...patch }, ...at }
          : { type: "set_styles", nodeId: item.layerId, styles: { ...patch }, ...at },
      );
    }
    return batch(async () => {
      let saved = true;
      for (const [frameId, operations] of byFrame)
        if (!(await run({ kind: "edit", frameId, operations }))) saved = false;
      return saved;
    });
  };

  // Commands are built once and read the editor as it is when they run.
  const commands = makeCanvasCommands(getEditor, {
    frameTitle: (number) => gt`Frame ${{ number }}`,
    importImage: (input) => runCanvasWrite(cache, input.workId, () => cache.api.importImage(input)),
    addFonts: (families) => addCanvasFonts(cache, getEditor().work, families),
    copyAssets: (input) =>
      runCanvasWrite(
        cache,
        input.workId,
        () => cache.api.copyAssets(input),
        (result) => result.work,
      ),
    saveCover: (cover) => {
      const workId = getEditor().work.id;
      return runCanvasWrite(
        cache,
        workId,
        () => cache.api.update({ id: workId, cover }),
        (saved) => saved as CanvasWork,
      );
    },
    imageJob: (job) =>
      runCanvasJob(gt`Adding image…`, job, {
        failure: (cause) => ({
          title: gt`Could not save the change. Retry before leaving.`,
          description: matterErrorText(cause),
        }),
      }),
    changeComponents: (operation) => {
      const workId = getEditor().work.id;
      return runCanvasWrite(cache, workId, () => cache.api.changeComponents({ workId, operation }));
    },
    fail,
  });

  const value: CanvasEditorApi = {
    work,
    page,
    readOnly,
    threadId,
    selection,
    select,
    frame: (frameId) => frameById.get(frameId),
    layers: (frameId) => indexes.get(frameId),
    breakpoint,
    setBreakpoint,
    breakpointOf,
    elementFor,
    registerFrame,
    buildFrame: (frameId) => {
      frames.current.get(frameId)?.build();
      const { dom, width } = domOf({ kind: "frame", frameId });
      if (width !== null) dom?.build();
    },
    domVersion,
    bumpDom,
    fonts,
    previewStyles,
    discardPreview,
    commitStyles,
    run,
    batch,
    discardBatch: (matches) => recorder.discard(matches),
    undo: () => replay("undo"),
    redo: () => replay("redo"),
    commands,
    viewport: camera.viewport,
    setViewport,
    camera: liveCamera,
    cameraPlaced: camera.placed,
    editingText,
    setEditingText,
    openComment,
    activeCommentId,
    onAgentAsked,
    selectPage: onSelectPage,
    openLibrary: onOpenLibrary,
    focusCanvas,
    attachViewport,
  };
  // Insertion effects run before every layout effect and effect of this commit, so commands
  // and writes called from them already see this render's editor and work.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the committed editor to commands and queued writes that run outside render
  useInsertionEffect(() => {
    latestEditor.current = value;
    workRef.current = work;
  });
  return <CanvasEditorContext.Provider value={value}>{children}</CanvasEditorContext.Provider>;
}
