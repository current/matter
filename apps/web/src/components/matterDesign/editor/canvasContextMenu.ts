import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import { msg } from "gt-react";
import { mSource as m } from "gt-react";
import { ensureLocalApi } from "~/localApi";
import type { CanvasSelectionItem } from "../canvasStores";
import { designCompareFrameId } from "../compare/designCompareTarget";
import type { CanvasPasteMode } from "./canvasClipboard";
import type { CanvasCommands } from "./canvasCommands";
import {
  canvasMenuShortcut as keyOf,
  type CanvasTextAlign,
  type CanvasTextFormat,
} from "./canvasShortcuts";
import { showCanvasToast } from "./canvasToasts";
import { makeCanvasExportActions } from "./canvasSelectionExport";
import { canvasHandoffTarget, openCanvasHandoff } from "../handoff/canvasHandoffStore";
import {
  isLayerItem,
  isLayerLocked,
  LAYER_HIDDEN_ATTRIBUTE,
  LAYER_LOCKED_ATTRIBUTE,
  layerLabel,
} from "./canvasSelection";

/** A "Select layer…" entry: `select-layer:<layer id>`. */
type SelectLayerAction = `select-layer:${string}`;
type Action =
  | SelectLayerAction
  | "rename"
  | "copy"
  | "paste"
  | "paste-on-top"
  | "paste-replace"
  | "remove-flex"
  | "duplicate"
  | "delete"
  | "copy-png"
  | "copy-tailwind"
  | "copy-react"
  | "copy-styles"
  | "paste-styles"
  | "select-parent"
  | "select-children"
  | "front"
  | "forward"
  | "backward"
  | "back"
  | "wrap"
  | "create-component"
  | "ungroup"
  | "flex"
  | "hide"
  | "lock"
  | "export"
  | "compare"
  | "cover"
  | "deselect"
  | "text-bold"
  | "text-italic"
  | "text-underline"
  | "text-strikethrough"
  | "text-left"
  | "text-center"
  | "text-right"
  | "text-justify"
  | "build-in-code";

/** ⌘V: the browser's paste, which the canvas's paste handler takes (not a guide entry). */
const PASTE_PRESS = { key: "v", mod: true };

/** The "Adjust text" rows and what each runs: the shortcut of the same key. */
const TEXT_ACTIONS = {
  "text-bold": [msg("Bold"), { id: "text-format", format: "bold" }],
  "text-italic": [msg("Italic"), { id: "text-format", format: "italic" }],
  "text-underline": [msg("Underline"), { id: "text-format", format: "underline" }],
  "text-strikethrough": [msg("Strikethrough"), { id: "text-format", format: "strikethrough" }],
  "text-left": [msg("Align text left"), { id: "text-align", align: "left" }],
  "text-center": [msg("Center text"), { id: "text-align", align: "center" }],
  "text-right": [msg("Align text right"), { id: "text-align", align: "right" }],
  "text-justify": [msg("Justify text"), { id: "text-align", align: "justify" }],
} as const satisfies Record<
  string,
  readonly [
    string,
    { id: "text-format"; format: CanvasTextFormat } | { id: "text-align"; align: CanvasTextAlign },
  ]
>;
type TextAction = keyof typeof TEXT_ACTIONS;
const isTextAction = (action: string | null): action is TextAction =>
  action !== null && action in TEXT_ACTIONS;

/** Right-click on empty canvas: paste, step through the frames, show or hide the UI. */
export async function showCanvasEmptyMenu(input: {
  position: { x: number; y: number };
  readOnly: boolean;
  hasFrames: boolean;
  uiHidden: boolean;
  onPaste: () => void;
  onFrameStep: (step: 1 | -1) => void;
  onToggleUi: () => void;
}) {
  type EmptyAction = "paste" | "next-frame" | "previous-frame" | "toggle-ui";
  const items: ContextMenuItem<EmptyAction>[] = [
    ...(input.readOnly
      ? []
      : [{ id: "paste" as const, label: m(msg("Paste")), ...keyOf(PASTE_PRESS) }]),
    ...(input.hasFrames
      ? contextMenuGroup<EmptyAction>({ id: "next-frame", label: m(msg("Go to frame")) }, [
          {
            id: "next-frame",
            label: m(msg("Next frame")),
            ...keyOf({ id: "frame-step", step: 1 }),
          },
          {
            id: "previous-frame",
            label: m(msg("Previous frame")),
            ...keyOf({ id: "frame-step", step: -1 }),
          },
        ])
      : []),
    {
      id: "toggle-ui",
      label: input.uiHidden ? m(msg("Show UI")) : m(msg("Hide UI")),
      separatorBefore: !input.readOnly || input.hasFrames,
      ...keyOf({ id: "toggle-ui" }),
    },
  ];
  const clicked = await ensureLocalApi().contextMenu.show(items, input.position);
  if (clicked === "paste") input.onPaste();
  else if (clicked === "next-frame") input.onFrameStep(1);
  else if (clicked === "previous-frame") input.onFrameStep(-1);
  else if (clicked === "toggle-ui") input.onToggleUi();
}

