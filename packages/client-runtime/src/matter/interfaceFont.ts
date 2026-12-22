// The iOS app's Interface Font faces. No imports: `matter/mobile-config.ts` reads the font files
// from here when it builds the app.

/** The desktop's UI font key and ids, so both apps name the choice the same way. */
export const INTERFACE_FONT_STORAGE_KEY = "mattr:ui-font:v1";

export type InterfaceFontId = "system" | "geist" | "inter" | "ibm-plex-sans" | "figtree";
type FaceWeight = 400 | 500 | 600 | 700;

interface BundledFace {
  readonly postScriptName: string;
  readonly file: string;
}

export interface InterfaceFontDefinition {
  readonly id: InterfaceFontId;
  readonly name: string;
  /** Static files per weight; iOS can't pick weights from a variable font by `fontWeight`. */
  readonly faces: Readonly<Record<FaceWeight, BundledFace>> | null;
}

function googleFont(pkg: string, prefix: string, postScript: string) {
  const face = (weight: FaceWeight, style: string): BundledFace => ({
    postScriptName: `${postScript}-${style}`,
    file: `@expo-google-fonts/${pkg}/${weight}${style}/${prefix}_${weight}${style}.ttf`,
  });
  return {
    400: face(400, "Regular"),
    500: face(500, "Medium"),
    600: face(600, "SemiBold"),
    700: face(700, "Bold"),
  };
}

// Open (OFL) faces from the desktop's UI font list; licensed desktop faces have no stand-in here.
export const INTERFACE_FONTS: readonly InterfaceFontDefinition[] = [
  { id: "system", name: "SF Pro", faces: null },
  { id: "geist", name: "Geist", faces: googleFont("geist", "Geist", "Geist") },
  { id: "inter", name: "Inter", faces: googleFont("inter", "Inter", "Inter") },
  {
    id: "ibm-plex-sans",
    name: "IBM Plex Sans",
    faces: googleFont("ibm-plex-sans", "IBMPlexSans", "IBMPlexSans"),
  },
  { id: "figtree", name: "Figtree", faces: googleFont("figtree", "Figtree", "Figtree") },
];

export const DEFAULT_INTERFACE_FONT: InterfaceFontId = "geist";

const FONTS_BY_ID = new Map(INTERFACE_FONTS.map((font) => [font.id, font]));

function interfaceFontDefinition(id: InterfaceFontId): InterfaceFontDefinition {
  return FONTS_BY_ID.get(id) ?? INTERFACE_FONTS[0]!;
}

export function parseStoredInterfaceFont(raw: string | null): InterfaceFontId {
  if (raw === null) return DEFAULT_INTERFACE_FONT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object") return DEFAULT_INTERFACE_FONT;
    const value = (parsed as Record<string, unknown>)[INTERFACE_FONT_STORAGE_KEY];
    return typeof value === "string" && FONTS_BY_ID.has(value as InterfaceFontId)
      ? (value as InterfaceFontId)
      : DEFAULT_INTERFACE_FONT;
  } catch {
    return DEFAULT_INTERFACE_FONT;
  }
}

const NAMED_WEIGHTS: Readonly<Record<string, number>> = {
  ultralight: 100,
  thin: 200,
  light: 300,
  normal: 400,
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  condensedBold: 700,
  heavy: 800,
  black: 900,
};

function bundledWeight(weight: string | number | undefined): FaceWeight {
  const numeric =
    typeof weight === "number" ? weight : (NAMED_WEIGHTS[weight ?? "normal"] ?? Number(weight));
  if (!Number.isFinite(numeric) || numeric < 450) return 400;
  if (numeric < 550) return 500;
  if (numeric < 650) return 600;
  return 700;
}

/**
 * The bundled face for a text weight, or undefined for the system font. Each weight names its own
 * file, so a weight between two files never falls back to a synthesized or system face.
 */
export function interfaceFontFamily(
  id: InterfaceFontId,
  weight?: string | number,
): string | undefined {
  return interfaceFontDefinition(id).faces?.[bundledWeight(weight)].postScriptName;
}

/** React Native's name for the iOS system font. */
const SYSTEM_FAMILY = "System";

/** Families for views that take one name per weight (the markdown view, the composer). */
export function interfaceFontFamilies(id: InterfaceFontId): {
  readonly regular: string;
  readonly semibold: string;
  readonly bold: string;
} {
  return {
    regular: interfaceFontFamily(id) ?? SYSTEM_FAMILY,
    semibold: interfaceFontFamily(id, 600) ?? SYSTEM_FAMILY,
    bold: interfaceFontFamily(id, 700) ?? SYSTEM_FAMILY,
  };
}

/** Every file the iOS build embeds. */
export function interfaceFontFiles(): string[] {
  return INTERFACE_FONTS.flatMap((font) =>
    font.faces === null ? [] : Object.values(font.faces).map((face) => face.file),
  );
}
