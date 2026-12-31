// The canvas keyboard map: which press means which editor command (in precedence order), which
// key events the canvas may handle, and the guide of documented presses tooltips read.

import { msg } from "gt-react";
import type { KeybindingShortcut } from "@t3tools/contracts/keybindings";
import { formatShortcutLabel } from "~/keybindings";
import { isMacPlatform } from "~/lib/utils";
import type { CanvasTool } from "../canvasStores";

/** A key press with the platform's command modifier resolved (⌘ on macOS, Ctrl elsewhere). */
export type CanvasKey = {
  /** `KeyboardEvent.key`, lower-cased. */
  key: string;
  code: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
  /** The physical Ctrl key (Ctrl+Esc deselects on every platform). */
  ctrl: boolean;
};

export type CanvasShortcutContext = {
  /** How many items are selected. */
  selection: number;
  /** Exactly one layer (not a frame) is selected. */
  singleLayer: boolean;
  readOnly: boolean;
  /** Space is already held for a temporary pan. */
  spaceHeld: boolean;
};

export type CanvasArrangeMode = "front" | "back" | "forward" | "backward";
export type CanvasTextAlign = "left" | "center" | "right" | "justify";
/** ⌘B, ⌘I, ⌘U and ⌘⇧X. */
export type CanvasTextFormat = "bold" | "italic" | "underline" | "strikethrough";
/** The Layout section's align buttons. */
export type CanvasAlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";
/** Typography steps of the text keys: size, weight, line height and letter spacing. */
export type CanvasTextStep = "size" | "weight" | "line-height" | "letter-spacing";

export type CanvasShortcut =
  | { id: "export-files" }
  | { id: "copy-png" }
  | { id: "copy-code"; format: "tailwind" | "css" }
  | { id: "undo" }
  | { id: "redo" }
  | { id: "duplicate" }
  | { id: "copy-styles" }
  | { id: "paste-styles" }
  | { id: "wrap" }
  | { id: "create-component" }
  | { id: "frame-selection" }
  | { id: "ungroup" }
  | { id: "toggle-hidden" }
  | { id: "toggle-locked" }
  | { id: "unlock-all" }
  | { id: "copy" }
  | { id: "cut" }
  | { id: "paste-special"; mode: "on-top" | "replace" }
  | { id: "rename" }
  | { id: "select-all" }
  | { id: "select-others" }
  | { id: "zoom"; factor: number }
  | { id: "zoom-100" }
  | { id: "fit-all" }
  | { id: "fit-selection" }
  | { id: "opacity-digit"; digit: number }
  | { id: "page"; step: 1 | -1 }
  | { id: "frame-step"; step: 1 | -1 }
  | { id: "dashboard" }
  | { id: "present" }
  | { id: "toggle-ui" }
  | { id: "show-layers" }
  | { id: "collapse-layers" }
  | { id: "toggle-comments" }
  | { id: "toggle-layout-grid" }
  | { id: "delete" }
  | { id: "escape"; deselect: boolean }
  | { id: "select-parent" }
  | { id: "enter" }
  | { id: "cycle-sibling"; step: 1 | -1 }
  | { id: "add-flex" }
  | { id: "remove-flex" }
  | { id: "clip-content" }
  | { id: "text-align"; align: CanvasTextAlign }
  | { id: "text-format"; format: CanvasTextFormat }
  | { id: "text-step"; step: CanvasTextStep; direction: 1 | -1 }
  | { id: "arrange"; mode: CanvasArrangeMode }
  | { id: "nudge"; dx: number; dy: number }
  | { id: "tool"; tool: CanvasTool }
  | { id: "hold-space" }
  | { id: "align"; mode: CanvasAlignMode }
  | { id: "distribute"; axis: "x" | "y" }
  | { id: "resize-to"; mode: "fit" | "fill" }
  | { id: "resize-by"; dw: number; dh: number };

/** Arrow keys nudge by one design pixel, eight with Shift. */
const CANVAS_NUDGE_STEP = 1;
const CANVAS_NUDGE_SHIFT_STEP = 8;
/** A second digit within this long makes an exact opacity (4, 5 → 45%). */
export const CANVAS_OPACITY_DIGIT_MS = 600;

const TOOL_KEYS: Readonly<Record<string, CanvasTool>> = {
  v: "move",
  h: "hand",
  f: "frame",
  a: "frame",
  r: "rectangle",
  t: "text",
  p: "pen",
  c: "comment",
  y: "comment",
};

type Rule = (key: CanvasKey, context: CanvasShortcutContext) => CanvasShortcut | null;

