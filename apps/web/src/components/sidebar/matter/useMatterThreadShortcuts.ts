import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  THREAD_JUMP_KEYBINDING_COMMANDS,
  type KeybindingCommand,
} from "@t3tools/contracts/keybindings";
import { useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "../../../commandPaletteBus";
import { shortcutLabelForCommand } from "../../../keybindings";
import { isModelPickerOpen } from "../../../modelPickerVisibility";
import { registerCommands, type CommandHandlers } from "../../../shortcuts/dispatcher";
import { threadShortcutContext, useThreadJumpHintsVisible } from "../../Sidebar.logic";
import { matterNavigationTarget } from "./matterThreadNavigation.logic";
import type { MatterThreadItem } from "./matterSidebar.logic";
import type { MatterSidebarModel } from "./useMatterSidebarModel";

const NAVIGATION_COMMANDS: ReadonlyArray<KeybindingCommand> = [
  "thread.previous",
  "thread.next",
  ...THREAD_JUMP_KEYBINDING_COMMANDS,
];

/**
 * Upstream's Thread Previous / Next and Jump 1–9 over the rows a Matter layout draws, in its order.
 * Returns each of the first nine rows' jump label while the jump modifier is held, else null.
 */
export function useMatterThreadShortcuts(
  model: Pick<
    MatterSidebarModel,
    "items" | "children" | "activeThreadKey" | "keybindings" | "actions"
  >,
  order: ReadonlyArray<MatterThreadItem>,
  standInKey: string | null,
): ReadonlyMap<string, string> | null {
  const isOpen = (item: MatterThreadItem) => item.key === model.activeThreadKey;
  const routeThreadRef: ScopedThreadRef | null =
    (model.items.find(isOpen) ?? model.children.find(isOpen))?.ref ?? null;
  const readContext = useEffectEvent(() => threadShortcutContext(routeThreadRef));
  const readKeybindings = useEffectEvent(() => model.keybindings);
  const navigate = useEffectEvent((command: KeybindingCommand) => {
    const targetKey = matterNavigationTarget(
      order.map((item) => item.key),
      command,
      { activeKey: model.activeThreadKey, standInKey },
    );
    const target = order.find((item) => item.key === targetKey);
    if (target === undefined) return false;
    model.actions.openThread(target);
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the thread navigation shortcuts with the keyboard dispatcher
  useEffect(() => {
    const commands: CommandHandlers = Object.fromEntries(
      NAVIGATION_COMMANDS.map((command) => [
        command,
        (event: KeyboardEvent) => {
          if (!navigate(command)) return false;
          event.preventDefault();
          event.stopPropagation();
        },
      ]),
    );
    return registerCommands(commands, {
      when: (event) =>
        !event.repeat &&
        !isCommandPaletteOpen() &&
        !isModelPickerOpen() &&
        !(event.target instanceof Element && event.target.closest("[data-keybinding-capture]")),
      context: () => readContext(),
      keybindings: () => readKeybindings(),
    });
  }, []);

  const showHints = useThreadJumpHintsVisible(model.keybindings, routeThreadRef);
  if (!showHints) return null;
  const labels = new Map<string, string>();
  for (const [index, command] of THREAD_JUMP_KEYBINDING_COMMANDS.entries()) {
    const item = order[index];
    if (item === undefined) break;
    const label = shortcutLabelForCommand(model.keybindings, command);
    if (label !== null) labels.set(item.key, label);
  }
  return labels;
}
