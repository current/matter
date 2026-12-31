import type { SystemPermission } from "@t3tools/contracts/ipc";

const pane = (anchor: string) =>
  `x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?${anchor}`;

export const MAC_PERMISSION_SETTINGS_URLS: Record<SystemPermission, string> = {
  accessibility: pane("Privacy_Accessibility"),
  microphone: pane("Privacy_Microphone"),
  "screen-recording": pane("Privacy_ScreenCapture"),
  "full-disk-access": pane("Privacy_AllFiles"),
  "input-monitoring": pane("Privacy_ListenEvent"),
};