const ZOOM_DIGITS: Readonly<Record<string, CanvasShortcut>> = {
  Digit0: { id: "zoom-100" },
  Digit1: { id: "fit-all" },
  Digit2: { id: "fit-selection" },
};
const TEXT_ALIGN_CODES: Readonly<Record<string, CanvasTextAlign>> = {
  KeyL: "left",
  KeyT: "center",
  KeyR: "right",
  KeyJ: "justify",
};
const TEXT_FORMAT_CODES: Readonly<Record<string, CanvasTextFormat>> = {
  KeyB: "bold",
  KeyI: "italic",
  KeyU: "underline",
};
/** ⌥A left, ⌥D right, ⌥W top, ⌥S bottom, ⌥H horizontal centres, ⌥V vertical centres. */
const ALIGN_CODES: Readonly<Record<string, CanvasAlignMode>> = {
  KeyA: "left",
  KeyD: "right",
  KeyW: "top",
  KeyS: "bottom",
  KeyH: "center",
  KeyV: "middle",
};
const ARROW_STEPS: Readonly<Record<string, readonly [number, number]>> = {
  arrowleft: [-1, 0],
  arrowright: [1, 0],
  arrowup: [0, -1],
  arrowdown: [0, 1],
};
const digitOf = (code: string) => (/^(Digit|Numpad)[0-9]$/.test(code) ? Number(code.at(-1)) : null);
/** `>` and `<` in the text keys are the Period and Comma keys. */
const angleStep = (code: string): 1 | -1 | null =>
  code === "Period" ? 1 : code === "Comma" ? -1 : null;
const only = (k: CanvasKey, mods: Partial<Record<"mod" | "shift" | "alt", boolean>>) =>
  k.mod === (mods.mod ?? false) &&
  k.shift === (mods.shift ?? false) &&
  k.alt === (mods.alt ?? false);

/**
 * The canvas shortcuts, first match wins. Rules that need a selection fall through without
 * one, so ⌘⇧C with nothing selected is still ⌘C. Where one key has two meanings, the rule
 * that picks between them is noted on that line.
 */
