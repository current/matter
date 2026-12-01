import {
  blobSource,
  readFontFileInfo,
  type FontFileInfo,
} from "@t3tools/shared/matterDesign/fontFileInfo";

/** One face from the Local Font Access API (Chromium; the desktop window grants it). */
type LocalFontData = {
  readonly family: string;
  readonly style: string;
  blob: () => Promise<Blob>;
};
type LocalFontWindow = Window & { queryLocalFonts?: () => Promise<LocalFontData[]> };

let query: Promise<readonly LocalFontData[]> | null = null;
let families: readonly string[] = [];

export const localFontsSupported = () =>
  typeof window !== "undefined" &&
  typeof (window as LocalFontWindow).queryLocalFonts === "function";

/** Whether this session has read the list (so reading font files needs no prompt). */
export const localFontsLoaded = () => query !== null;

/** The families the last read found, so a reopened picker shows them at once. */
export const loadedLocalFontFamilies = () => families;

/**
 * This computer's fonts, read once per session. The first read may ask for permission, so call
 * it from a user action (opening the font picker); a refusal or no API is an empty list.
 */
export function loadLocalFonts(): Promise<readonly LocalFontData[]> {
  const queryLocalFonts = (window as LocalFontWindow).queryLocalFonts;
  if (typeof queryLocalFonts !== "function") return Promise.resolve([]);
  query ??= queryLocalFonts
    .call(window)
    .catch((): LocalFontData[] => [])
    .then((fonts) => {
      families = localFontFamilies(fonts);
      return fonts;
    });
  return query;
}

/** Family names, one per family, sorted. */
function localFontFamilies(fonts: readonly LocalFontData[]): string[] {
  const families = new Map<string, string>();
  for (const font of fonts) {
    const key = font.family.toLowerCase();
    if (font.family.trim() !== "" && !families.has(key)) families.set(key, font.family);
  }
  return [...families.values()].toSorted((a, b) => a.localeCompare(b));
}

async function permissionGranted(): Promise<boolean> {
  try {
    const status = await navigator.permissions.query({ name: "local-fonts" as PermissionName });
    return status.state === "granted";
  } catch {
    return false;
  }
}

const REGULAR = /^(?:regular|roman|book|normal|text)$/i;

/** A local family's features and axes, read from its regular face; never prompts. */
export async function localFontFileInfo(family: string): Promise<FontFileInfo | null> {
  if (!localFontsSupported() || (!localFontsLoaded() && !(await permissionGranted()))) return null;
  const wanted = family.toLowerCase();
  const faces = (await loadLocalFonts()).filter((font) => font.family.toLowerCase() === wanted);
  const face = faces.find((font) => REGULAR.test(font.style)) ?? faces[0];
  if (!face) return null;
  try {
    return await readFontFileInfo(blobSource(await face.blob()));
  } catch {
    return null;
  }
}
