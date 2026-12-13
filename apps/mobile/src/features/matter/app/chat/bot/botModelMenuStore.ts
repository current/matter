import type { MenuAction } from "@react-native-menu/menu";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

import type { AppBarMenuItem } from "../../../../../components/ui/AppBar.types";

/**
 * A bot chat's model and effort, which live in the bot's menu rather than as composer chips. The
 * composer owns them; the bar, a native header outside the chat's tree, reads them by thread key.
 */
export interface BotModelMenu {
  /** The model and effort, as the chip read ("Opus 5.5 High"). */
  readonly label: string;
  readonly actions: ReadonlyArray<MenuAction>;
  readonly onPick: (actionId: string) => void;
}

const menus = new Map<string, BotModelMenu>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useBotModelMenu(threadKey: string | null): BotModelMenu | null {
  return useSyncExternalStore(subscribe, () =>
    threadKey === null ? null : (menus.get(threadKey) ?? null),
  );
}

/**
 * Publishes the composer's model menu while it shows. The entry changes only when the label or
 * the choices do, never per keystroke, so the bar's UIMenu isn't rebuilt as the reader types.
 */
export function usePublishBotModelMenu(threadKey: string | null, menu: BotModelMenu | null) {
  const pick = useRef(menu?.onPick);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the published entry picking through the composer's latest handler without republishing it
  useLayoutEffect(() => {
    pick.current = menu?.onPick;
  });
  const signature = menu === null ? null : JSON.stringify([menu.label, menu.actions]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the composer's menu to the native bar, which renders outside the chat's tree
  useLayoutEffect(() => {
    if (threadKey === null || signature === null) return;
    const [label, actions] = JSON.parse(signature) as [string, ReadonlyArray<MenuAction>];
    menus.set(threadKey, { label, actions, onPick: (actionId) => pick.current?.(actionId) });
    emit();
    return () => {
      menus.delete(threadKey);
      emit();
    };
  }, [threadKey, signature]);
}

/** The menu's actions as the bar's items, each picked through the composer. */
export function botModelMenuItems(menu: BotModelMenu): ReadonlyArray<AppBarMenuItem> {
  const toItem = (action: MenuAction): AppBarMenuItem => {
    const id = action.id ?? action.title;
    return action.subactions !== undefined && action.subactions.length > 0
      ? {
          id,
          ...(action.title.length > 0 ? { title: action.title } : {}),
          ...(action.image ? { icon: action.image } : {}),
          ...(action.displayInline ? { inline: true } : {}),
          items: action.subactions.map(toItem),
        }
      : {
          id,
          title: action.title,
          ...(action.subtitle ? { subtitle: action.subtitle } : {}),
          ...(action.image ? { icon: action.image } : {}),
          ...(action.state === "on" ? { selected: true } : {}),
          ...(action.attributes?.disabled ? { disabled: true } : {}),
          onPress: () => menu.onPick(id),
        };
  };
  return menu.actions.map(toItem);
}
