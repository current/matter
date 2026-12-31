import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import {
  memo,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useGT } from "gt-react";
import {
  FrameToolIcon,
  HiddenIcon,
  ImageIcon,
  LockIcon,
  RectangleIcon,
  ShaderIcon,
  TextToolIcon,
  UnlockIcon,
  VectorIcon,
  VisibleIcon,
} from "../icons";
import { cn } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { EXPLORER_ROW_PROPS, navigateExplorerList } from "../ui/explorerListNavigation";
import { IconButton } from "../ui/icon-button";
import {
  setTreeRowDragImage,
  TREE_ROW_REVEAL_CLASS_NAME,
  TreeRow,
  treeRowIndent,
  TreeRowRenameInput,
  TreeSectionHeader,
  type TreeRowRun,
} from "../ui/TreeRow";
import {
  selectionKey,
  useActiveAgentFrames,
  useCanvasEditorStore,
  type CanvasSelectionItem,
} from "../canvasStores";
import { DESIGN_INSTANCE_OF_ATTRIBUTE } from "@t3tools/shared/matterDesign/designCanvasComponents";
import { InstanceIcon, MainComponentIcon } from "../components/ComponentIcons";
import { CanvasAgentIconSlot } from "./CanvasAgentActivity";
import { pasteIntoCanvas, readClipboard } from "./canvasClipboard";
import { showCanvasContextMenu } from "./canvasContextMenu";
import { canvasMenuShortcut, canvasShortcutLabelFor } from "./canvasShortcuts";
import { ShortcutTooltip } from "./ShortcutTooltip";
import { DeferredCanvasEditor, useCanvasEditor } from "./CanvasEditorContext";
import {
  LAYER_AUTOSCROLL_EDGE,
  LAYER_DEPTH_STEP,
  LAYER_INDENT,
  LAYER_INSIDE_MAX_SPEED,
  resolveLayerDrop,
  type DropRow,
  type LayerDrop,
} from "./canvasLayerDrop";
import {
  isLayerHidden,
  isLayerItem,
  isLayerLocked,
  isTextOnly,
  LAYER_HIDDEN_ATTRIBUTE,
  LAYER_LOCKED_ATTRIBUTE,
  layerChain,
  layerFlag,
  layerLabel,
  layerSiblings,
  type LayerIndex,
} from "./canvasSelection";
import { selectionWorldRects, useCanvasCameraCommands } from "./useCanvasCamera";
import { useDesignCompare } from "../compare/useDesignCompare";

type Row = DropRow & {
  item: CanvasSelectionItem;
  label: string;
  kind: "frame" | "image" | "text" | "container" | "svg" | "shader";
  /** A component's main or an instance's root takes the component glyph. */
  component: "main" | "instance" | null;
  expandable: boolean;
  hidden: boolean;
  locked: boolean;
  /** Under a hidden or locked ancestor (the one is dimmed, the other marked with a dot). */
  hiddenByParent: boolean;
  lockedByParent: boolean;
};
type PickModifiers = { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean };

/** An inline SVG's row: one leaf with the vector glyph the page icons also use. */
export const SvgLayerIcon = VectorIcon;

const ROW_ICONS = {
  frame: FrameToolIcon,
  container: RectangleIcon,
  image: ImageIcon,
  text: TextToolIcon,
  svg: SvgLayerIcon,
  shader: ShaderIcon,
} as const;
/** Locked rows, and rows under a locked parent, cannot be selected. */
const pickable = (row: Pick<Row, "locked" | "lockedByParent">) =>
  !row.locked && !row.lockedByParent;
/** The row's own indent (16 px per level). */
const indentOf = (depth: number) => treeRowIndent(depth, LAYER_INDENT);

/**
 * The layers panel: frames and element layers in paint order (front first), synced with the canvas.
 * It renders behind the canvas (`DeferredCanvasEditor`), and each row re-renders only when what it
 * shows changes, so a selection on a big page costs the rows it touches.
 */
export function CanvasLayersPanel({ className }: { className?: string }) {
  const gt = useGT();
  return (
    <DeferredCanvasEditor
      fallback={
        <div className={cn("flex min-h-0 flex-col", className)}>
          <TreeSectionHeader title={gt`Layers`} className="mt-1.5" />
        </div>
      }
    >
      <LayersPanelBody className={className} />
    </DeferredCanvasEditor>
  );
}