const RULES: readonly Rule[] = [
  // ⌘⇧E exports the selection, else every node on the page with export rows.
  (k) => (k.mod && k.shift && k.key === "e" ? { id: "export-files" } : null),
  // ⌘⌥⇧R resizes the selected layers to fit their content, ⌘⌥⇧F to fill their parent.
  (k, c) =>
    only(k, { mod: true, alt: true, shift: true }) &&
    (k.code === "KeyR" || k.code === "KeyF") &&
    c.selection &&
    !c.readOnly
      ? { id: "resize-to", mode: k.code === "KeyR" ? "fit" : "fill" }
      : null,
  // ⌃⌥H / ⌃⌥V distribute three or more items horizontally or vertically. The physical Ctrl key
  // only where it is not the command key, so Ctrl+Alt+V stays Paste styles elsewhere.
  (k, c) =>
    k.ctrl &&
    !k.mod &&
    k.alt &&
    !k.shift &&
    (k.code === "KeyH" || k.code === "KeyV") &&
    c.selection > 2 &&
    !c.readOnly
      ? { id: "distribute", axis: k.code === "KeyH" ? "x" : "y" }
      : null,
  // ⌥A / ⌥D / ⌥W / ⌥S / ⌥H / ⌥V align several items on an edge or a centre.
  (k, c) =>
    only(k, { alt: true }) && !k.ctrl && ALIGN_CODES[k.code] && c.selection > 1 && !c.readOnly
      ? { id: "align", mode: ALIGN_CODES[k.code]! }
      : null,
  // ⇧⌘C copies the selection as a PNG.
  (k, c) => (k.mod && k.shift && k.key === "c" && c.selection ? { id: "copy-png" } : null),
  // ⌥T copies one node as React with Tailwind, ⌥R as React with inline styles.
  (k, c) =>
    only(k, { alt: true }) && (k.code === "KeyT" || k.code === "KeyR") && c.selection === 1
      ? { id: "copy-code", format: k.code === "KeyT" ? "tailwind" : "css" }
      : null,
  (k) => (k.mod && k.key === "z" ? { id: k.shift ? "redo" : "undo" } : null),
  (k) => (k.mod && k.key === "y" ? { id: "redo" } : null),
  // ⌘⇧D opens the dashboard (the canvas library).
  (k) => (only(k, { mod: true, shift: true }) && k.code === "KeyD" ? { id: "dashboard" } : null),
  (k) => (k.mod && !k.shift && k.key === "d" ? { id: "duplicate" } : null),
  // ⌘⌥⇧L unlocks everything on the page; ⌘⇧L locks; ⌘⌥L/T/R/J align text.
  (k) =>
    only(k, { mod: true, alt: true, shift: true }) && k.code === "KeyL"
      ? { id: "unlock-all" }
      : null,
  (k, c) =>
    only(k, { mod: true, alt: true }) && TEXT_ALIGN_CODES[k.code] && c.selection && !c.readOnly
      ? { id: "text-align", align: TEXT_ALIGN_CODES[k.code]! }
      : null,
  // ⌘B / ⌘I / ⌘U bold, italicize or underline the selected text layers (the text being edited
  // handles its own, on its selection).
  (k, c) =>
    only(k, { mod: true }) && TEXT_FORMAT_CODES[k.code] && c.selection && !c.readOnly
      ? { id: "text-format", format: TEXT_FORMAT_CODES[k.code]! }
      : null,
  // ⌘⇧X strikes the selected text layers through (before ⌘X cuts).
  (k, c) =>
    only(k, { mod: true, shift: true }) && k.code === "KeyX" && c.selection && !c.readOnly
      ? { id: "text-format", format: "strikethrough" }
      : null,
  // ⌘⇧. / ⌘⇧, font size, ⌘⌥. / ⌘⌥, weight, ⌥⇧. / ⌥⇧, line height, ⌥. / ⌥, letter spacing.
  (k, c) => {
    const direction = angleStep(k.code);
    if (direction === null || !c.selection || c.readOnly) return null;
    if (only(k, { mod: true, shift: true })) return { id: "text-step", step: "size", direction };
    if (only(k, { mod: true, alt: true })) return { id: "text-step", step: "weight", direction };
    if (only(k, { alt: true, shift: true }))
      return { id: "text-step", step: "line-height", direction };
    if (only(k, { alt: true })) return { id: "text-step", step: "letter-spacing", direction };
    return null;
  },
  // ⌘⌥C / ⌘⌥V copy and paste styles; ⌘⌥G wraps in a frame, ⌘⇧G or ⌘⌫ ungroups.
  (k, c) => (k.mod && k.alt && k.code === "KeyC" && c.selection ? { id: "copy-styles" } : null),
  (k, c) => (k.mod && k.alt && k.code === "KeyV" && c.selection ? { id: "paste-styles" } : null),
  (k, c) => (k.mod && k.alt && k.code === "KeyG" && c.selection ? { id: "wrap" } : null),
  // ⌘⌥K makes each selected layer a component.
  (k, c) =>
    only(k, { mod: true, alt: true }) && k.code === "KeyK" && c.selection && !c.readOnly
      ? { id: "create-component" }
      : null,
  (k, c) => (k.mod && k.shift && k.key === "g" && c.selection ? { id: "ungroup" } : null),
  (k, c) => (k.mod && k.key === "backspace" && c.selection ? { id: "ungroup" } : null),
  // ⌘⇧H hides, ⌘⇧L locks.
  (k, c) => (k.mod && k.shift && k.key === "h" && c.selection ? { id: "toggle-hidden" } : null),
  (k, c) => (k.mod && k.shift && k.key === "l" && c.selection ? { id: "toggle-locked" } : null),
  // ⌘⇧V pastes on top of the selection, ⌘⇧R pastes in its place.
  (k) =>
    only(k, { mod: true, shift: true }) && (k.code === "KeyV" || k.code === "KeyR")
      ? { id: "paste-special", mode: k.code === "KeyV" ? "on-top" : "replace" }
      : null,
  (k, c) =>
    only(k, { mod: true }) && k.code === "KeyR" && c.selection === 1 ? { id: "rename" } : null,
  (k) => (k.mod && k.key === "c" ? { id: "copy" } : null),
  (k) => (k.mod && k.key === "x" ? { id: "cut" } : null),
  // ⌘⇧A selects the others; ⌘A the selected layer's siblings, otherwise every frame.
  (k, c) => (k.mod && k.shift && k.key === "a" && c.selection ? { id: "select-others" } : null),
  (k) => (k.mod && k.key === "a" ? { id: "select-all" } : null),
  // ⌘\ shows or hides the UI.
  (k) => (only(k, { mod: true }) && k.key === "\\" ? { id: "toggle-ui" } : null),
  (k) => (k.mod && (k.key === "=" || k.key === "+") ? { id: "zoom", factor: 1.25 } : null),
  (k) => (k.mod && k.key === "-" ? { id: "zoom", factor: 0.8 } : null),
  (k) => (only(k, { mod: true }) && k.code === "Digit0" ? { id: "zoom-100" } : null),
  // ⇧0 100%, ⇧1 fit all, ⇧2 fit selection. Matched by key code: ⇧0 types ")".
  (k) => (only(k, { shift: true }) ? (ZOOM_DIGITS[k.code] ?? null) : null),
  // Plain digits mean opacity or zoom: with a selection they set opacity, without one 0, 1 and
  // 2 zoom.
  (k, c) => {
    const digit = digitOf(k.code);
    if (digit === null || !only(k, {})) return null;
    if (c.selection && !c.readOnly) return { id: "opacity-digit", digit };
    return ZOOM_DIGITS[`Digit${digit}`] ?? null;
  },
  // Plain + (or =) and - zoom too.
  (k) =>
    !k.mod && !k.alt && (k.key === "=" || k.key === "+")
      ? { id: "zoom", factor: 1.25 }
      : !k.mod && !k.alt && !k.shift && k.key === "-"
        ? { id: "zoom", factor: 0.8 }
        : null,
  // PageUp / PageDown move between pages; N / ⇧N between frames.
  (k) =>
    only(k, {}) && (k.key === "pageup" || k.key === "pagedown")
      ? { id: "page", step: k.key === "pagedown" ? 1 : -1 }
      : null,
  (k) =>
    !k.mod && !k.alt && k.code === "KeyN" ? { id: "frame-step", step: k.shift ? -1 : 1 } : null,
  // . shows or hides the UI; ⌥1 shows Layers; ⌥L collapses every layer.
  (k) => (only(k, {}) && k.code === "Period" ? { id: "toggle-ui" } : null),
  (k) => (only(k, { alt: true }) && k.code === "Digit1" ? { id: "show-layers" } : null),
  (k) => (only(k, { alt: true }) && k.code === "KeyL" ? { id: "collapse-layers" } : null),
  // ⇧C shows or hides comments.
  (k) => (only(k, { shift: true }) && k.code === "KeyC" ? { id: "toggle-comments" } : null),
  // ⇧G shows or hides the layout grid of the selection's frames.
  (k, c) =>
    only(k, { shift: true }) && k.code === "KeyG" && c.selection && !c.readOnly
      ? { id: "toggle-layout-grid" }
      : null,
  (k) => (k.key === "backspace" || k.key === "delete" ? { id: "delete" } : null),
  // Esc backs out one step; ⇧Esc (or ⌃Esc) deselects at once.
  (k) => (k.key === "escape" ? { id: "escape", deselect: k.ctrl || k.shift } : null),
  // ⌥⌘Enter presents the page as a prototype.
  (k) => (only(k, { mod: true, alt: true }) && k.key === "enter" ? { id: "present" } : null),
  // ⇧Enter or \ selects the parent.
  (k) => ((k.key === "enter" && k.shift) || k.key === "\\" ? { id: "select-parent" } : null),
  (k) => (k.key === "enter" ? { id: "enter" } : null),
  (k, c) =>
    k.key === "tab" && c.singleLayer ? { id: "cycle-sibling", step: k.shift ? -1 : 1 } : null,
  // ⇧A adds flex to a container, or wraps several layers in a flex frame; ⌥⇧A removes flex.
  (k, c) =>
    only(k, { alt: true, shift: true }) && k.code === "KeyA" && c.selection && !c.readOnly
      ? { id: "remove-flex" }
      : null,
  (k, c) =>
    only(k, { shift: true }) && k.key === "a" && c.selection && !c.readOnly
      ? { id: "add-flex" }
      : null,
  // ⇧F frames the selection; ⌥C clips content.
  (k, c) =>
    only(k, { shift: true }) && k.code === "KeyF" && c.selection && !c.readOnly
      ? { id: "frame-selection" }
      : null,
  (k, c) =>
    only(k, { alt: true }) && k.code === "KeyC" && c.selection && !c.readOnly
      ? { id: "clip-content" }
      : null,
  // ] / [ bring to front / send to back (also ⌘⌥] / ⌘⌥[); ⌘] / ⌘[ move one step.
  (k, c) => {
    if ((k.code !== "BracketLeft" && k.code !== "BracketRight") || !c.selection) return null;
    const right = k.code === "BracketRight";
    const step = k.mod && !k.alt;
    return {
      id: "arrange",
      mode: step ? (right ? "forward" : "backward") : right ? "front" : "back",
    };
  },
  // ⌘⌥↑ / ⌘⌥↓ also move one step through the layer order.
  (k, c) =>
    k.mod && k.alt && (k.key === "arrowup" || k.key === "arrowdown") && c.selection
      ? { id: "arrange", mode: k.key === "arrowup" ? "forward" : "backward" }
      : null,
  // ⌘ arrows resize the selection's width and height by a pixel, ⇧ by the large step.
  (k, c) => {
    const arrow = ARROW_STEPS[k.key];
    if (!arrow || !k.mod || k.alt || !c.selection || c.readOnly) return null;
    const step = k.shift ? CANVAS_NUDGE_SHIFT_STEP : CANVAS_NUDGE_STEP;
    return { id: "resize-by", dw: arrow[0] * step, dh: arrow[1] * step };
  },
  (k, c) => {
    if (!k.key.startsWith("arrow") || !c.selection) return null;
    const step = k.shift ? CANVAS_NUDGE_SHIFT_STEP : CANVAS_NUDGE_STEP;
    return {
      id: "nudge",
      dx: k.key === "arrowleft" ? -step : k.key === "arrowright" ? step : 0,
      dy: k.key === "arrowup" ? -step : k.key === "arrowdown" ? step : 0,
    };
  },
  (k, c) => {
    if (k.mod || k.alt || k.shift) return null;
    const tool = TOOL_KEYS[k.key];
    if (tool && !(c.readOnly && tool !== "move" && tool !== "hand")) return { id: "tool", tool };
    if (!tool && k.key === " " && !c.spaceHeld) return { id: "hold-space" };
    return null;
  },
];

