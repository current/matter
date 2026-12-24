import { MenuView, type MenuAction } from "@react-native-menu/menu";
import type { ComponentProps, ComponentType } from "react";
import { useColorScheme, type AccessibilityProps, type ViewProps } from "react-native";

import { menuTint } from "./tokens";

type AccessibleMenuViewProps = ComponentProps<typeof MenuView> &
  AccessibilityProps &
  Pick<ViewProps, "onAccessibilityAction" | "onAccessibilityTap">;

// The library forwards the accessibility props to its host view but leaves them out of its type.
const NativeMenuView = MenuView as ComponentType<AccessibleMenuViewProps>;

/** The native menu draws a symbol that has no colour clear, at every level of the menu. */
function withSymbolColors(actions: readonly MenuAction[], dark: boolean): MenuAction[] {
  return actions.map((action) => ({
    ...action,
    ...(action.image
      ? { imageColor: action.imageColor ?? menuTint(dark, action.attributes?.destructive) }
      : {}),
    ...(action.subactions ? { subactions: withSymbolColors(action.subactions, dark) } : {}),
  }));
}

/**
 * Every native menu goes through this one. It gives symbols the label's colour, or the system's
 * red on a destructive row, and its host carries the button VoiceOver reads: inside the menu's
 * own button a child's button role is lost.
 */
export function AccessibleMenuView(props: AccessibleMenuViewProps) {
  const scheme = useColorScheme();
  const dark = (props.themeVariant ?? scheme) === "dark";
  return <NativeMenuView {...props} actions={withSymbolColors(props.actions, dark)} />;
}
