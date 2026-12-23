import { isMacPlatform } from "../lib/utils";
import { getIslandSettings, useIslandSettings } from "./islandSettingsStore";

export function isMacDesktopIslandAvailable(): boolean {
  const bridge = window.desktopBridge;
  if (!bridge?.island) return false;
  const platform = bridge.getClientPlatform?.();
  return platform ? platform === "darwin" : isMacPlatform(navigator.platform);
}

/**
 * True only on macOS Desktop when Island is on and showing notch alerts.
 * Thread OS banners defer to Island then, while the Dock badge still updates.
 */
export function islandHandlesThreadBanners(): boolean {
  if (!isMacDesktopIslandAvailable()) return false;
  const island = getIslandSettings();
  return island.enabled && island.showNotifications;
}

export function useIslandHandlesThreadBanners(): boolean {
  const island = useIslandSettings();
  return isMacDesktopIslandAvailable() && island.enabled && island.showNotifications;
}