export function matchCanvasShortcut(
  key: CanvasKey,
  context: CanvasShortcutContext,
): CanvasShortcut | null {
  for (const rule of RULES) {
    const shortcut = rule(key, context);
    if (shortcut) return shortcut;
  }
  return null;
}

export function canvasKeyOf(
  event: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">,
  mac: boolean,
): CanvasKey {
  return {
    key: event.key.toLowerCase(),
    code: event.code,
    mod: mac ? event.metaKey : event.ctrlKey,
    shift: event.shiftKey,
    alt: event.altKey,
    ctrl: event.ctrlKey,
  };
}

/**
 * Whether the canvas may treat a key event as a shortcut. Keys typed into fields, and keys
 * on the canvas's own controls (toolbar, zoom menu), dialogs and menus stay with them, even
 * when React bubbles them out of a portal to the viewport.
 */
export function isCanvasKeyTarget(target: EventTarget | null, root: HTMLElement): boolean {
  if (target === root) return true;
  if (!(target instanceof Element) || !root.contains(target)) return false;
  return !target.closest(
    "input,textarea,select,[contenteditable]:not([contenteditable='false']),[data-canvas-ui],[role='dialog'],[role='menu']",
  );
}

/**
 * A canvas shortcut spelled for this platform: "⇧⌘Z" on macOS, "Ctrl+Shift+Z" elsewhere.
 * `modKey` is ⌘ on macOS and Ctrl elsewhere, matching the viewport's key handling.
 */
