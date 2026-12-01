/** Leaf module: routing helpers that load nothing of the canvas. */
export const MATTER_DESIGN_ADDON_ID = "matter-design";
export const MATTER_DESIGN_PATH = "/design";

export function isMatterDesignPage(pathname: string) {
  return pathname === MATTER_DESIGN_PATH || pathname.startsWith(`${MATTER_DESIGN_PATH}/`);
}