/**
 * The layer menu, shared by the canvas and the layers panel. Variants of one action share a
 * parent row (copy as, styles, select, arrange), as the repository's menu rule requires. It
 * reads the editor when it opens, so a right-click that just changed the selection acts on it.
 * A row whose action has a canvas key shows it (display only).
 */
export async function showCanvasContextMenu(input: {
  commands: CanvasCommands;
  position: { x: number; y: number };
  onPaste?: ((mode: CanvasPasteMode) => void) | undefined;
  /** Every layer under the pointer, deepest last (the canvas's "Select layer…"). */
  layersAt?: { frameId: string; layerIds: readonly string[] } | null | undefined;
  /** Inline rename of the row or frame label. */
  onRename?: ((item: CanvasSelectionItem) => void) | undefined;
  /** Compare with build, where the canvas has a chat whose preview can show the live page. */
  onCompare?: ((frameId: string) => void) | null | undefined;
}) {
  const { commands } = input;
  const editor = commands.editor();
  const selection = editor.selection;
  if (selection.length === 0) return;
  const layers = selection.filter(isLayerItem);
  const writable = !editor.readOnly;
  const flagged = commands.isFlagged;
  // "Select layer…": the layers under the pointer, deepest first, locked ones left out.
  const under = input.layersAt;
  const underIndex = under ? editor.layers(under.frameId) : undefined;
  const pickable =
    under && underIndex
      ? under.layerIds.filter((id) => !isLayerLocked(underIndex, id)).toReversed()
      : [];
  const flexed = selection.some((item) => {
    const element = editor.elementFor(item);
    return element !== null && getComputedStyle(element).display.includes("flex");
  });
  const compareFrameId = input.onCompare ? designCompareFrameId(editor) : null;
  const items: ContextMenuItem<Action>[] = [
    ...(pickable.length > 1 && underIndex
      ? [
          {
            id: `select-layer:${pickable[0]!}` as const,
            label: m(msg("Select layer…")),
            children: pickable.map((id) => ({
              id: `select-layer:${id}` as const,
              label: layerLabel(underIndex, id),
            })),
          },
        ]
      : []),
    ...(writable && selection.length === 1 && input.onRename
      ? [
          {
            id: "rename" as const,
            label: m(msg("Rename")),
            ...keyOf({ id: "rename" }),
          },
        ]
      : []),
    {
      id: "copy",
      label: m(msg("Copy")),
      separatorBefore: pickable.length > 1,
      ...keyOf({ id: "copy" }),
    },
    // Paste, Paste on top and Paste to replace share one row.
    ...(writable && input.onPaste
      ? contextMenuGroup<Action>({ id: "paste", label: m(msg("Paste")) }, [
          { id: "paste", label: m(msg("Paste")), ...keyOf(PASTE_PRESS) },
          {
            id: "paste-on-top",
            label: m(msg("Paste on top")),
            ...keyOf({ id: "paste-special", mode: "on-top" }),
          },
          {
            id: "paste-replace",
            label: m(msg("Paste to replace")),
            ...keyOf({ id: "paste-special", mode: "replace" }),
          },
        ])
      : []),
    ...(writable
      ? [
          {
            id: "duplicate" as const,
            label: m(msg("Duplicate")),
            ...keyOf({ id: "duplicate" }),
          },
        ]
      : []),
    // One node gets a "Copy as" submenu; several only copy as PNG.
    ...(selection.length === 1
      ? contextMenuGroup<Action>(
          { id: "copy-png", label: m(msg("Copy as")), separatorBefore: true },
          [
            {
              id: "copy-png",
              label: m(msg("PNG")),
              ...keyOf({ id: "copy-png" }),
            },
            {
              id: "copy-tailwind",
              label: m(msg("Tailwind")),
              separatorBefore: true,
              ...keyOf({ id: "copy-code", format: "tailwind" }),
            },
            {
              id: "copy-react",
              label: m(msg("React CSS")),
              ...keyOf({ id: "copy-code", format: "css" }),
            },
          ],
        )
      : [
          {
            id: "copy-png" as const,
            label: m(msg("Copy as PNG")),
            separatorBefore: true,
            ...keyOf({ id: "copy-png" }),
          },
        ]),
    ...contextMenuGroup<Action>({ id: "copy-styles", label: m(msg("Styles")) }, [
      {
        id: "copy-styles",
        label: m(msg("Copy styles")),
        ...keyOf({ id: "copy-styles" }),
      },
      ...(writable && commands.canPasteStyles()
        ? [
            {
              id: "paste-styles" as const,
              label: m(msg("Paste styles")),
              ...keyOf({ id: "paste-styles" }),
            },
          ]
        : []),
    ]),
    // Select children has no key of its own: Enter also edits a text layer.
    ...contextMenuGroup<Action>({ id: "select-parent", label: m(msg("Select")) }, [
      ...(layers.length
        ? [
            {
              id: "select-parent" as const,
              label: m(msg("Select parent")),
              ...keyOf({ id: "select-parent" }),
            },
          ]
        : []),
      { id: "select-children", label: m(msg("Select children")) },
    ]),
    ...(writable && layers.length
      ? contextMenuGroup<Action>({ id: "front", label: m(msg("Arrange")), separatorBefore: true }, [
          {
            id: "front",
            label: m(msg("Bring to front")),
            ...keyOf({ id: "arrange", mode: "front" }),
          },
          {
            id: "forward",
            label: m(msg("Bring forward")),
            ...keyOf({ id: "arrange", mode: "forward" }),
          },
          {
            id: "backward",
            label: m(msg("Send backward")),
            ...keyOf({ id: "arrange", mode: "backward" }),
          },
          {
            id: "back",
            label: m(msg("Send to back")),
            ...keyOf({ id: "arrange", mode: "back" }),
          },
        ])
      : []),
    // Text layers (or text inside the selection) get the text keys' formats and alignments.
    ...(writable && commands.hasTextTargets()
      ? [
          {
            id: "text-bold" as const,
            label: m(msg("Adjust text")),
            separatorBefore: true,
            children: (Object.keys(TEXT_ACTIONS) as TextAction[]).map((id) =>
              Object.assign(
                { id, label: m(TEXT_ACTIONS[id][0]), separatorBefore: id === "text-left" },
                keyOf(TEXT_ACTIONS[id][1]),
              ),
            ),
          },
        ]
      : []),
    ...(writable && layers.length
      ? [
          { id: "wrap" as const, label: m(msg("Wrap in frame")), ...keyOf({ id: "wrap" }) },
          {
            id: "create-component" as const,
            label: m(msg("Create component")),
            ...keyOf({ id: "create-component" }),
          },
          {
            id: "ungroup" as const,
            label: m(msg("Ungroup")),
            ...keyOf({ id: "ungroup" }),
          },
          flexed
            ? {
                id: "remove-flex" as const,
                label: m(msg("Remove flex")),
                ...keyOf({ id: "remove-flex" }),
              }
            : {
                id: "flex" as const,
                label: m(msg("Add flex")),
                ...keyOf({ id: "add-flex" }),
              },
          {
            id: "hide" as const,
            label: flagged(LAYER_HIDDEN_ATTRIBUTE) ? m(msg("Show")) : m(msg("Hide")),
            separatorBefore: true,
            ...keyOf({ id: "toggle-hidden" }),
          },
          {
            id: "lock" as const,
            label: flagged(LAYER_LOCKED_ATTRIBUTE) ? m(msg("Unlock")) : m(msg("Lock")),
            ...keyOf({ id: "toggle-locked" }),
          },
        ]
      : []),
    {
      id: "export",
      label: m(msg("Export")),
      separatorBefore: true,
      ...keyOf({ id: "export-files" }),
    },
    ...(compareFrameId ? [{ id: "compare" as const, label: m(msg("Compare with build")) }] : []),
    ...(canvasHandoffTarget(editor)
      ? [{ id: "build-in-code" as const, label: m(msg("Build in code…")) }]
      : []),
    // The work's cover: one frame can be the work's library thumbnail.
    ...(writable && selection.length === 1 && selection[0]!.kind === "frame"
      ? [
          {
            id: "cover" as const,
            label: commands.isCover(selection[0]!.frameId)
              ? m(msg("Remove cover"))
              : m(msg("Use as cover")),
          },
        ]
      : []),
    {
      id: "deselect",
      label: m(msg("Deselect")),
      separatorBefore: true,
      ...keyOf({ id: "escape", deselect: true }),
    },
    ...(writable
      ? [
          {
            id: "delete" as const,
            label: m(msg("Delete")),
            destructive: true,
            separatorBefore: true,
            ...keyOf({ id: "delete" }),
          },
        ]
      : []),
  ];
  const clicked = await ensureLocalApi().contextMenu.show(items, input.position);
  const exports = makeCanvasExportActions(editor);
  if (isTextAction(clicked)) {
    const action = TEXT_ACTIONS[clicked][1];
    return void ("format" in action
      ? commands.formatText(action.format)
      : commands.alignText(action.align));
  }
  if (clicked?.startsWith("select-layer:") && under) {
    const layerId = clicked.slice("select-layer:".length);
    return editor.select([{ kind: "layer", frameId: under.frameId, layerId }]);
  }
  switch (clicked) {
    case "rename":
      return input.onRename?.(selection[0]!);
    case "copy":
      return void commands.copy();
    case "paste":
      return input.onPaste?.("normal");
    case "paste-on-top":
      return input.onPaste?.("on-top");
    case "paste-replace":
      return input.onPaste?.("replace");
    case "remove-flex":
      return void commands.removeFlex();
    case "duplicate":
      return void commands.duplicate();
    case "delete":
      return void commands.remove();
    case "copy-png":
      return void exports.copyPng(selection);
    case "copy-tailwind":
      return void exports.copyCode(selection[0]!, "tailwind");
    case "copy-react":
      return void exports.copyCode(selection[0]!, "css");
    case "copy-styles":
      commands.copyStyles();
      return showCanvasToast(m(msg("Styles copied")));
    case "paste-styles":
      return void commands.pasteStyles().then(() => showCanvasToast(m(msg("Styles pasted"))));
    case "select-parent":
      return commands.selectParent();
    case "select-children":
      return commands.selectChildren();
    case "front":
    case "forward":
    case "backward":
    case "back":
      return void commands.arrange(clicked);
    case "wrap":
      return void commands.wrap();
    case "create-component":
      return void commands.createComponent();
    case "ungroup":
      return void commands.ungroup();
    case "flex":
      return void commands.addFlex();
    case "hide":
      return void commands.toggleHidden();
    case "lock":
      return void commands.toggleLocked();
    case "export":
      return void exports.exportFiles(selection);
    case "compare":
      return compareFrameId ? input.onCompare?.(compareFrameId) : undefined;
    case "build-in-code": {
      const target = canvasHandoffTarget(editor);
      return target ? openCanvasHandoff(target) : undefined;
    }
    case "deselect":
      return editor.select([]);
    case "cover": {
      const frameId = selection[0]!.frameId;
      return void commands.setCover(commands.isCover(frameId) ? null : frameId);
    }
    default:
      return;
  }
}

/**
 * Zero or one top-level rows for related actions: nothing without children, the lone child as
 * a plain row (a one-entry submenu costs a hover), otherwise a parent row with a submenu.
 */
function contextMenuGroup<T extends string>(
  parent: Omit<ContextMenuItem<T>, "children">,
  children: readonly ContextMenuItem<T>[],
): ContextMenuItem<T>[] {
  if (children.length === 0) return [];
  if (children.length === 1) {
    const { separatorBefore: _childSeparator, ...row } = children[0]!;
    return [{ ...row, ...(parent.separatorBefore ? { separatorBefore: true } : {}) }];
  }
  return [{ ...parent, children }];
}