export function canvasShortcutLabel(
  key: string,
  modifiers: Partial<Omit<KeybindingShortcut, "key">> = {},
): string {
  return formatShortcutLabel({
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    modKey: false,
    ...modifiers,
  });
}

/** One press of a documented shortcut: the key (lower case) and its modifiers. */
export type CanvasShortcutPress = {
  key: string;
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
  /** The physical Ctrl key where it is not the command key (macOS). */
  ctrl?: boolean;
};

export type CanvasShortcutGuideEntry = {
  shortcut: CanvasShortcut;
  /** A `msg()` string naming what it does; resolve it with `m` or `useMessages()`. */
  label: string;
  press: CanvasShortcutPress;
  /** What the editor needs for the press to mean this (more than one item, nothing selected). */
  context?: Partial<CanvasShortcutContext>;
};

const press = (key: string, modifiers: Omit<CanvasShortcutPress, "key"> = {}) => ({
  key,
  ...modifiers,
});
const entry = (
  shortcut: CanvasShortcut,
  label: string,
  pressed: CanvasShortcutPress,
  context?: Partial<CanvasShortcutContext>,
): CanvasShortcutGuideEntry => ({
  shortcut,
  label,
  press: pressed,
  ...(context ? { context } : {}),
});

/**
 * Every canvas shortcut with the press that means it, for the shortcuts sheet and for tooltips.
 * A test replays each press through {@link matchCanvasShortcut} and checks that every shortcut
 * id is listed, so the guide cannot drift from the rules above.
 */
