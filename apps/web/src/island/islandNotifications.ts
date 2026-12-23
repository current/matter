import { isMacPlatform } from "../lib/utils";
import { getIslandSettings, useIslandSettings } from "./islandSettingsStore";

function islandAvailable(): boolean {
  const bridge = window.desktopBridge;
  if (!bridge?.island) return false;
  const platform = bridge.getClientPlatform?.();
  return platform ? platform === "darwin" : isMacPlatform(navigator.platform);
}

/** Whether Matter Island announces threads, so a system banner would say the same thing twice. */
export function islandHandlesThreadBanners(): boolean {
  const { enabled, showNotifications } = getIslandSettings();
  return islandAvailable() && enabled && showNotifications;
}

export function useIslandHandlesThreadBanners(): boolean {
  const { enabled, showNotifications } = useIslandSettings();
  return islandAvailable() && enabled && showNotifications;
}