function LayersPanelBody({ className }: { className?: string | undefined }) {
  const gt = useGT();
  const editor = useCanvasEditor();
  const compare = useDesignCompare();
  const { page, selection, select, commands } = editor;
  const setPanelHover = useCanvasEditorStore((state) => state.setPanelHover);
  const panelRequest = useCanvasEditorStore((state) => state.panelRequest);
  const selected = new Set(selection.map(selectionKey));
  const agentFrames = useActiveAgentFrames(editor.work.id, editor.page.id);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<LayerDrop | null>(null);
  const anchor = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const motion = useRef<{ x: number; y: number; time: number; speed: number } | null>(null);
  const navigate = navigateExplorerList;

  /** The canvas this panel belongs to, for centring the camera on a row. */
  const viewportOf = () => {
    const frame = editor.page.frames[0];
    const root = frame ? editor.elementFor({ kind: "frame", frameId: frame.id }) : null;
    const owner = root?.getRootNode();
    const host = owner instanceof ShadowRoot ? owner.host : null;
    return host?.closest<HTMLElement>("[data-canvas-viewport]") ?? null;
  };
  const camera = useCanvasCameraCommands(viewportOf);

  // Selected layers open their ancestors so they are visible in the tree.
  const forcedOpen = (() => {
    const open = new Set<string>();
    for (const item of selection) {
      open.add(`frame:${item.frameId}`);
      if (item.kind !== "layer") continue;
      const index = editor.layers(item.frameId);
      if (!index) continue;
      for (const id of layerChain(index, item.layerId).slice(0, -1))
        open.add(`layer:${item.frameId}:${id}`);
    }
    return open;
  })();

  const mains = new Set(
    (editor.work.components ?? [])
      .filter((component) => component.pageId === page.id)
      .map((component) => `layer:${component.frameId}:${component.layerId}`),
  );
  const rows = (() => {
    const isOpen = (key: string) =>
      collapsed[key] === false || (collapsed[key] !== true && forcedOpen.has(key));
    const result: Row[] = [];
    const visit = (
      frame: DesignFrame,
      index: LayerIndex,
      id: string,
      depth: number,
      parent: string,
    ) => {
      const node = index.nodes.get(id);
      if (node?.type !== "element") return;
      const item: CanvasSelectionItem = { kind: "layer", frameId: frame.id, layerId: id };
      const key = selectionKey(item);
      const textOnly = isTextOnly(index, id);
      const children = textOnly
        ? []
        : node.children.filter((child) => index.nodes.get(child)?.type === "element");
      const parentId = index.parent.get(id) ?? null;
      const open = isOpen(key);
      result.push({
        item,
        key,
        depth,
        parent,
        // Nothing drops into an inline SVG: its shapes are part of it.
        container:
          !textOnly && node.tag !== "img" && node.tag !== "svg" && node.tag !== "matter-shader",
        open: open && children.length > 0,
        label: layerLabel(index, id),
        kind:
          node.tag === "img"
            ? "image"
            : node.tag === "matter-shader"
              ? "shader"
              : node.tag === "svg"
                ? "svg"
                : textOnly
                  ? "text"
                  : "container",
        component: node.attributes[DESIGN_INSTANCE_OF_ATTRIBUTE]
          ? "instance"
          : mains.has(key)
            ? "main"
            : null,
        expandable: children.length > 0,
        hidden: layerFlag(index, id, LAYER_HIDDEN_ATTRIBUTE),
        locked: layerFlag(index, id, LAYER_LOCKED_ATTRIBUTE),
        hiddenByParent:
          frame.hidden === true || (parentId !== null && isLayerHidden(index, parentId)),
        lockedByParent:
          frame.locked === true || (parentId !== null && isLayerLocked(index, parentId)),
      });
      // Later children paint on top, so the panel lists them first.
      if (open)
        for (const child of children.toReversed()) visit(frame, index, child, depth + 1, key);
    };
    for (const frame of page.frames.toReversed()) {
      const index = editor.layers(frame.id);
      const item: CanvasSelectionItem = { kind: "frame", frameId: frame.id };
      const key = selectionKey(item);
      const open = isOpen(key);
      result.push({
        item,
        key,
        depth: 0,
        parent: null,
        container: true,
        open: open && frame.layers.roots.length > 0,
        label: frame.title,
        kind: "frame",
        component: null,
        expandable: frame.layers.roots.length > 0,
        hidden: frame.hidden === true,
        locked: frame.locked === true,
        hiddenByParent: false,
        lockedByParent: false,
      });
      if (index && open)
        for (const id of frame.layers.roots.toReversed()) visit(frame, index, id, 1, key);
    }
    return result;
  })();
  const isOpen = (key: string) =>
    collapsed[key] === false || (collapsed[key] !== true && forcedOpen.has(key));

  // Reveal the canvas selection in the list, once per selection change and in the next frame:
  // finding the row's place forces a style pass over every frame's layers, which the frame
  // runs anyway.
  const selectedKeys = selection.map(selectionKey).join("\n");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the newly selected row into view
  useEffect(() => {
    const first = selectedKeys.split("\n")[0];
    if (!first) return;
    const id = requestAnimationFrame(() =>
      list.current
        ?.querySelector(`[data-layer-row="${CSS.escape(first)}"]`)
        ?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(id);
  }, [selectedKeys]);

  /** Closes every frame and layer row (⌥L, and the panel's own menu). */
  const collapseAll = () => {
    const all: Record<string, boolean> = {};
    for (const frame of editor.page.frames) {
      all[`frame:${frame.id}`] = true;
      for (const node of frame.layers.nodes)
        if (node.type === "element") all[`layer:${frame.id}:${node.id}`] = true;
    }
    setCollapsed(all);
  };

  // ⌥L collapses every row; ⌘R renames the selected row in place.
  const handledRequest = useRef(panelRequest?.nonce ?? 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs each panel request from the canvas store once, by nonce
  useEffect(() => {
    if (!panelRequest || panelRequest.nonce === handledRequest.current) return;
    handledRequest.current = panelRequest.nonce;
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react/set-state-in-effect -- collapseAll reads the listed frames; the request comes from the canvas store, once per nonce
    if (panelRequest.kind === "collapse") collapseAll();
    else if (panelRequest.kind === "rename" && panelRequest.key) setRenaming(panelRequest.key);
  }, [editor.page.frames, panelRequest]);

  /** The row's key and the keys of every element layer under it, open rows or not. */
  const subtreeKeys = (row: Row): string[] => {
    const { frameId } = row.item;
    const index = editor.layers(frameId);
    const frame = editor.frame(frameId);
    if (!index || !frame) return [row.key];
    const keys = [row.key];
    const visit = (id: string) => {
      const node = index.nodes.get(id);
      if (node?.type !== "element") return;
      keys.push(`layer:${frameId}:${id}`);
      for (const child of node.children) visit(child);
    };
    if (isLayerItem(row.item)) {
      const node = index.nodes.get(row.item.layerId);
      for (const child of node?.type === "element" ? node.children : []) visit(child);
    } else for (const id of frame.layers.roots) visit(id);
    return keys;
  };

  const pick = (row: Row, event: PickModifiers) => {
    // Locked layers are not selectable.
    if (!pickable(row)) return;
    if (event.shiftKey && anchor.current) {
      const from = rows.findIndex((entry) => entry.key === anchor.current);
      const to = rows.findIndex((entry) => entry.key === row.key);
      if (from >= 0 && to >= 0) {
        const [start, end] = from < to ? [from, to] : [to, from];
        select(
          rows
            .slice(start, end + 1)
            .filter(pickable)
            .map((entry) => entry.item),
        );
        return;
      }
    }
    anchor.current = row.key;
    if (event.metaKey || event.ctrlKey)
      select(
        selected.has(row.key)
          ? selection.filter((entry) => selectionKey(entry) !== row.key)
          : [...selection, row.item],
      );
    else select([row.item]);
  };

  /** The rows a drag moves: the whole selection when the dragged row is part of it. */
  const draggedRows = (key: string) => {
    const row = rows.find((entry) => entry.key === key);
    if (!row) return [];
    if (!selected.has(key)) return [row];
    return rows.filter((entry) => selected.has(entry.key) && entry.item.kind === row.item.kind);
  };

  const commitDrop = async (sources: readonly Row[], target: LayerDrop) => {
    const byKey = new Map(rows.map((entry) => [entry.key, entry]));
    if (sources[0]?.item.kind === "frame") {
      // The list is front-most first; a frame dropped below another paints behind it.
      const moving = sources.map((source) => source.item.frameId).toReversed();
      const kept = editor.page.frames.map((frame) => frame.id).filter((id) => !moving.includes(id));
      const below = target.below ? byKey.get(target.below)?.item.frameId : undefined;
      const at = below ? kept.indexOf(below) : kept.length;
      const order = [...kept.slice(0, at), ...moving, ...kept.slice(at)];
      if (order.some((id, index) => editor.page.frames[index]?.id !== id))
        await commands.orderFrames(order);
      return;
    }
    const parent = byKey.get(target.parent);
    if (!parent) return;
    const frameId = parent.item.frameId;
    const parentId = parent.item.kind === "frame" ? null : parent.item.layerId;
    const keys = new Set(sources.map((source) => source.key));
    // Back to front, so the moved layers keep their paint order; a row moved with its parent
    // goes with it.
    const layers = sources
      .filter((source) => {
        for (let up = source.parent; up; up = byKey.get(up)?.parent ?? null)
          if (keys.has(up)) return false;
        return true;
      })
      .map((source) => source.item)
      .filter(isLayerItem)
      .toReversed();
    // Visually below a row means just behind it; past a moving row, behind the next one.
    let beforeId: string | undefined;
    const belowRow = target.below ? byKey.get(target.below) : undefined;
    if (belowRow && isLayerItem(belowRow.item)) {
      const index = editor.layers(frameId);
      const frame = editor.frame(frameId);
      if (index && frame) {
        const { siblings } = layerSiblings(index, frame.layers.roots, belowRow.item.layerId);
        const at = siblings.indexOf(belowRow.item.layerId);
        beforeId = siblings.slice(at).find((id) => !keys.has(`layer:${frameId}:${id}`));
      }
    }
    if (layers.length) await commands.moveLayers(layers, { frameId, parentId, beforeId });
  };

  const flagRow = (row: Row, name: string, on: boolean) => {
    if (isLayerItem(row.item)) return commands.setFlag([row.item], name, on);
    return editor.run({
      kind: "layout",
      frames: [
        {
          id: row.item.frameId,
          ...(name === LAYER_HIDDEN_ATTRIBUTE ? { hidden: on } : { locked: on }),
        },
      ],
    });
  };

  /** Opens or closes a row; `deep` (Alt-click) takes the whole subtree the same way. */
  const toggle = (row: Row, deep = false) => {
    const close = isOpen(row.key);
    const keys = deep ? subtreeKeys(row) : [row.key];
    setCollapsed((current) => ({
      ...current,
      ...Object.fromEntries(keys.map((key) => [key, close])),
    }));
  };

  /** Tab while renaming: the rename moves on to the next (or previous) row that can take it. */
  const renameNext = (from: string, backward: boolean) => {
    const at = rows.findIndex((entry) => entry.key === from);
    const step = backward ? -1 : 1;
    for (let next = at + step; next >= 0 && next < rows.length; next += step) {
      const row = rows[next]!;
      if (row.locked || row.lockedByParent) continue;
      select([row.item]);
      setRenaming(row.key);
      return;
    }
  };
  const focusRow = (key: string) =>
    list.current?.querySelector<HTMLElement>(`[data-layer-row="${CSS.escape(key)}"]`)?.focus();

  /** Double-clicking a row's icon centres the camera on it. */
  const centre = (row: Row) => {
    const viewport = viewportOf();
    if (!viewport) return;
    const [rect] = selectionWorldRects(editor, [row.item], viewport);
    if (rect) camera.centre({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  };

  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Keys typed in the rename field or on a row's buttons stay with them.
    const key = (event.target as HTMLElement).getAttribute("data-layer-row");
    const at = key ? rows.findIndex((entry) => entry.key === key) : -1;
    const row = rows[at];
    if (!row) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      pick(row, event);
    } else if (event.key === "ArrowRight" && row.expandable && !isOpen(row.key)) {
      event.preventDefault();
      toggle(row);
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      if (row.expandable && isOpen(row.key)) toggle(row);
      else {
        const parent = rows.slice(0, at).findLast((entry) => entry.depth < row.depth);
        if (parent) focusRow(parent.key);
      }
    } else navigate(event);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>, at: number) => {
    if (!dragging) return;
    event.preventDefault();
    const element = list.current;
    const box = event.currentTarget.getBoundingClientRect();
    // How fast the pointer moves: "inside" needs it slow.
    // oxlint-disable-next-line react/purity -- read in the dragover handler, never during render
    const now = performance.now();
    const last = motion.current;
    const distance = last ? Math.hypot(event.clientX - last.x, event.clientY - last.y) : 0;
    const elapsed = last ? Math.max(1, now - last.time) : 1;
    const speed = last ? last.speed * 0.6 + (distance / elapsed) * 0.4 : 0;
    motion.current = { x: event.clientX, y: event.clientY, time: now, speed };
    // The tree scrolls within 20 px of its edges.
    if (element) {
      const edges = element.getBoundingClientRect();
      if (event.clientY < edges.top + LAYER_AUTOSCROLL_EDGE) element.scrollTop -= 6;
      else if (event.clientY > edges.bottom - LAYER_AUTOSCROLL_EDGE) element.scrollTop += 6;
    }
    // Depth is read from the row's own edge (rows are inset from the panel's).
    const left = box.left;
    const sources = draggedRows(dragging);
    const next = resolveLayerDrop({
      rows,
      at,
      ratio: (event.clientY - box.top) / box.height,
      depth: Math.floor((event.clientX - left - indentOf(0)) / LAYER_DEPTH_STEP),
      slow: speed < LAYER_INSIDE_MAX_SPEED,
      frameOnly: sources[0]?.item.kind === "frame",
      dragged: new Set(sources.map((source) => source.key)),
    });
    setDrop((current) =>
      current &&
      next &&
      current.parent === next.parent &&
      current.below === next.below &&
      current.line.key === next.line.key &&
      current.line.edge === next.line.edge &&
      current.depth === next.depth
        ? current
        : next,
    );
  };

  // Rows inside a selected frame or layer take the row hover tone.
  const tinted = new Set<string>();
  let selectedDepth: number | null = null;
  for (const row of rows) {
    if (selectedDepth !== null && row.depth <= selectedDepth) selectedDepth = null;
    if (selected.has(row.key)) selectedDepth = selectedDepth ?? row.depth;
    else if (selectedDepth !== null) tinted.add(row.key);
  }
  // Consecutive filled rows (selected or tinted) read as one block: square corners between them.
  const runs = new Map<string, TreeRowRun>();
  const filled = (row: Row | undefined) =>
    row !== undefined && (selected.has(row.key) || tinted.has(row.key));
  rows.forEach((row, at) => {
    if (!filled(row)) return;
    const before = filled(rows[at - 1]);
    const after = filled(rows[at + 1]);
    if (before && after) runs.set(row.key, "middle");
    else if (after) runs.set(row.key, "start");
    else if (before) runs.set(row.key, "end");
  });
  // One tab stop for the tree: the first selected row, else the first row.
  const tabStop = rows.find((row) => selected.has(row.key))?.key ?? rows[0]?.key;

  const rowAt = (key: string) => rows.findIndex((entry) => entry.key === key);
  // Rows take these once and keep them: each calls the latest render's handler.
  const onRowPick = useStableCallback((key: string, event: PickModifiers) => {
    const row = rows[rowAt(key)];
    if (row) pick(row, event);
  });
  const onRowToggle = useStableCallback((key: string, deep: boolean) => {
    const row = rows[rowAt(key)];
    if (row) toggle(row, deep);
  });
  const onRowCentre = useStableCallback((key: string) => {
    const row = rows[rowAt(key)];
    if (row) centre(row);
  });
  const onRowFlag = useStableCallback((key: string, name: string, on: boolean) => {
    const row = rows[rowAt(key)];
    if (row) void flagRow(row, name, on);
  });
  const onRowRename = useStableCallback((key: string | null) => setRenaming(key));
  const onRowRenameTab = useStableCallback((key: string, backward: boolean) =>
    renameNext(key, backward),
  );
  const onRowRenameDone = useStableCallback(() => editor.focusCanvas());
  const onRowRenameCommit = useStableCallback((key: string, value: string) => {
    const row = rows[rowAt(key)];
    setRenaming(null);
    if (!row) return;
    const item = row.item;
    const title = value.trim();
    if (title === row.label) return;
    if (isLayerItem(item)) void commands.rename(item, value);
    else if (title)
      void editor.run({
        kind: "layout",
        frames: [{ id: item.frameId, title: title.slice(0, 120) }],
      });
  });
  const onRowHover = useStableCallback((key: string) => {
    const row = rows[rowAt(key)];
    if (row) setPanelHover(row.item);
  });
  const onRowContextMenu = useStableCallback((key: string, event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const row = rows[rowAt(key)];
    if (!row || !pickable(row)) return;
    // Right-click selects the row unless it is already selected; the
    // menu opens on the editor that selection renders.
    if (!selected.has(row.key)) select([row.item]);
    const position = { x: event.clientX, y: event.clientY };
    requestAnimationFrame(() => {
      void showCanvasContextMenu({
        commands,
        position,
        onCompare: compare,
        onRename: (item) => setRenaming(selectionKey(item)),
        onPaste: (mode) =>
          void readClipboard().then((content) => {
            const current = commands.editor();
            const frame = current.frame(row.item.frameId);
            if (!content || !frame) return;
            return pasteIntoCanvas(
              current,
              commands,
              content,
              { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 },
              mode,
            );
          }),
      });
    });
  });
  const onRowDragStart = useStableCallback((key: string, event: DragEvent<HTMLDivElement>) => {
    setDragging(key);
    motion.current = null;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/x-matter-layer", key);
    setTreeRowDragImage(event);
  });
  const onRowDragEnd = useStableCallback(() => {
    setDragging(null);
    setDrop(null);
  });
  const onRowDragOver = useStableCallback((key: string, event: DragEvent<HTMLDivElement>) =>
    onDragOver(event, rowAt(key)),
  );
  const onRowDrop = useStableCallback((event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const sources = dragging ? draggedRows(dragging) : [];
    setDragging(null);
    setDrop(null);
    if (sources.length && drop) void commitDrop(sources, drop);
  });
  const handlers: LayerRowHandlers = {
    pick: onRowPick,
    toggle: onRowToggle,
    centre: onRowCentre,
    flag: onRowFlag,
    rename: onRowRename,
    renameTab: onRowRenameTab,
    renameDone: onRowRenameDone,
    renameCommit: onRowRenameCommit,
    hover: onRowHover,
    contextMenu: onRowContextMenu,
    dragStart: onRowDragStart,
    dragEnd: onRowDragEnd,
    dragOver: onRowDragOver,
    drop: onRowDrop,
  };
  // Kept out of the JSX: unbuilt (dev, tests), a tagged template in the empty-state branch stops
  // React Compiler from memoizing `handlers`, and every row renders again on each selection.
  const emptyText = gt`Frames and their layers appear here.`;

  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <TreeSectionHeader title={gt`Layers`} className="mt-1.5" />
      <div
        ref={list}
        role="tree"
        aria-label={gt`Layers`}
        className="min-h-0 flex-1 overflow-y-auto pb-2"
        onMouseLeave={() => setPanelHover(null)}
        onKeyDown={onTreeKeyDown}
        onContextMenu={(event) => {
          // The panel's empty area (below the rows) has its own menu.
          if ((event.target as HTMLElement).closest("[data-layer-row]")) return;
          event.preventDefault();
          void ensureLocalApi()
            .contextMenu.show(
              [
                {
                  id: "collapse-all",
                  label: gt`Collapse all`,
                  ...canvasMenuShortcut({ id: "collapse-layers" }),
                },
              ],
              {
                x: event.clientX,
                y: event.clientY,
              },
            )
            .then((clicked) => {
              if (clicked === "collapse-all") collapseAll();
            });
        }}
      >
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">{emptyText}</p>
        ) : (
          rows.map((row) => {
            const lineHere = drop?.line.key === row.key ? drop.line.edge : null;
            return (
              <LayerRow
                key={row.key}
                rowKey={row.key}
                depth={row.depth}
                label={row.label}
                kind={row.kind}
                component={row.component}
                expandable={row.expandable}
                expanded={isOpen(row.key)}
                hidden={row.hidden}
                locked={row.locked}
                hiddenByParent={row.hiddenByParent}
                lockedByParent={row.lockedByParent}
                agentActive={row.kind === "frame" && agentFrames.has(row.item.frameId)}
                selected={selected.has(row.key)}
                tinted={tinted.has(row.key)}
                run={runs.get(row.key)}
                tabStop={row.key === tabStop}
                writable={!editor.readOnly}
                renaming={renaming === row.key}
                dragging={dragging === row.key}
                drop={lineHere}
                dropIndent={
                  lineHere && lineHere !== "inside" && drop ? indentOf(drop.depth) : undefined
                }
                handlers={handlers}
              />
            );
          })
        )}
      </div>
    </div>
  );
}

