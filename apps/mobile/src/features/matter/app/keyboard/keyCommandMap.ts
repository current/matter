import type { NavigationState, PartialState } from "@react-navigation/native";

import type { HardwareKeyboardCommand } from "../../../keyboard/hardwareKeyboardCommands";

/** The native view's commands the new interface answers (`T3KeyboardCommandsModule.swift`). */
export type MatterKeyCommand = Extract<
  HardwareKeyboardCommand,
  | "newTask"
  | "focusSearch"
  | "commandPalette"
  | "toggleSidebar"
  | "nextAttention"
  | "back"
  | "paletteNext"
  | "palettePrevious"
  | "paletteDismiss"
>;

export interface MatterKeyState {
  /** Any part of the phone's drawer shows. */
  readonly drawerRevealed: boolean;
  /** A drawer to slide, or a pinned sidebar that folds to its rail (the shell's menu). */
  readonly canToggleSidebar: boolean;
  /** How many pages the shown section's stack holds above its first. */
  readonly sectionDepth: number;
  /** A text field or the composer holds the keyboard: its arrow keys move its caret. */
  readonly textFocused: boolean;
  /** Home (a chat in its place, or none) is the shown section. */
  readonly onHome: boolean;
  /** The sidebar lists chats and a chat opens in Home's place. */
  readonly canWalkChats: boolean;
}

/**
 * What ⌘[ does: close the drawer while it shows, else pop the shown section's stack. A section's
 * first page and a chat in Home's place have nothing behind them, so it does nothing there.
 */
export function matterBackTarget(state: MatterKeyState): "drawer" | "section" | null {
  if (state.drawerRevealed) return "drawer";
  if (state.sectionDepth > 0) return "section";
  return null;
}

/**
 * The commands to register now. Only those that can act are listed, so the ⌘-hold overlay names
 * nothing that would do nothing; ↑ and ↓ stay off while a field has focus, or they would take its
 * caret keys.
 */
export function enabledMatterKeyCommands(state: MatterKeyState): ReadonlyArray<MatterKeyCommand> {
  // The native view gives ⌘K to the palette on iPad and to search elsewhere; here both open Search.
  const commands: MatterKeyCommand[] = [
    "newTask",
    "focusSearch",
    "commandPalette",
    "nextAttention",
  ];
  if (state.canToggleSidebar) commands.push("toggleSidebar");
  if (matterBackTarget(state) !== null) commands.push("back");
  if (state.drawerRevealed) commands.push("paletteDismiss");
  if (state.onHome && state.canWalkChats && !state.textFocused) {
    commands.push("paletteNext", "palettePrevious");
  }
  return commands;
}

/**
 * The chat ↓ or ↑ opens, by the sidebar's order. With no chat open (or one the list doesn't show),
 * ↓ starts at the top and ↑ at the bottom; at either end nothing happens, as on the Mac.
 */
export function adjacentChatKey(
  keys: ReadonlyArray<string>,
  currentKey: string | null,
  direction: "next" | "previous",
): string | null {
  if (keys.length === 0) return null;
  const index = currentKey === null ? -1 : keys.indexOf(currentKey);
  if (index === -1) return direction === "next" ? keys[0]! : keys.at(-1)!;
  const target = direction === "next" ? index + 1 : index - 1;
  return keys[target] ?? null;
}

type AnyState = NavigationState | PartialState<NavigationState>;

/** The shown section's own stack, read from the root stack's state through the shell's. */
export function shownSectionStack(
  root: AnyState | undefined,
): { readonly key: string | undefined; readonly depth: number } | null {
  const main = root?.routes.find((route) => route.name === "Main");
  const shell = main?.state;
  if (!shell) return null;
  const section = shell.routes[shell.index ?? 0];
  const stack = section?.state;
  if (!stack) return null;
  return { key: stack.key, depth: stack.index ?? 0 };
}
