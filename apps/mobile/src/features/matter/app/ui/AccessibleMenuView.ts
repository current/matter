import { MenuView } from "@react-native-menu/menu";
import type { ComponentProps, ComponentType } from "react";
import type { AccessibilityProps, ViewProps } from "react-native";

/**
 * The native menu whose host carries the button VoiceOver reads: inside the menu's own button a
 * child's button role is lost. The library forwards these props to its host view but leaves them
 * out of its type.
 */
export const AccessibleMenuView = MenuView as ComponentType<
  ComponentProps<typeof MenuView> &
    AccessibilityProps &
    Pick<ViewProps, "onAccessibilityAction" | "onAccessibilityTap">
>;