type LayerRowHandlers = {
  pick: (key: string, event: PickModifiers) => void;
  toggle: (key: string, deep: boolean) => void;
  centre: (key: string) => void;
  flag: (key: string, name: string, on: boolean) => void;
  rename: (key: string | null) => void;
  renameTab: (key: string, backward: boolean) => void;
  renameDone: () => void;
  renameCommit: (key: string, value: string) => void;
  hover: (key: string) => void;
  contextMenu: (key: string, event: MouseEvent<HTMLDivElement>) => void;
  dragStart: (key: string, event: DragEvent<HTMLDivElement>) => void;
  dragEnd: () => void;
  dragOver: (key: string, event: DragEvent<HTMLDivElement>) => void;
  drop: (event: DragEvent<HTMLDivElement>) => void;
};

/**
 * One layers row, from plain values and stable handlers so it renders again only when what it
 * shows changes. It also takes the row hover while the canvas pointer is over its layer: each row
 * subscribes to whether it is the hovered one, so a hover change renders the last and new row only.
 */
const LayerRow = memo(function LayerRow({
  rowKey,
  depth,
  label,
  kind,
  component,
  expandable,
  expanded,
  hidden,
  locked,
  hiddenByParent,
  lockedByParent,
  agentActive,
  selected,
  tinted,
  run,
  tabStop,
  writable,
  renaming,
  dragging,
  drop,
  dropIndent,
  handlers,
}: Pick<
  Row,
  | "depth"
  | "label"
  | "kind"
  | "component"
  | "expandable"
  | "hidden"
  | "locked"
  | "hiddenByParent"
  | "lockedByParent"
> & {
  rowKey: string;
  expanded: boolean;
  agentActive: boolean;
  selected: boolean;
  tinted: boolean;
  run: TreeRowRun | undefined;
  tabStop: boolean;
  writable: boolean;
  renaming: boolean;
  dragging: boolean;
  drop: "before" | "after" | "inside" | null;
  dropIndent: number | undefined;
  handlers: LayerRowHandlers;
}) {
  const gt = useGT();
  const hovered = useCanvasEditorStore(
    (state) => state.canvasHover !== null && selectionKey(state.canvasHover) === rowKey,
  );
  const Icon =
    component === "main"
      ? MainComponentIcon
      : component === "instance"
        ? InstanceIcon
        : ROW_ICONS[kind];
  const lockedHere = locked || lockedByParent;
  return (
    <TreeRow
      {...EXPLORER_ROW_PROPS}
      role="treeitem"
      aria-selected={selected}
      aria-disabled={lockedHere || undefined}
      aria-expanded={expandable ? expanded : undefined}
      aria-level={depth + 1}
      tabIndex={tabStop ? 0 : -1}
      data-layer-row={rowKey}
      draggable={writable && !renaming && !lockedHere}
      indent={indentOf(depth)}
      selected={selected}
      tinted={tinted}
      hovered={hovered}
      run={run}
      actionsPinned={locked || hidden || lockedByParent}
      muted={hidden || hiddenByParent}
      className={cn(dragging && "opacity-40")}
      drop={drop}
      dropIndent={dropIndent}
      disclosure={
        expandable
          ? { open: expanded, onToggle: (deep) => handlers.toggle(rowKey, deep === true) }
          : null
      }
      // A frame an agent is working on shows the activity indicator instead of its icon.
      icon={
        kind === "frame" ? (
          <CanvasAgentIconSlot
            active={agentActive}
            scope="frame"
            icon={<Icon className="size-3.5" />}
          />
        ) : (
          <Icon
            className={cn("size-3.5", component && "text-(--canvas-accent)")}
            data-layer-component={component ?? undefined}
          />
        )
      }
      onIconDoubleClick={() => handlers.centre(rowKey)}
      label={label}
      editor={
        renaming ? (
          <TreeRowRenameInput
            defaultValue={label}
            label={gt`Rename`}
            maxLength={120}
            onCancel={() => handlers.rename(null)}
            onTab={(backward) => handlers.renameTab(rowKey, backward)}
            onDone={handlers.renameDone}
            onCommit={(value) => handlers.renameCommit(rowKey, value)}
          />
        ) : undefined
      }
      actions={
        !writable ? (
          // Read only: the flags that are on stay as markers, in the buttons' places.
          locked || lockedByParent || hidden ? (
            <>
              {locked ? (
                <LayerFlagMarker label={gt`Locked`} flag="locked">
                  <LockIcon className="size-3 opacity-80" strokeWidth={2} />
                </LayerFlagMarker>
              ) : lockedByParent ? (
                <InheritedLockDot label={gt`Locked by a parent layer`} />
              ) : (
                <span className="size-6" />
              )}
              {hidden ? (
                <LayerFlagMarker label={gt`Hidden`} flag="hidden">
                  <HiddenIcon className="size-3 opacity-80" strokeWidth={2} />
                </LayerFlagMarker>
              ) : (
                <span className="size-6" />
              )}
            </>
          ) : null
        ) : (
          <>
            {lockedByParent && !locked ? (
              <InheritedLockDot label={gt`Locked by a parent layer`} />
            ) : (
              <LayerFlagButton
                label={locked ? gt`Unlock` : gt`Lock`}
                active={locked}
                shortcut={canvasShortcutLabelFor({ id: "toggle-locked" })}
                onClick={() => handlers.flag(rowKey, LAYER_LOCKED_ATTRIBUTE, !locked)}
              >
                {locked ? (
                  <LockIcon className="size-3" strokeWidth={2} />
                ) : (
                  <UnlockIcon className="size-3" strokeWidth={2} />
                )}
              </LayerFlagButton>
            )}
            <LayerFlagButton
              label={hidden ? gt`Show` : gt`Hide`}
              active={hidden}
              shortcut={canvasShortcutLabelFor({ id: "toggle-hidden" })}
              onClick={() => handlers.flag(rowKey, LAYER_HIDDEN_ATTRIBUTE, !hidden)}
            >
              {hidden ? (
                <HiddenIcon className="size-3" strokeWidth={2} />
              ) : (
                <VisibleIcon className="size-3" strokeWidth={2} />
              )}
            </LayerFlagButton>
          </>
        )
      }
      onClick={(event) => handlers.pick(rowKey, event)}
      onDoubleClick={() => {
        if (writable && !lockedHere) handlers.rename(rowKey);
      }}
      onMouseEnter={() => handlers.hover(rowKey)}
      onContextMenu={(event) => handlers.contextMenu(rowKey, event)}
      onDragStart={(event) => handlers.dragStart(rowKey, event)}
      onDragEnd={handlers.dragEnd}
      onDragOver={(event) => handlers.dragOver(rowKey, event)}
      onDrop={handlers.drop}
    />
  );
});

