/** Settings for upstream UI replaced or overridden by Matter (still decoded if saved). */
const MATTER_HIDDEN_SETTING_IDS: ReadonlySet<string> = new Set([
  "sidebar-row-layout",
  "working-shelf",
  "boring-sidebar",
  "boring-sidebar-multiline",
  "setting-glass-opacity",
  "panel-animations",
  "thread-group-tint",
]);

/** Hidden from Settings and its search outside tests; the saved values still decode. */
export function isMatterHiddenSetting(id: string | undefined): boolean {
  return import.meta.env.MODE !== "test" && id !== undefined && MATTER_HIDDEN_SETTING_IDS.has(id);
}
