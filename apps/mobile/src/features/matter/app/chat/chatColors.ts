import { DynamicColorIOS } from "react-native";

/** The chat's ground: Sleeve's flat light grey, and black in dark mode, with cards a step lighter. */
export const CHAT_GROUND_RGB = { light: "244, 244, 244", dark: "0, 0, 0" } as const;
export const CHAT_GROUND = DynamicColorIOS({
  light: `rgb(${CHAT_GROUND_RGB.light})`,
  dark: `rgb(${CHAT_GROUND_RGB.dark})`,
});

/** A sent message: a step darker than the grey ground in light mode, a lifted grey in dark. */
export const BUBBLE_HEX = { light: "#E2E2E6", dark: "#262628" } as const;
export const BUBBLE_COLOR = DynamicColorIOS(BUBBLE_HEX);
