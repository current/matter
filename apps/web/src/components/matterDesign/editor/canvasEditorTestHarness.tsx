// Shared stand-ins for the canvas editor's browser tests: a small in-memory server that answers the
// editor's RPCs the way the real store does, a mounted editor, and real pointer and key events.
// Test-only; nothing in the app imports it.

import {
  CANVAS_DEFAULT_TOKEN_MODES,
  type CanvasCommentThread,
  type CanvasEditLayersInput,
  type CanvasExportEntry,
  type CanvasFrameLayoutPatch,
  type CanvasPage,
  type CanvasPageChangeInput,
  type CanvasPageLayoutInput,
  type CanvasRestoreFramesInput,
  type CanvasSetTokensInput,
  type CanvasToken,
  type CanvasTokenLibrary,
  type CanvasWork,
  type CanvasWorkSummary,
} from "@t3tools/contracts/matterDesign/canvasLibrary";
import type {
  DesignFrame,
  DesignLayer,
  DesignLayerAppliedEdit,
  DesignLayerTree,
} from "@t3tools/contracts/matterDesign/designCanvas";
import { applyDesignLayerEdits } from "@t3tools/shared/matterDesign/designCanvasLayers";
import {
  designBreakpointStyleAttribute,
  designBreakpointWidthOfAttribute,
  sortDesignBreakpoints,
} from "@t3tools/shared/matterDesign/designCanvasBreakpoints";
import { designTokenModes } from "@t3tools/shared/matterDesign/designCanvasTokens";
import { Profiler, useImperativeHandle, useState, type ReactNode } from "react";
import { afterEach, vi } from "vite-plus/test";
import { ensureLocalApi } from "~/localApi";
import { render, type Screen } from "../../../../test/render";
import { TooltipProvider } from "../../ui/tooltip";
import { useCanvasEditorStore, type CanvasSelectionItem } from "../canvasStores";
import {
  CanvasCacheProvider,
  createCanvasCache,
  getCanvasWork,
  storeCanvasWork,
  useCanvasWork,
  type CanvasCache,
} from "../canvasWorkCache";
import type { MatterDesignApi } from "../lib/matterDesignApi";
import { CanvasEditorProvider, useCanvasEditor, type CanvasEditorApi } from "./CanvasEditorContext";
import { useCanvasPathEditStore } from "./canvasPathEdit";
import { CanvasInspector } from "../inspector/CanvasInspector";
import { CanvasLayersPanel } from "./CanvasLayersPanel";
import { CanvasViewport } from "./CanvasViewport";

type Mock = ReturnType<typeof vi.fn>;
/** What a test hands to `vi.mock("~/localApi")`: the local API plus the design RPCs under `canvas`. */
export type CanvasNativeMock = {
  canvas: Record<string, Mock>;
  contextMenu: { show: Mock };
  dialogs: { confirm: Mock };
};

/** The design RPCs of the mocked local API, read at call time so a test can swap a mock. */
const canvasTestApi = new Proxy({} as MatterDesignApi, {
  get: (_target, key) => (ensureLocalApi() as unknown as CanvasNativeMock).canvas[key as string],
});

/** A cache over the mocked RPCs, seeded with `work`, as the design scope provides one. */
export function canvasTestCache(work?: CanvasWork): CanvasCache {
  const cache = createCanvasCache(canvasTestApi);
  if (work) storeCanvasWork(cache, work);
  return cache;
}

const openScreens = new Set<Screen>();
// Screens mounted through the harness unmount after each test, pass or fail.
afterEach(async () => {
  for (const screen of openScreens) await screen[Symbol.asyncDispose]();
  openScreens.clear();
});

/** Matter's `render`, unmounted after the test like every harness mount. */
export async function renderCanvas(...args: Parameters<typeof render>): Promise<Screen> {
  const screen = await render(...args);
  openScreens.add(screen);
  return screen;
}

export const at = (second: number) => new Date(Date.UTC(2026, 10, 10, 0, 0, second)).toISOString();

export const element = (
  id: string,
  style: string,
  children: string[] = [],
  tag = "div",
  attributes: Record<string, string> = {},
): DesignLayer => ({
  id,
  type: "element",
  tag,
  attributes: { style, ...attributes },
  children,
});
export const text = (id: string, value: string): DesignLayer => ({ id, type: "text", text: value });

