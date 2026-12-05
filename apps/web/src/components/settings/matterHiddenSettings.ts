/** Settings for upstream's sidebar body, which only runs under tests now that Matter's layouts replace it. */
const MATTER_HIDDEN_SETTING_IDS: ReadonlySet<string> = new Set([
  "sidebar-row-layout",
  "working-shelf",
  "boring-sidebar",
  "boring-sidebar-multiline",
]);

/** Hidden from Settings and its search outside tests; the saved values still decode. */
export function isMatterHiddenSetting(id: string | undefined): boolean {
  return import.meta.env.MODE !== "test" && id !== undefined && MATTER_HIDDEN_SETTING_IDS.has(id);
}