export const CANVAS_SHORTCUT_GUIDE: readonly CanvasShortcutGuideEntry[] = [
  entry({ id: "tool", tool: "move" }, msg("Move"), press("v"), { selection: 0 }),
  entry({ id: "tool", tool: "hand" }, msg("Hand"), press("h"), { selection: 0 }),
  entry({ id: "hold-space" }, msg("Pan the canvas (hold)"), press(" "), { selection: 0 }),
  entry({ id: "tool", tool: "frame" }, msg("Frame"), press("f"), { selection: 0 }),
  entry({ id: "tool", tool: "rectangle" }, msg("Rectangle"), press("r"), {
    selection: 0,
  }),
  entry({ id: "tool", tool: "text" }, msg("Text"), press("t"), { selection: 0 }),
  entry({ id: "tool", tool: "pen" }, msg("Pen"), press("p"), { selection: 0 }),
  entry({ id: "tool", tool: "comment" }, msg("Comment"), press("c"), {
    selection: 0,
  }),
  entry({ id: "undo" }, msg("Undo"), press("z", { mod: true })),
  entry({ id: "redo" }, msg("Redo"), press("z", { mod: true, shift: true })),
  entry({ id: "copy" }, msg("Copy"), press("c", { mod: true })),
  entry({ id: "cut" }, msg("Cut"), press("x", { mod: true })),
  entry(
    { id: "paste-special", mode: "on-top" },
    msg("Paste on top"),
    press("v", { mod: true, shift: true }),
  ),
  entry(
    { id: "paste-special", mode: "replace" },
    msg("Paste to replace"),
    press("r", { mod: true, shift: true }),
  ),
  entry({ id: "duplicate" }, msg("Duplicate"), press("d", { mod: true })),
  entry({ id: "delete" }, msg("Delete"), press("backspace")),
  entry({ id: "rename" }, msg("Rename"), press("r", { mod: true })),
  entry({ id: "select-all" }, msg("Select all"), press("a", { mod: true })),
  entry({ id: "select-others" }, msg("Select the others"), press("a", { mod: true, shift: true })),
  entry({ id: "select-parent" }, msg("Select parent"), press("enter", { shift: true })),
  entry({ id: "enter" }, msg("Select children or edit text"), press("enter")),
  entry({ id: "escape", deselect: false }, msg("Back out one level"), press("escape")),
  entry({ id: "escape", deselect: true }, msg("Deselect"), press("escape", { shift: true })),
  entry({ id: "cycle-sibling", step: 1 }, msg("Next sibling layer"), press("tab")),
  entry(
    { id: "cycle-sibling", step: -1 },
    msg("Previous sibling layer"),
    press("tab", { shift: true }),
  ),
  entry({ id: "frame-step", step: 1 }, msg("Next frame"), press("n")),
  entry({ id: "frame-step", step: -1 }, msg("Previous frame"), press("n", { shift: true })),
  entry({ id: "page", step: 1 }, msg("Next page"), press("pagedown")),
  entry({ id: "page", step: -1 }, msg("Previous page"), press("pageup")),
  entry({ id: "nudge", dx: 1, dy: 0 }, msg("Nudge the selection"), press("arrowright")),
  entry(
    { id: "resize-by", dw: 1, dh: 0 },
    msg("Resize the selection"),
    press("arrowright", { mod: true }),
  ),
  entry({ id: "arrange", mode: "front" }, msg("Bring to front"), press("]")),
  entry({ id: "arrange", mode: "back" }, msg("Send to back"), press("[")),
  entry({ id: "arrange", mode: "forward" }, msg("Bring forward"), press("]", { mod: true })),
  entry({ id: "arrange", mode: "backward" }, msg("Send backward"), press("[", { mod: true })),
  entry({ id: "align", mode: "left" }, msg("Align left"), press("a", { alt: true }), {
    selection: 2,
  }),
  entry(
    { id: "align", mode: "center" },
    msg("Align horizontal centers"),
    press("h", { alt: true }),
    { selection: 2 },
  ),
  entry({ id: "align", mode: "right" }, msg("Align right"), press("d", { alt: true }), {
    selection: 2,
  }),
  entry({ id: "align", mode: "top" }, msg("Align top"), press("w", { alt: true }), {
    selection: 2,
  }),
  entry({ id: "align", mode: "middle" }, msg("Align vertical centers"), press("v", { alt: true }), {
    selection: 2,
  }),
  entry({ id: "align", mode: "bottom" }, msg("Align bottom"), press("s", { alt: true }), {
    selection: 2,
  }),
  entry(
    { id: "distribute", axis: "x" },
    msg("Distribute horizontally"),
    press("h", { ctrl: true, alt: true }),
    { selection: 3 },
  ),
  entry(
    { id: "distribute", axis: "y" },
    msg("Distribute vertically"),
    press("v", { ctrl: true, alt: true }),
    { selection: 3 },
  ),
  entry(
    { id: "resize-to", mode: "fit" },
    msg("Hug the content"),
    press("r", { mod: true, alt: true, shift: true }),
  ),
  entry(
    { id: "resize-to", mode: "fill" },
    msg("Fill the parent"),
    press("f", { mod: true, alt: true, shift: true }),
  ),
  entry({ id: "wrap" }, msg("Wrap in frame"), press("g", { mod: true, alt: true })),
  entry({ id: "create-component" }, msg("Create component"), press("k", { mod: true, alt: true })),
  entry({ id: "frame-selection" }, msg("Frame the selection"), press("f", { shift: true })),
  entry({ id: "ungroup" }, msg("Ungroup"), press("g", { mod: true, shift: true })),
  entry({ id: "add-flex" }, msg("Add flex"), press("a", { shift: true })),
  entry({ id: "remove-flex" }, msg("Remove flex"), press("a", { alt: true, shift: true })),
  entry({ id: "clip-content" }, msg("Clip content"), press("c", { alt: true })),
  entry({ id: "toggle-hidden" }, msg("Hide or show"), press("h", { mod: true, shift: true })),
  entry({ id: "toggle-locked" }, msg("Lock or unlock"), press("l", { mod: true, shift: true })),
  entry(
    { id: "unlock-all" },
    msg("Unlock all layers"),
    press("l", { mod: true, alt: true, shift: true }),
  ),
  entry({ id: "copy-styles" }, msg("Copy styles"), press("c", { mod: true, alt: true })),
  entry({ id: "paste-styles" }, msg("Paste styles"), press("v", { mod: true, alt: true })),
  entry({ id: "opacity-digit", digit: 5 }, msg("Set the opacity (1 to 0)"), press("5")),
  entry({ id: "text-format", format: "bold" }, msg("Bold"), press("b", { mod: true })),
  entry({ id: "text-format", format: "italic" }, msg("Italic"), press("i", { mod: true })),
  entry({ id: "text-format", format: "underline" }, msg("Underline"), press("u", { mod: true })),
  entry(
    { id: "text-format", format: "strikethrough" },
    msg("Strikethrough"),
    press("x", { mod: true, shift: true }),
  ),
  entry(
    { id: "text-align", align: "left" },
    msg("Align text left"),
    press("l", { mod: true, alt: true }),
  ),
  entry(
    { id: "text-align", align: "center" },
    msg("Center text"),
    press("t", { mod: true, alt: true }),
  ),
  entry(
    { id: "text-align", align: "right" },
    msg("Align text right"),
    press("r", { mod: true, alt: true }),
  ),
  entry(
    { id: "text-align", align: "justify" },
    msg("Justify text"),
    press("j", { mod: true, alt: true }),
  ),
  entry(
    { id: "text-step", step: "size", direction: 1 },
    msg("Increase the font size"),
    press(".", { mod: true, shift: true }),
  ),
  entry(
    { id: "text-step", step: "size", direction: -1 },
    msg("Decrease the font size"),
    press(",", { mod: true, shift: true }),
  ),
  entry(
    { id: "text-step", step: "weight", direction: 1 },
    msg("Increase the font weight"),
    press(".", { mod: true, alt: true }),
  ),
  entry(
    { id: "text-step", step: "weight", direction: -1 },
    msg("Decrease the font weight"),
    press(",", { mod: true, alt: true }),
  ),
  entry(
    { id: "text-step", step: "line-height", direction: 1 },
    msg("Increase the line height"),
    press(".", { alt: true, shift: true }),
  ),
  entry(
    { id: "text-step", step: "line-height", direction: -1 },
    msg("Decrease the line height"),
    press(",", { alt: true, shift: true }),
  ),
  entry(
    { id: "text-step", step: "letter-spacing", direction: 1 },
    msg("Increase the letter spacing"),
    press(".", { alt: true }),
  ),
  entry(
    { id: "text-step", step: "letter-spacing", direction: -1 },
    msg("Decrease the letter spacing"),
    press(",", { alt: true }),
  ),
  entry({ id: "copy-png" }, msg("Copy as PNG"), press("c", { mod: true, shift: true })),
  entry(
    { id: "copy-code", format: "tailwind" },
    msg("Copy as Tailwind"),
    press("t", { alt: true }),
  ),
  entry({ id: "copy-code", format: "css" }, msg("Copy as React CSS"), press("r", { alt: true })),
  entry({ id: "export-files" }, msg("Export"), press("e", { mod: true, shift: true })),
  entry({ id: "zoom", factor: 1.25 }, msg("Zoom in"), press("=", { mod: true })),
  entry({ id: "zoom", factor: 0.8 }, msg("Zoom out"), press("-", { mod: true })),
  entry({ id: "zoom-100" }, msg("Zoom to 100%"), press("0", { shift: true })),
  entry({ id: "fit-all" }, msg("Zoom to fit"), press("1", { shift: true })),
  entry({ id: "fit-selection" }, msg("Zoom to selection"), press("2", { shift: true })),
  entry({ id: "toggle-ui" }, msg("Show or hide the UI"), press(".")),
  entry({ id: "show-layers" }, msg("Show layers"), press("1", { alt: true })),
  entry({ id: "collapse-layers" }, msg("Collapse all"), press("l", { alt: true })),
  entry({ id: "toggle-comments" }, msg("Show or hide comments"), press("c", { shift: true })),
  entry({ id: "toggle-layout-grid" }, msg("Show or hide layout grid"), press("g", { shift: true })),
  entry(
    { id: "dashboard" },
    msg("Open the canvas library"),
    press("d", { mod: true, shift: true }),
  ),
  entry({ id: "present" }, msg("Present"), press("enter", { mod: true, alt: true })),
];