export const frameOf = (
  id: string,
  nodes: DesignLayer[],
  roots: string[],
  overrides: Partial<DesignFrame> = {},
): DesignFrame => ({
  id,
  title: id,
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  revision: 1,
  style: "background:#ffffff",
  layers: { roots, nodes },
  ...overrides,
});

/** A layout patch's grid on `frame`: undefined keeps it, null removes it. */
const layoutGridPatched = (
  frame: DesignFrame,
  grid: DesignFrame["layoutGrid"] | null | undefined,
): DesignFrame => {
  if (grid === undefined) return frame;
  const { layoutGrid: _previous, ...rest } = frame;
  return grid ? { ...rest, layoutGrid: grid } : rest;
};

/**
 * A layout patch's breakpoints on `frame`, as the store applies them: a moved breakpoint
 * (`previousWidth`) takes its overrides along, a dropped one loses them.
 */
const breakpointsPatched = (
  frame: DesignFrame,
  patch: CanvasFrameLayoutPatch["breakpoints"],
): DesignFrame => {
  if (patch === undefined) return frame;
  const { breakpoints: previous = [], ...rest } = frame;
  const next = (patch ?? []).map((entry) => {
    const from = previous.find((item) => item.width === (entry.previousWidth ?? entry.width));
    return { ...from, name: entry.name, width: entry.width };
  });
  const moves = new Map(
    (patch ?? []).map((entry) => [entry.previousWidth ?? entry.width, entry.width]),
  );
  const nodes = frame.layers.nodes.map((node) => {
    if (node.type !== "element") return node;
    const attributes: Record<string, string> = {};
    for (const [name, value] of Object.entries(node.attributes)) {
      const width = designBreakpointWidthOfAttribute(name);
      if (width === null) attributes[name] = value;
      else if (moves.has(width))
        attributes[designBreakpointStyleAttribute(moves.get(width)!)] = value;
    }
    return { ...node, attributes };
  });
  return {
    ...rest,
    ...(next.length ? { breakpoints: sortDesignBreakpoints(next) } : {}),
    layers: { ...frame.layers, nodes },
    revision: frame.revision + 1,
  };
};

export const workOf = (frames: DesignFrame[], page: Partial<CanvasPage> = {}): CanvasWork => ({
  version: 3,
  kind: "work",
  id: "work1",
  // oxlint-disable-next-line t3code/no-untranslated-copy -- test fixture title; the harness never ships
  title: "Work",
  folderId: null,
  projectId: null,
  createdAt: at(0),
  updatedAt: at(1),
  archivedAt: null,
  assets: [],
  chats: [],
  pages: [
    {
      id: "page1",
      // oxlint-disable-next-line t3code/no-untranslated-copy -- test fixture title; the harness never ships
      title: "Page 1",
      // The frame's origin sits at the viewport's top-left corner, at 100%.
      viewport: { x: 0, y: 0, zoom: 1 },
      frames,
      comments: [],
      ...page,
    },
  ],
});

const mergeStyle = (style: string, patch: Readonly<Record<string, string | null>>) => {
  const declarations = new Map(
    style
      .split(";")
      .map((item) => item.trim())
      .filter(Boolean)
      .map((item) => {
        const colon = item.indexOf(":");
        return [item.slice(0, colon).trim(), item.slice(colon + 1).trim()] as const;
      }),
  );
  for (const [key, value] of Object.entries(patch))
    if (value === null) declarations.delete(key);
    else declarations.set(key, value);
  return [...declarations].map(([key, value]) => `${key}:${value}`).join(";");
};

/** HTML to layers with fresh IDs, as the server's importer would make them. */
function importHtml(html: string, nextId: () => string): DesignLayerTree {
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const nodes: DesignLayer[] = [];
  const visit = (node: Node): string | null => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.textContent) return null;
      const id = nextId();
      nodes.push({ id, type: "text", text: node.textContent });
      return id;
    }
    if (!(node instanceof Element)) return null;
    const id = nextId();
    const children: string[] = [];
    nodes.push({
      id,
      type: "element",
      tag: node.localName,
      attributes: Object.fromEntries([...node.attributes].map((item) => [item.name, item.value])),
      children,
    });
    for (const child of node.childNodes) {
      const childId = visit(child);
      if (childId) children.push(childId);
    }
    return id;
  };
  const roots = [...parsed.body.childNodes].flatMap((node) => {
    const id = visit(node);
    return id ? [id] : [];
  });
  return { roots, nodes };
}

