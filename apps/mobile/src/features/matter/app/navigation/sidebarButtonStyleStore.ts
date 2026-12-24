import { createDeviceChoice } from "../ui/deviceChoice";

export type SidebarButtonStyle = "sidebar" | "morph";

const buttonStyle = createDeviceChoice<SidebarButtonStyle>({
  fileName: "matter-sidebar-button.json",
  parse: (text) => (text !== null && JSON.parse(text) === "morph" ? "morph" : "sidebar"),
  serialize: (value) => JSON.stringify(value),
  fallback: "sidebar",
});

export const setSidebarButtonStyle = buttonStyle.set;
export const useSidebarButtonStyle = buttonStyle.useChoice;