const CODE_OF_KEY: Readonly<Record<string, string>> = {
  ".": "Period",
  ",": "Comma",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  "=": "Equal",
  "-": "Minus",
  " ": "Space",
};

/** The key event a guide press stands for (what the viewport would see on any platform). */
export function canvasKeyOfPress(pressed: CanvasShortcutPress): CanvasKey {
  const { key } = pressed;
  const code =
    CODE_OF_KEY[key] ??
    (/^[a-z]$/.test(key)
      ? `Key${key.toUpperCase()}`
      : /^[0-9]$/.test(key)
        ? `Digit${key}`
        : key.slice(0, 1).toUpperCase() + key.slice(1));
  return {
    key,
    code,
    mod: pressed.mod ?? false,
    shift: pressed.shift ?? false,
    alt: pressed.alt ?? false,
    ctrl: pressed.ctrl ?? false,
  };
}

const sameShortcut = (a: CanvasShortcut, b: CanvasShortcut) =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * A guide press as the app's keybinding shape, or null when `platform` has no such press: the
 * physical Ctrl key is a separate modifier only where ⌘ is the command key (macOS).
 */
function pressShortcut(pressed: CanvasShortcutPress, platform: string): KeybindingShortcut | null {
  if (pressed.ctrl && !isMacPlatform(platform)) return null;
  return {
    key: pressed.key,
    metaKey: false,
    ctrlKey: pressed.ctrl ?? false,
    shiftKey: pressed.shift ?? false,
    altKey: pressed.alt ?? false,
    modKey: pressed.mod ?? false,
  };
}