/** A stand-in for the store's token library hash: changes whenever the tokens or modes do. */
function tokenLibraryHashOf(work: Pick<CanvasWork, "tokens" | "tokenModes">): string {
  let hash = 0;
  for (const char of JSON.stringify([work.tokens ?? [], designTokenModes(work)]))
    hash = (Math.imul(hash, 31) + char.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(16);
}

const summaryOf = (work: CanvasWork): CanvasWorkSummary => ({
  kind: "work",
  id: work.id,
  title: work.title,
  folderId: work.folderId,
  projectId: work.projectId,
  createdAt: work.createdAt,
  updatedAt: work.updatedAt,
  archivedAt: work.archivedAt,
  pageCount: work.pages.length,
  frameCount: work.pages.reduce((total, page) => total + page.frames.length, 0),
  preview: null,
  ...(work.tokens?.length
    ? { tokenLibrary: { count: work.tokens.length, hash: tokenLibraryHashOf(work) } }
    : {}),
});

const withTokenModes = (token: CanvasToken, values: Record<string, string>): CanvasToken => {
  const { modes: _modes, ...rest } = token;
  return Object.keys(values).length > 0 ? { ...rest, modes: values } : rest;
};

/**
 * The canvas store's behaviour for the editor's RPCs, in memory: layer edits (set_styles merged
 * into the style attribute, insert_html imported with new IDs), layout patches, frame restores
 * and the comment and export-row cleanup that frame removal does. `others` are the library's
 * other works: `list` lists them and token libraries link from them.
 */
export function serveCanvas(
  native: CanvasNativeMock,
  initial: CanvasWork,
  others: readonly CanvasWork[] = [],
) {
  let saved = initial;
  const otherWorks = new Map(others.map((work) => [work.id, work]));
  let second = 2;
  let id = 0;
  const nextId = () => `n${++id}`;
  const failures: Partial<Record<"editLayers" | "layout" | "restoreFrames", number[]>> = {};
  const calls = { editLayers: 0, layout: 0, restoreFrames: 0 };
  const fail = (method: keyof typeof calls) => {
    calls[method]++;
    if (failures[method]?.includes(calls[method])) throw new Error(`${method} refused`);
  };
  const commit = (pageId: string, change: (page: CanvasPage) => CanvasPage) => {
    saved = {
      ...saved,
      updatedAt: at(second++),
      pages: saved.pages.map((page) => (page.id === pageId ? change(page) : page)),
    };
    return saved;
  };
  native.canvas.editLayers!.mockImplementation(async (input: CanvasEditLayersInput) => {
    fail("editLayers");
    const page = saved.pages.find((item) => item.id === input.pageId)!;
    const frame = page.frames.find((item) => item.id === input.edit.frameId)!;
    let tree = frame.layers;
    let style = frame.style ?? "";
    let breakpoints = frame.breakpoints;
    const createdNodeIds: string[] = [];
    for (const operation of input.edit.operations) {
      let applied: DesignLayerAppliedEdit;
      const at =
        operation.type === "set_styles" || operation.type === "set_frame_styles"
          ? operation.breakpoint
          : undefined;
      if (at !== undefined && !breakpoints?.some((item) => item.width === at))
        throw new Error("No such breakpoint.");
      if (operation.type === "set_styles") {
        const node = tree.nodes.find((item) => item.id === operation.nodeId);
        if (node?.type !== "element") throw new Error("Layer not found.");
        // Like the store: an override merges into its width's attribute, gone once empty.
        const name =
          operation.breakpoint === undefined
            ? "style"
            : designBreakpointStyleAttribute(operation.breakpoint);
        const merged = mergeStyle(node.attributes[name] ?? "", operation.styles);
        applied = {
          type: "set_attributes",
          nodeId: node.id,
          attributes: { [name]: merged || name === "style" ? merged : null },
        };
      } else if (operation.type === "set_frame_styles") {
        const at = operation.breakpoint;
        if (at === undefined) style = mergeStyle(style, operation.styles);
        else
          breakpoints = breakpoints?.map((item) => {
            if (item.width !== at) return item;
            const { style: previous, ...rest } = item;
            const merged = mergeStyle(previous ?? "", operation.styles);
            return merged ? { ...rest, style: merged } : rest;
          });
        continue;
      } else if (operation.type === "insert_html") {
        const layers = importHtml(operation.html, nextId);
        createdNodeIds.push(...layers.nodes.map((node) => node.id));
        applied = {
          type: "insert_layers",
          parentId: operation.parentId,
          ...(operation.beforeId ? { beforeId: operation.beforeId } : {}),
          layers,
        };
      } else if (operation.type === "insert_layers") {
        // Like the store, inserted layers count as created (undo removes them by these IDs).
        createdNodeIds.push(...operation.layers.nodes.map((node) => node.id));
        applied = operation;
      } else if (
        operation.type === "duplicate" ||
        operation.type === "replace_html" ||
        operation.type === "set_keyframes"
      )
        // Agent-only operations; the editor never sends them.
        throw new Error(`${operation.type} is not served by the editor harness.`);
      else applied = operation;
      tree = applyDesignLayerEdits(tree, [applied]);
    }
    const next = commit(input.pageId, (current) => ({
      ...current,
      frames: current.frames.map((item) =>
        item.id === frame.id
          ? {
              ...item,
              layers: tree,
              style,
              ...(breakpoints ? { breakpoints } : {}),
              revision: item.revision + 1,
            }
          : item,
      ),
    }));
    return { work: next, createdNodeIds, dropped: [] };
  });
  native.canvas.layout!.mockImplementation(async (input: CanvasPageLayoutInput) => {
    fail("layout");
    return commit(input.pageId, (page) => {
      const patches = new Map((input.frames ?? []).map((patch) => [patch.id, patch]));
      const removed = new Set(
        [...patches.values()].filter((patch) => patch.remove).map((patch) => patch.id),
      );
      const frames: DesignFrame[] = [];
      const order = input.order ?? [];
      const ordered = [
        ...order.flatMap((id) => page.frames.filter((frame) => frame.id === id)),
        ...page.frames.filter((frame) => !order.includes(frame.id)),
      ];
      for (const frame of ordered) {
        if (removed.has(frame.id)) continue;
        const patch = patches.get(frame.id);
        const { tokenMode: _mode, ...unmoded } = frame;
        frames.push(
          patch
            ? Object.assign(
                {},
                breakpointsPatched(
                  layoutGridPatched(patch.tokenMode === null ? unmoded : frame, patch.layoutGrid),
                  patch.breakpoints,
                ),
                {
                  x: patch.x ?? frame.x,
                  y: patch.y ?? frame.y,
                  width: patch.width ?? frame.width,
                  height: patch.height ?? frame.height,
                  title: patch.title ?? frame.title,
                  ...(patch.hidden !== undefined ? { hidden: patch.hidden } : {}),
                  ...(patch.locked !== undefined ? { locked: patch.locked } : {}),
                  ...(patch.tokenMode ? { tokenMode: patch.tokenMode } : {}),
                  // Like the store: a new mode changes what the frame renders.
                  ...(patch.tokenMode !== undefined &&
                  (patch.tokenMode ?? undefined) !== frame.tokenMode
                    ? { revision: frame.revision + 1 }
                    : {}),
                },
              )
            : frame,
        );
      }
      const exportSettings: Record<string, readonly CanvasExportEntry[]> = {
        ...page.exportSettings,
      };
      for (const patch of input.exportSettings ?? [])
        if (patch.entries?.length) exportSettings[patch.key] = patch.entries;
        else delete exportSettings[patch.key];
      for (const key of Object.keys(exportSettings)) {
        const [, frameId, layerId] = key.split(":");
        const frame = frames.find((item) => item.id === frameId);
        if (!frame || (layerId && !frame.layers.nodes.some((node) => node.id === layerId)))
          delete exportSettings[key];
      }
      return {
        ...page,
        frames,
        exportSettings,
        comments: page.comments.filter((thread) => !removed.has(thread.frameId)),
      };
    });
  });
  native.canvas.restoreFrames!.mockImplementation(async (input: CanvasRestoreFramesInput) => {
    fail("restoreFrames");
    return commit(input.pageId, (page) => {
      const removed = new Set(input.removeFrameIds);
      let frames = page.frames.filter((frame) => !removed.has(frame.id));
      for (const restored of input.frames)
        frames = frames.some((frame) => frame.id === restored.id)
          ? frames.map((frame) => (frame.id === restored.id ? restored : frame))
          : [...frames, restored];
      const kept = new Set(frames.map((frame) => frame.id));
      const comments: CanvasCommentThread[] = page.comments.filter(
        (thread) => !removed.has(thread.frameId),
      );
      const restoredComments = (input as { comments?: readonly CanvasCommentThread[] }).comments;
      for (const thread of restoredComments ?? [])
        if (kept.has(thread.frameId) && !comments.some((item) => item.id === thread.id))
          comments.push(thread);
      return { ...page, frames, comments };
    });
  });
  // Optional: only tests that mock `setTokens` get the token store.
  native.canvas.setTokens?.mockImplementation(async (input: CanvasSetTokensInput) => {
    let tokens: CanvasToken[] = [...(saved.tokens ?? [])];
    let modes = [...designTokenModes(saved)];
    const libraries = new Map((saved.tokenLibraries ?? []).map((item) => [item.workId, item]));
    let theme = saved.tokenTheme;
    let rename: { from: string; to: string } | null = null;
    const link = (workId: string): CanvasTokenLibrary => {
      const source = otherWorks.get(workId);
      if (!source?.tokens?.length) throw new Error(`No work ${workId} with tokens to link.`);
      for (const mode of designTokenModes(source))
        if (!modes.some((item) => item.id === mode.id)) modes.push(mode);
      return {
        workId,
        title: source.title,
        hash: tokenLibraryHashOf(source),
        linkedAt: at(second),
        modes: [...designTokenModes(source)],
        tokens: [...source.tokens],
      };
    };
    for (const operation of input.operations) {
      switch (operation.type) {
        case "add_mode":
          modes.push({ id: operation.mode, name: operation.label ?? operation.mode });
          break;
        case "rename_mode":
          modes = modes.map((mode) =>
            mode.id === operation.mode ? { ...mode, name: operation.label } : mode,
          );
          break;
        case "delete_mode":
          if (modes[0]!.id === operation.mode) throw new Error("The default mode stays.");
          modes = modes.filter((mode) => mode.id !== operation.mode);
          tokens = tokens.map((token) => {
            const { [operation.mode]: _gone, ...rest } = token.modes ?? {};
            return withTokenModes(token, rest);
          });
          if (theme === operation.mode) theme = undefined;
          break;
        case "default_mode": {
          const previous = modes[0]!.id;
          if (previous === operation.mode) break;
          tokens = tokens.map((token) => {
            const value = token.modes?.[operation.mode] ?? token.value;
            const { [operation.mode]: _promoted, ...rest } = token.modes ?? {};
            return withTokenModes(
              { ...token, value },
              value === token.value ? rest : { ...rest, [previous]: token.value },
            );
          });
          modes = [
            ...modes.filter((mode) => mode.id === operation.mode),
            ...modes.filter((mode) => mode.id !== operation.mode),
          ];
          break;
        }
        case "link_library":
        case "update_library":
          libraries.set(operation.workId, link(operation.workId));
          break;
        case "unlink_library":
          libraries.delete(operation.workId);
          break;
        case "delete":
          tokens = tokens.filter((token) => token.name !== operation.name);
          break;
        case "rename":
          rename = { from: operation.name, to: operation.to };
          tokens = tokens.map((token) =>
            token.name === operation.name ? { ...token, name: operation.to } : token,
          );
          break;
        case "set": {
          const existing = tokens.find((token) => token.name === operation.name);
          if (!existing && operation.value === undefined)
            throw new Error("A new token needs a value.");
          const values: Record<string, string> = { ...existing?.modes };
          const changes = {
            ...(operation.dark === undefined ? {} : { dark: operation.dark }),
            ...operation.modes,
          };
          for (const [mode, value] of Object.entries(changes))
            if (value === null) delete values[mode];
            else values[mode] = value;
          const next = withTokenModes(
            {
              name: operation.name,
              kind: operation.kind ?? existing?.kind ?? "other",
              value: operation.value ?? existing!.value,
            },
            values,
          );
          tokens = existing
            ? tokens.map((token) => (token === existing ? next : token))
            : [...tokens, next];
          break;
        }
      }
    }
    if (input.theme !== undefined) theme = input.theme;
    const frameModes = new Map((input.frameModes ?? []).map((item) => [item.frameId, item.mode]));
    const pages = saved.pages.map((page) => ({
      ...page,
      frames: page.frames.map((frame) => {
        let next = frame;
        if (frameModes.has(frame.id)) {
          const { tokenMode: _mode, ...rest } = frame;
          const mode = frameModes.get(frame.id);
          next = mode ? { ...rest, tokenMode: mode } : rest;
        }
        if (!rename) return next;
        const { from, to } = rename;
        return {
          ...next,
          layers: {
            ...next.layers,
            nodes: next.layers.nodes.map((node) =>
              node.type === "element" && node.attributes.style
                ? {
                    ...node,
                    attributes: {
                      ...node.attributes,
                      style: node.attributes.style.replaceAll(`var(${from})`, `var(${to})`),
                    },
                  }
                : node,
            ),
          },
        };
      }),
    }));
    const {
      tokens: _tokens,
      tokenModes: _modes,
      tokenTheme: _theme,
      tokenLibraries: _libraries,
      ...rest
    } = saved;
    const defaultModes = JSON.stringify(modes) === JSON.stringify(CANVAS_DEFAULT_TOKEN_MODES);
    saved = {
      ...rest,
      updatedAt: at(second++),
      pages,
      tokens,
      ...(saved.tokenModes !== undefined || !defaultModes ? { tokenModes: modes } : {}),
      ...(theme !== undefined && theme !== modes[0]!.id ? { tokenTheme: theme } : {}),
      ...(libraries.size > 0 ? { tokenLibraries: [...libraries.values()] } : {}),
    };
    return saved;
  });
  // Optional, like `setTokens`: the page token mode is the only page change tests need.
  native.canvas.changePages?.mockImplementation(async (input: CanvasPageChangeInput) => {
    const { operation } = input;
    if (operation.type !== "set_token_mode")
      throw new Error(`${operation.type} is not served by the editor harness.`);
    return commit(operation.id, ({ tokenMode: _mode, ...page }) =>
      operation.mode === null ? page : { ...page, tokenMode: operation.mode },
    );
  });
  native.canvas.list?.mockImplementation(async () => ({
    works: [saved, ...otherWorks.values()].map(summaryOf),
    folders: [],
    unavailableIds: [],
    total: otherWorks.size + 1,
  }));
  native.canvas.get!.mockImplementation(async () => saved);
  return {
    get work() {
      return saved;
    },
    frame: (frameId: string, pageId = "page1") =>
      saved.pages.find((page) => page.id === pageId)!.frames.find((item) => item.id === frameId)!,
    /** Replaces one of the other works (a token library's source changing elsewhere). */
    setOther(work: CanvasWork) {
      otherWorks.set(work.id, work);
    },
    /** Makes the n-th call (1-based, counted from now on) of a method fail. */
    failCall(method: keyof typeof calls, ...nth: number[]) {
      failures[method] = nth.map((value) => calls[method] + value);
    },
  };
}

/**
 * The editor API of the mounted canvas, for direct calls (undo, run, batch); the viewport's
 * commits; and the React render time (ms) of the viewport, layers panel and inspector so far.
 */
export const mounted: {
  editor: CanvasEditorApi | null;
  commits: number;
  renderMs: Record<string, number>;
} = {
  editor: null,
  commits: 0,
  renderMs: {},
};

const rendered = (id: string, _phase: string, duration: number) => {
  mounted.renderMs[id] = (mounted.renderMs[id] ?? 0) + duration;
};

const captureEditor = (editor: CanvasEditorApi | null) => {
  if (editor) mounted.editor = editor;
};

function Probe() {
  const editor = useCanvasEditor();
  useImperativeHandle(captureEditor, () => editor, [editor]);
  return null;
}

let showOutsideAct: ((node: ReactNode) => void) | null = null;
const captureShow = (show: ((node: ReactNode) => void) | null) => {
  if (show) showOutsideAct = show;
};

/** Shows what `showOutsideAct` is given: a state update from outside act(), as the app renders. */
function OutsideAct() {
  const [node, setNode] = useState<ReactNode>(null);
  useImperativeHandle(captureShow, () => setNode, []);
  return node;
}

function Window({
  readOnly,
  layers,
  inspector,
  toolbar,
  pages,
  size,
  children,
}: {
  readOnly: boolean;
  layers: boolean;
  inspector: boolean;
  toolbar: boolean;
  pages: boolean;
  size: { width: number; height: number } | undefined;
  children?: ReactNode;
}) {
  const { data } = useCanvasWork("work1", { enabled: false });
  const [pageId, setPageId] = useState("page1");
  if (!data) return null;
  return (
    <CanvasEditorProvider
      work={data}
      pageId={pageId}
      readOnly={readOnly}
      onSelectPage={pages ? setPageId : null}
    >
      <Probe />
      <div className="flex">
        {layers && (
          <Profiler id="layers" onRender={rendered}>
            <CanvasLayersPanel className="h-[400px] w-[220px] shrink-0" />
          </Profiler>
        )}
        <div
          data-testid="viewport-box"
          className="relative h-[400px] w-[600px] shrink-0"
          style={size}
        >
          <Profiler
            id="canvas-viewport"
            onRender={(id, phase, duration) => {
              mounted.commits++;
              rendered(id, phase, duration);
            }}
          >
            <CanvasViewport toolbar={toolbar} />
          </Profiler>
        </div>
        {inspector && (
          <Profiler id="inspector" onRender={rendered}>
            <CanvasInspector className="h-[400px] w-[260px] shrink-0" />
          </Profiler>
        )}
      </div>
      {children}
    </CanvasEditorProvider>
  );
}

const host = (frameId: string) =>
  document.querySelector<HTMLElement>(`[data-canvas-frame-id="${frameId}"]`)!;

/**
 * Mounts one editor on `work` (page1) with its viewport at 600×400 and the camera at 0,0 100%;
 * `toolbar` adds the floating toolbar (with the zoom menu in it), `pages` lets the editor switch
 * pages (PageUp / PageDown, a comment or undo on another page).
 */
export async function mountCanvas(
  work: CanvasWork,
  {
    readOnly = false,
    layers = false,
    inspector = false,
    toolbar = false,
    pages = false,
    size,
    children,
    act = true,
  }: {
    readOnly?: boolean;
    layers?: boolean;
    inspector?: boolean;
    toolbar?: boolean;
    pages?: boolean;
    /** The viewport's size in CSS pixels, instead of 600×400. */
    size?: { width: number; height: number };
    /** More editor UI, mounted inside the editor beside the viewport (a side panel). */
    children?: ReactNode;
    /**
     * `false` mounts the editor outside `act()`, as the app does (benchmarks): deferred renders
     * then run in React's own tasks instead of being flushed with the mount.
     */
    act?: boolean;
  } = {},
) {
  const cache = canvasTestCache(work);
  const tree = (
    <CanvasCacheProvider cache={cache}>
      <TooltipProvider>
        <Window
          readOnly={readOnly}
          layers={layers}
          inspector={inspector}
          toolbar={toolbar}
          pages={pages}
          size={size}
        >
          {children}
        </Window>
      </TooltipProvider>
    </CanvasCacheProvider>
  );
  const screen = await render(act ? tree : <OutsideAct />, { router: false });
  openScreens.add(screen);
  if (!act) {
    showOutsideAct!(tree);
    while (!document.querySelector("[data-canvas-viewport]"))
      await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  const root = document.querySelector<HTMLElement>("[data-canvas-viewport]")!;
  const layer = (layerId: string, frameId = "f1") =>
    host(frameId).shadowRoot?.querySelector<HTMLElement>(`[data-matter-layer-id="${layerId}"]`) ??
    null;
  return {
    cache,
    screen,
    root,
    host,
    layer,
    cached: () => getCanvasWork(cache, "work1")!,
  };
}

export const select = (items: CanvasSelectionItem[]) =>
  useCanvasEditorStore.getState().setSelection("work1", "page1", items);
export const selection = () =>
  useCanvasEditorStore
    .getState()
    .selection.work1?.items.map((item) =>
      item.kind === "frame" ? `frame:${item.frameId}` : item.layerId,
    ) ?? [];

/** A real pointer event; `buttons` is 1 while the primary button is down. */
export function pointer(
  target: Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  x: number,
  y: number,
  init: PointerEventInit = {},
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      composed: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: x,
      clientY: y,
      ...init,
    }),
  );
}

/** A screen point at a viewport-local position (the camera sits at 0,0 100%). */
export function viewportPoint(root: HTMLElement, x: number, y: number) {
  const box = root.getBoundingClientRect();
  return { x: box.left + x, y: box.top + y };
}

export const nextFrame = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
  );

export function resetCanvasStores() {
  localStorage.clear();
  useCanvasEditorStore.setState({
    tool: "move",
    panelHover: null,
    canvasHover: null,
    uiHidden: false,
    commentsHidden: false,
    panelRequest: null,
    revealRequest: null,
    breakpoints: {},
  });
  useCanvasPathEditStore.setState({ target: null });
  select([]);
  mounted.editor = null;
  mounted.commits = 0;
  mounted.renderMs = {};
}