/** A lock inherited from a parent: a dot in the lock's place. */
function InheritedLockDot({ label }: { label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      data-inherited-lock=""
      className="flex size-6 items-center justify-center"
    >
      <span className="size-1 rounded-full bg-muted-foreground" />
    </span>
  );
}

/**
 * A lock or hidden flag on a read-only work: the glyph its button shows while on, in the button's
 * place and tone, with nothing to press.
 */
function LayerFlagMarker({
  label,
  flag,
  children,
}: {
  label: string;
  flag: "locked" | "hidden";
  children: ReactNode;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      data-layer-flag-marker={flag}
      className="flex size-6 items-center justify-center text-muted-foreground"
    >
      {children}
    </span>
  );
}

/** Lock or eye toggle: shown while the row is hovered or focused, and always while it is on. */
function LayerFlagButton({
  label,
  active,
  shortcut,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  /** The key that flags the selection the same way, shown in the tooltip. */
  shortcut: string | null;
  onClick: () => void;
  children: ReactNode;
}) {
  // Set flags stay visible; the others show while the row is hovered or focused.
  return (
    <span className={active ? "flex" : cn("flex", TREE_ROW_REVEAL_CLASS_NAME)}>
      <IconButton
        label={label}
        tooltip={<ShortcutTooltip label={label} shortcut={shortcut} />}
        aria-pressed={active}
        onClick={(event) => {
          event.stopPropagation();
          onClick();
        }}
      >
        {children}
      </IconButton>
    </span>
  );
}