/** A guide press spelled for `platform`, or null when the platform has no such press. */
function pressLabel(pressed: CanvasShortcutPress, platform: string): string | null {
  const shortcut = pressShortcut(pressed, platform);
  return shortcut ? formatShortcutLabel(shortcut, platform) : null;
}

// Every layers row and toolbar tooltip asks on each render; the guide never changes.
const shortcutLabels = new Map<string, string | null>();

/** The documented press of `shortcut`, spelled for this platform; null when it has none. */
export function canvasShortcutLabelFor(
  shortcut: CanvasShortcut,
  platform: string = navigator.platform,
): string | null {
  const key = `${platform}\n${JSON.stringify(shortcut)}`;
  const cached = shortcutLabels.get(key);
  if (cached !== undefined) return cached;
  const found = CANVAS_SHORTCUT_GUIDE.find((item) => sameShortcut(item.shortcut, shortcut));
  const label = found ? pressLabel(found.press, platform) : null;
  shortcutLabels.set(key, label);
  return label;
}

/**
 * The key a context menu row shows at its end (`ContextMenuItem.detail`): the documented press of a
 * canvas shortcut, or a press the guide does not list (⌘V, which the browser's paste runs);
 * an empty object when the platform has none, so it spreads into a row.
 */
export function canvasMenuShortcut(
  shortcut: CanvasShortcut | CanvasShortcutPress,
  platform: string = navigator.platform,
): { detail?: string } {
  const pressed =
    "key" in shortcut
      ? shortcut
      : CANVAS_SHORTCUT_GUIDE.find((item) => sameShortcut(item.shortcut, shortcut))?.press;
  const found = pressed ? pressShortcut(pressed, platform) : null;
  return found ? { detail: formatShortcutLabel(found, platform) } : {};
}
