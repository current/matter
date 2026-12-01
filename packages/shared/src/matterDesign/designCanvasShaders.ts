/**
 * Shader layers (`<matter-shader>`, drawn by the pinned Apache-2.0 `@paper-design/shaders`):
 * every type and param the package ships, with ranges from its uniform docs and its Default
 * preset's values. Server, renderer, inspector and code export all read this one catalog.
 */

export const DESIGN_SHADER_TAG = "matter-shader";
/** Attributes a shader layer keeps besides the common ones (style, id, data-*, aria). */
export const DESIGN_SHADER_ATTRIBUTES = new Set(["type", "params", "speed", "frame"]);
/** Speed multiplies animation time; negative plays backwards, 0 is a still. */
export const DESIGN_SHADER_SPEED = { min: -4, max: 4 } as const;
/** The animation time (ms) a still frame shows and an animation starts from. */
export const DESIGN_SHADER_FRAME = { min: 0, max: 10_000_000 } as const;
const MAX_PARAMS_LENGTH = 4000;

export type DesignShaderParamSpec =
  | { kind: "number"; min: number; max: number; default: number }
  | { kind: "color"; default: string }
  | { kind: "colors"; max: number; default: readonly string[] }
  | { kind: "enum"; options: readonly string[]; default: string }
  | { kind: "boolean"; default: boolean }
  /** A work image, as `matter-asset:ID`. */
  | { kind: "image" };
export type DesignShaderSpec = {
  /** Speed of the package's Default preset; 0 for still shaders and image filters. */
  speed: number;
  /** Params the shader takes besides the shared sizing ones. */
  params: Readonly<Record<string, DesignShaderParamSpec>>;
  /** The shared sizing params' defaults that differ per shader. */
  sizing: { fit: "none" | "contain" | "cover"; scale: number };
};
export type DesignShaderParamValue = number | string | boolean | readonly string[];
export type DesignShaderParams = Readonly<Record<string, DesignShaderParamValue>>;

const n = (min: number, max: number, value: number): DesignShaderParamSpec => ({
  kind: "number",
  min,
  max,
  default: value,
});
const c = (value: string): DesignShaderParamSpec => ({
  kind: "color",
  default: value.toLowerCase(),
});
const cs = (max: number, value: readonly string[]): DesignShaderParamSpec => ({
  kind: "colors",
  max,
  default: value.map((item) => item.toLowerCase()),
});
const e = (options: readonly string[], value: string): DesignShaderParamSpec => ({
  kind: "enum",
  options,
  default: value,
});
const b = (value: boolean): DesignShaderParamSpec => ({ kind: "boolean", default: value });
const img = (): DesignShaderParamSpec => ({ kind: "image" });
const shader = (
  fit: DesignShaderSpec["sizing"]["fit"],
  speed: number,
  scale: number,
  params: Record<string, DesignShaderParamSpec>,
): DesignShaderSpec => ({ speed, params, sizing: { fit, scale } });

/** Sizing params every shader takes (the package's ShaderSizingParams). */
export const DESIGN_SHADER_SIZING_PARAMS: Readonly<Record<string, DesignShaderParamSpec>> = {
  fit: e(["none", "contain", "cover"], "contain"),
  scale: n(0.01, 4, 1),
  rotation: n(0, 360, 0),
  offsetX: n(-1, 1, 0),
  offsetY: n(-1, 1, 0),
  originX: n(0, 1, 0.5),
  originY: n(0, 1, 0.5),
  worldWidth: n(0, 5000, 0),
  worldHeight: n(0, 5000, 0),
};

export const DESIGN_SHADERS = {
  "color-panels": shader("contain", 0.5, 0.8, {
    colors: cs(7, ["#ff9d00", "#fd4f30", "#809bff", "#6d2eff", "#333aff", "#f15cff", "#ffd557"]),
    colorBack: c("#000000"),
    angle1: n(-1, 1, 0),
    angle2: n(-1, 1, 0),
    length: n(0, 3, 1.1),
    edges: b(false),
    blur: n(0, 0.5, 0),
    fadeIn: n(0, 1, 1),
    fadeOut: n(0, 1, 0.3),
    gradient: n(0, 1, 0),
    density: n(0.25, 7, 3),
  }),
  dithering: shader("none", 1, 0.6, {
    colorBack: c("#000000"),
    colorFront: c("#00b2ff"),
    shape: e(["simplex", "warp", "dots", "wave", "ripple", "swirl", "sphere"], "sphere"),
    type: e(["random", "2x2", "4x4", "8x8"], "4x4"),
    size: n(0.5, 20, 2),
  }),
  "dot-grid": shader("none", 0, 1, {
    colorBack: c("#000000"),
    colorFill: c("#ffffff"),
    colorStroke: c("#ffaa00"),
    size: n(1, 100, 2),
    gapX: n(2, 500, 32),
    gapY: n(2, 500, 32),
    strokeWidth: n(0, 50, 0),
    sizeRange: n(0, 1, 0),
    opacityRange: n(0, 1, 0),
    shape: e(["circle", "diamond", "square", "triangle"], "circle"),
  }),
  "dot-orbit": shader("none", 1.5, 1, {
    colorBack: c("#000000"),
    colors: cs(10, ["#ffc96b", "#ff6200", "#ff2f00", "#421100", "#1a0000"]),
    size: n(0, 1, 1),
    sizeRange: n(0, 1, 0),
    spreading: n(0, 1, 1),
    stepsPerColor: n(1, 4, 4),
  }),
  "fluted-glass": shader("cover", 0, 1, {
    colorBack: c("#00000000"),
    colorShadow: c("#000000"),
    colorHighlight: c("#ffffff"),
    shadows: n(0, 1, 0.25),
    size: n(0, 1, 0.5),
    angle: n(0, 180, 0),
    distortionShape: e(["prism", "lens", "contour", "cascade", "flat"], "prism"),
    highlights: n(0, 1, 0.1),
    shape: e(["lines", "linesIrregular", "wave", "zigzag", "pattern"], "lines"),
    distortion: n(0, 1, 0.5),
    shift: n(-1, 1, 0),
    blur: n(0, 1, 0),
    edges: n(0, 1, 0.25),
    stretch: n(0, 1, 0),
    margin: n(0, 1, 0),
    marginLeft: n(0, 1, 0),
    marginRight: n(0, 1, 0),
    marginTop: n(0, 1, 0),
    marginBottom: n(0, 1, 0),
    grainMixer: n(0, 1, 0),
    grainOverlay: n(0, 1, 0),
    image: img(),
  }),
  "gem-smoke": shader("contain", 1, 0.6, {
    colorBack: c("#f0efea"),
    colorInner: c("#fafaf5"),
    colors: cs(6, ["#333333", "#e7e6df"]),
    outerGlow: n(0, 1, 0.55),
    innerGlow: n(0, 1, 1),
    innerDistortion: n(0, 1, 0.8),
    outerDistortion: n(0, 1, 0.6),
    offset: n(-1, 1, 0),
    angle: n(0, 360, 0),
    size: n(0, 1, 0.8),
    shape: e(["none", "circle", "daisy", "diamond", "metaballs"], "diamond"),
    image: img(),
  }),
  "god-rays": shader("contain", 0.75, 1, {
    colorBack: c("#000000"),
    colorBloom: c("#0000ff"),
    colors: cs(5, ["#a600ff6e", "#6200fff0", "#ffffff", "#33fff5"]),
    density: n(0, 1, 0.3),
    spotty: n(0, 1, 0.3),
    midIntensity: n(0, 1, 0.4),
    midSize: n(0, 1, 0.2),
    intensity: n(0, 1, 0.8),
    bloom: n(0, 1, 0.4),
  }),
  "grain-gradient": shader("contain", 1, 1, {
    colorBack: c("#000000"),
    colors: cs(7, ["#7300ff", "#eba8ff", "#00bfff", "#2a00ff"]),
    softness: n(0, 1, 0.5),
    intensity: n(0, 1, 0.5),
    noise: n(0, 1, 0.25),
    shape: e(["wave", "dots", "truchet", "corners", "ripple", "blob", "sphere"], "corners"),
  }),
  "halftone-cmyk": shader("cover", 0, 1, {
    colorBack: c("#fbfaf5"),
    colorC: c("#00b4ff"),
    colorM: c("#fc519f"),
    colorY: c("#ffd800"),
    colorK: c("#231f20"),
    size: n(0, 1, 0.2),
    contrast: n(0, 2, 1),
    softness: n(0, 1, 1),
    grainSize: n(0, 1, 0.5),
    grainMixer: n(0, 1, 0),
    grainOverlay: n(0, 1, 0),
    gridNoise: n(0, 1, 0.2),
    floodC: n(0, 1, 0.15),
    floodM: n(0, 1, 0),
    floodY: n(0, 1, 0),
    floodK: n(0, 1, 0),
    gainC: n(-1, 1, 0.3),
    gainM: n(-1, 1, 0),
    gainY: n(-1, 1, 0.2),
    gainK: n(-1, 1, 0),
    type: e(["dots", "ink", "sharp"], "ink"),
    image: img(),
  }),
  "halftone-dots": shader("cover", 0, 1, {
    colorBack: c("#f2f1e8"),
    colorFront: c("#2b2b2b"),
    size: n(0, 1, 0.5),
    radius: n(0, 2, 1.25),
    contrast: n(0, 1, 0.4),
    originalColors: b(false),
    inverted: b(false),
    grainMixer: n(0, 1, 0.2),
    grainOverlay: n(0, 1, 0.2),
    grainSize: n(0, 1, 0.5),
    grid: e(["square", "hex"], "hex"),
    type: e(["classic", "gooey", "holes", "soft"], "gooey"),
    image: img(),
  }),
  heatmap: shader("contain", 1, 0.75, {
    contour: n(0, 1, 0.5),
    angle: n(0, 360, 0),
    noise: n(0, 1, 0),
    innerGlow: n(0, 1, 0.5),
    outerGlow: n(0, 1, 0.5),
    colorBack: c("#000000"),
    colors: cs(10, ["#11206a", "#1f3ba2", "#2f63e7", "#6bd7ff", "#ffe679", "#ff991e", "#ff4c00"]),
    image: img(),
  }),
  "image-dithering": shader("cover", 0, 1, {
    colorFront: c("#94ffaf"),
    colorBack: c("#000c38"),
    colorHighlight: c("#eaff94"),
    type: e(["random", "2x2", "4x4", "8x8"], "8x8"),
    size: n(0.5, 20, 2),
    colorSteps: n(1, 7, 2),
    originalColors: b(false),
    inverted: b(false),
    image: img(),
  }),
  "lens-distortion": shader("contain", 0, 1, {
    spread: n(0, 1, 0.6),
    bias: n(-1, 1, 1),
    angle: n(0, 360, 0),
    perspective: n(0, 1, 0.1),
    count: n(2, 50, 35),
    dispersion: n(0, 1, 1),
    dispersionShift: n(-1, 1, 0),
    dispersionColor: n(0, 1, 0.6),
    focusCenter: n(0, 1, 0.8),
    focusEdges: n(0, 1, 1),
    swirl: n(-1, 1, 0.35),
    noise: n(0, 1, 0),
    noiseFrequency: n(0, 1, 0.25),
    noiseOffset: n(0, 1, 0),
    lensBulge: n(-1, 1, 0),
    lensCircle: n(0, 1, 0),
    grainMixer: n(0, 1, 0),
    grainOverlay: n(0, 1, 0),
    imageX: n(-1, 1, 0),
    imageY: n(-1, 1, 0),
    image: img(),
  }),
  "liquid-metal": shader("contain", 1, 0.6, {
    colorBack: c("#AAAAAC"),
    colorTint: c("#ffffff"),
    distortion: n(0, 1, 0.07),
    repetition: n(1, 10, 2),
    shiftRed: n(-1, 1, 0.3),
    shiftBlue: n(-1, 1, 0.3),
    contour: n(0, 1, 0.4),
    softness: n(0, 1, 0.1),
    angle: n(0, 360, 70),
    shape: e(["none", "circle", "daisy", "diamond", "metaballs"], "diamond"),
    image: img(),
  }),
  "mesh-gradient": shader("contain", 1, 1, {
    colors: cs(10, ["#e0eaff", "#241d9a", "#f75092", "#9f50d3"]),
    distortion: n(0, 1, 0.8),
    swirl: n(0, 1, 0.1),
    grainMixer: n(0, 1, 0),
    grainOverlay: n(0, 1, 0),
  }),
  metaballs: shader("contain", 1, 1, {
    colorBack: c("#000000"),
    colors: cs(8, ["#6e33cc", "#ff5500", "#ffc105", "#ffc800", "#f585ff"]),
    count: n(1, 20, 10),
    size: n(0, 1, 0.83),
  }),
  "neuro-noise": shader("none", 1, 1, {
    colorFront: c("#ffffff"),
    colorMid: c("#47a6ff"),
    colorBack: c("#000000"),
    brightness: n(0, 1, 0.05),
    contrast: n(0, 1, 0.3),
  }),
  "paper-texture": shader("contain", 0, 0.9, {
    colorBack: c("#d3d2ab"),
    colorPaper: c("#ffffff"),
    colorShadow: c("#cccccc"),
    blending: n(0, 1, 1),
    distortion: n(-1, 1, 0.75),
    clip: b(false),
    angle: n(0, 360, 300),
    seed: n(0, 1000, 4),
    roughness: n(0, 1, 0.4),
    roughnessSize: n(0, 1, 0.5),
    roughnessRows: n(0, 1, 0),
    fiber: n(0, 1, 0.4),
    fiberSize: n(0, 1, 0.5),
    folds: n(0, 1, 0.5),
    foldSizeX: n(0, 1, 1),
    foldSizeY: n(0, 1, 1),
    foldOffsetX: n(0, 1, 0),
    foldOffsetY: n(0, 1, 0),
    wrinkles: n(0, 1, 1),
    wrinkleSize: n(0, 1, 0.65),
    crumples: n(0, 1, 0),
    crumpleCount: n(2, 15, 6),
    drops: n(0, 1, 0.4),
    image: img(),
  }),
  "perlin-noise": shader("none", 0.5, 1, {
    colorBack: c("#632ad5"),
    colorFront: c("#fccff7"),
    proportion: n(0, 1, 0.35),
    softness: n(0, 1, 0.1),
    octaveCount: n(1, 8, 1),
    persistence: n(0.3, 1, 1),
    lacunarity: n(1.5, 10, 1.5),
  }),
  "pulsing-border": shader("contain", 1, 0.6, {
    colorBack: c("#000000"),
    colors: cs(5, ["#0dc1fd", "#d915ef", "#ff3f2ecc"]),
    roundness: n(0, 1, 0.25),
    thickness: n(0, 1, 0.1),
    margin: n(0, 1, 0),
    marginLeft: n(0, 1, 0),
    marginRight: n(0, 1, 0),
    marginTop: n(0, 1, 0),
    marginBottom: n(0, 1, 0),
    aspectRatio: e(["auto", "square"], "auto"),
    softness: n(0, 1, 0.75),
    intensity: n(0, 1, 0.2),
    bloom: n(0, 1, 0.25),
    spots: n(1, 4, 4),
    spotSize: n(0, 1, 0.5),
    pulse: n(0, 1, 0.25),
    smoke: n(0, 1, 0.3),
    smokeSize: n(0, 1, 0.6),
  }),
  "simplex-noise": shader("none", 0.5, 0.6, {
    colors: cs(10, ["#4449CF", "#FFD1E0", "#F94446", "#FFD36B", "#FFFFFF"]),
    stepsPerColor: n(1, 10, 2),
    softness: n(0, 1, 0),
  }),
  "smoke-ring": shader("contain", 0.5, 0.8, {
    colorBack: c("#000000"),
    colors: cs(10, ["#ffffff"]),
    noiseScale: n(0.01, 5, 3),
    noiseIterations: n(1, 8, 8),
    radius: n(0, 1, 0.25),
    thickness: n(0.01, 1, 0.65),
    innerShape: n(0, 4, 0.7),
  }),
  spiral: shader("none", 1, 1, {
    colorBack: c("#001429"),
    colorFront: c("#79D1FF"),
    density: n(0, 1, 1),
    distortion: n(0, 1, 0),
    strokeWidth: n(0, 1, 0.5),
    strokeTaper: n(0, 1, 0),
    strokeCap: n(0, 1, 0),
    noise: n(0, 1, 0),
    noiseFrequency: n(0, 1, 0),
    softness: n(0, 1, 0),
  }),
  "static-mesh-gradient": shader("contain", 0, 1, {
    colors: cs(10, ["#ffad0a", "#6200ff", "#e2a3ff", "#ff99fd"]),
    positions: n(0, 100, 2),
    waveX: n(0, 1, 1),
    waveXShift: n(0, 1, 0.6),
    waveY: n(0, 1, 1),
    waveYShift: n(0, 1, 0.21),
    mixing: n(0, 1, 0.93),
    grainMixer: n(0, 1, 0),
    grainOverlay: n(0, 1, 0),
  }),
  "static-radial-gradient": shader("contain", 0, 1, {
    colorBack: c("#000000"),
    colors: cs(10, ["#00bbff", "#00ffe1", "#ffffff"]),
    radius: n(0, 3, 0.8),
    focalDistance: n(0, 3, 0.99),
    focalAngle: n(0, 360, 0),
    falloff: n(-1, 1, 0.24),
    mixing: n(0, 1, 0.5),
    distortion: n(0, 1, 0),
    distortionShift: n(-1, 1, 0),
    distortionFreq: n(0, 20, 12),
    grainMixer: n(0, 1, 0),
    grainOverlay: n(0, 1, 0),
  }),
  swirl: shader("contain", 0.32, 1, {
    colorBack: c("#330000"),
    colors: cs(10, ["#ffd1d1", "#ff8a8a", "#660000"]),
    bandCount: n(0, 15, 4),
    twist: n(0, 1, 0.1),
    center: n(0, 1, 0.2),
    proportion: n(0, 1, 0.5),
    softness: n(0, 1, 0),
    noiseFrequency: n(0, 1, 0.4),
    noise: n(0, 1, 0.2),
  }),
  voronoi: shader("none", 0.5, 0.5, {
    colors: cs(5, ["#ff8247", "#ffe53d"]),
    stepsPerColor: n(1, 3, 3),
    colorGlow: c("#ffffff"),
    colorGap: c("#2e0000"),
    distortion: n(0, 0.5, 0.4),
    gap: n(0, 0.1, 0.04),
    glow: n(0, 1, 0),
  }),
  warp: shader("none", 1, 1, {
    colors: cs(10, ["#121212", "#9470ff", "#121212", "#8838ff"]),
    proportion: n(0, 1, 0.45),
    softness: n(0, 1, 1),
    distortion: n(0, 1, 0.25),
    swirl: n(0, 1, 0.8),
    swirlIterations: n(2, 20, 10),
    shapeScale: n(0, 1, 0.1),
    shape: e(["checks", "stripes", "edge"], "checks"),
  }),
  water: shader("contain", 1, 0.8, {
    colorBack: c("#909090"),
    colorHighlight: c("#ffffff"),
    highlights: n(0, 1, 0.07),
    layering: n(0, 1, 0.5),
    edges: n(0, 1, 0.8),
    waves: n(0, 1, 0.3),
    caustic: n(0, 1, 0.1),
    size: n(0.01, 7, 1),
    image: img(),
  }),
  waves: shader("none", 0, 0.6, {
    colorFront: c("#ffbb00"),
    colorBack: c("#000000"),
    shape: n(0, 3, 0),
    frequency: n(0, 2, 0.5),
    amplitude: n(0, 1, 0.5),
    spacing: n(0, 2, 1.2),
    proportion: n(0, 1, 0.1),
    softness: n(0, 1, 0),
  }),
} as const satisfies Record<string, DesignShaderSpec>;

export type DesignShaderType = keyof typeof DESIGN_SHADERS;
export const DESIGN_SHADER_TYPES = Object.keys(DESIGN_SHADERS) as DesignShaderType[];
/** Shaders that filter or mask an image (`image` param): without one most draw nothing useful. */
export const DESIGN_IMAGE_SHADER_TYPES: ReadonlySet<DesignShaderType> = new Set(
  DESIGN_SHADER_TYPES.filter((type) => "image" in DESIGN_SHADERS[type].params),
);

/** Image filters: they draw nothing useful until `image` names a work image. */
export const DESIGN_IMAGE_FILTER_TYPES: ReadonlySet<DesignShaderType> = new Set([
  "fluted-glass",
  "halftone-cmyk",
  "halftone-dots",
  "heatmap",
  "image-dithering",
  "lens-distortion",
]);

export const isDesignShaderType = (value: unknown): value is DesignShaderType =>
  typeof value === "string" && Object.hasOwn(DESIGN_SHADERS, value);

/** "mesh-gradient" → "Mesh gradient"; acronyms stay capitalized ("Halftone CMYK"). */
export const designShaderLabel = (type: string) =>
  (type.charAt(0).toUpperCase() + type.slice(1).replaceAll("-", " ")).replace(/\bcmyk\b/g, "CMYK");
/** "mesh-gradient" → "MeshGradient", the package's React component. */
export const designShaderComponentName = (type: string) =>
  type.replace(/(?:^|-)([a-z])/g, (_, letter: string) => letter.toUpperCase());

/** Every param a shader takes, its own first, then sizing (with the shader's sizing defaults). */
export function designShaderParamSpecs(
  type: DesignShaderType,
): ReadonlyArray<[name: string, spec: DesignShaderParamSpec]> {
  const shaderSpec: DesignShaderSpec = DESIGN_SHADERS[type];
  const sizing = Object.entries(DESIGN_SHADER_SIZING_PARAMS).map(
    ([name, spec]): [string, DesignShaderParamSpec] =>
      name === "fit" && spec.kind === "enum"
        ? [name, { ...spec, default: shaderSpec.sizing.fit }]
        : name === "scale" && spec.kind === "number"
          ? [name, { ...spec, default: shaderSpec.sizing.scale }]
          : [name, spec],
  );
  return [...Object.entries(shaderSpec.params), ...sizing];
}

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNCTION = /^(rgba?|hsla?)\(\s*([^)]*)\)$/i;
const byte = (value: number) =>
  Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, "0");

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = (((h % 360) + 360) % 360) / 360;
  const sat = Math.min(1, Math.max(0, s));
  const light = Math.min(1, Math.max(0, l));
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const channel = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [channel(hue + 1 / 3) * 255, channel(hue) * 255, channel(hue - 1 / 3) * 255];
}

/**
 * A shader colour as the package reads it, canonical: `#rrggbb`, or `#rrggbbaa` when not
 * opaque. Takes hex, `rgb()/rgba()` and `hsl()/hsla()` (comma or space separated, alpha as a
 * number or percentage) and `transparent`; anything else (names, `var()`) is null.
 */
export function parseDesignShaderColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  if (text === "transparent") return "#00000000";
  if (HEX.test(text)) {
    const digits = text.slice(1);
    const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join("") : digits;
    return full.length === 8 && full.endsWith("ff") ? `#${full.slice(0, 6)}` : `#${full}`;
  }
  const match = FUNCTION.exec(text);
  if (!match) return null;
  const parts = match[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length !== 3 && parts.length !== 4) return null;
  const number = (part: string, scale: number) => {
    const percent = part.endsWith("%");
    const parsed = Number(percent ? part.slice(0, -1) : part.replace(/deg$/, ""));
    if (!Number.isFinite(parsed)) return null;
    return percent ? (parsed / 100) * scale : parsed;
  };
  const alpha = parts[3] === undefined ? 1 : number(parts[3], 1);
  if (alpha === null) return null;
  let rgb: [number, number, number];
  if (match[1]!.startsWith("rgb")) {
    const channels = parts.slice(0, 3).map((part) => number(part, 255));
    if (channels.some((channel) => channel === null)) return null;
    rgb = channels as [number, number, number];
  } else {
    const h = number(parts[0]!, 360);
    const s = number(parts[1]!, 1);
    const l = number(parts[2]!, 1);
    if (
      h === null ||
      s === null ||
      l === null ||
      !parts[1]!.endsWith("%") ||
      !parts[2]!.endsWith("%")
    )
      return null;
    rgb = hslToRgb(h, s, l);
  }
  const hex = `#${rgb.map(byte).join("")}`;
  const a = Math.min(1, Math.max(0, alpha));
  return a >= 1 ? hex : `${hex}${byte(a * 255)}`;
}

const ASSET_REFERENCE = /^matter-asset:[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const round = (value: number) => Math.round(value * 10_000) / 10_000;

export type NormalizedDesignShaderParams = {
  params: Record<string, DesignShaderParamValue>;
  /** One line per param left out or changed (clamped, trimmed), for an agent's `dropped`. */
  dropped: string[];
};

/**
 * A shader's params checked against its catalog entry: unknown names and unreadable values are
 * dropped, numbers clamped to their range, colours made canonical, colour lists trimmed to the
 * shader's maximum. Values are kept in catalog order, so equal params serialize equally.
 */
export function normalizeDesignShaderParams(
  type: DesignShaderType,
  raw: unknown,
): NormalizedDesignShaderParams {
  const dropped: string[] = [];
  if (raw === undefined || raw === null) return { params: {}, dropped };
  if (typeof raw !== "object" || Array.isArray(raw))
    return { params: {}, dropped: ["Dropped shader params: not a JSON object"] };
  const input = raw as Record<string, unknown>;
  const specs = new Map(designShaderParamSpecs(type));
  for (const name of Object.keys(input))
    if (!specs.has(name))
      dropped.push(`Dropped shader param ${name}: ${designShaderLabel(type)} has no such param`);
  const params: Record<string, DesignShaderParamValue> = {};
  for (const [name, spec] of specs) {
    if (!Object.hasOwn(input, name)) continue;
    const value = input[name];
    const refuse = (why: string) => dropped.push(`Dropped shader param ${name}: ${why}`);
    switch (spec.kind) {
      case "number": {
        if (typeof value !== "number" || !Number.isFinite(value)) {
          refuse(`expected a number from ${spec.min} to ${spec.max}`);
          break;
        }
        const clamped = round(Math.min(spec.max, Math.max(spec.min, value)));
        if (clamped !== round(value))
          dropped.push(`Clamped shader param ${name} to ${clamped} (${spec.min} to ${spec.max})`);
        params[name] = clamped;
        break;
      }
      case "color": {
        const color = parseDesignShaderColor(value);
        if (color) params[name] = color;
        else refuse("expected a hex, rgb() or hsl() colour");
        break;
      }
      case "colors": {
        if (!Array.isArray(value)) {
          refuse("expected a list of colours");
          break;
        }
        const colors = value.flatMap((item) => {
          const color = parseDesignShaderColor(item);
          return color ? [color] : [];
        });
        if (colors.length < value.length)
          dropped.push(`Dropped ${value.length - colors.length} unreadable colour(s) in ${name}`);
        if (colors.length > spec.max)
          dropped.push(`Kept the first ${spec.max} colours of ${name} (the shader's maximum)`);
        if (colors.length === 0) refuse("needs at least one colour");
        else params[name] = colors.slice(0, spec.max);
        break;
      }
      case "enum":
        if (typeof value === "string" && spec.options.includes(value)) params[name] = value;
        else refuse(`expected one of ${spec.options.join(", ")}`);
        break;
      case "boolean":
        if (typeof value === "boolean") params[name] = value;
        else refuse("expected true or false");
        break;
      case "image":
        if (typeof value === "string" && ASSET_REFERENCE.test(value)) params[name] = value;
        else refuse("expected matter-asset:ID (import images with design_import_asset)");
        break;
    }
  }
  return { params, dropped };
}

/** A shader's params with every default filled in, as the renderer hands them to the package. */
export function resolveDesignShaderParams(
  type: DesignShaderType,
  params: DesignShaderParams,
): Record<string, DesignShaderParamValue> {
  const resolved: Record<string, DesignShaderParamValue> = {};
  for (const [name, spec] of designShaderParamSpecs(type)) {
    if (Object.hasOwn(params, name)) resolved[name] = params[name]!;
    else if (spec.kind !== "image") resolved[name] = spec.default;
  }
  return resolved;
}

/** Parses a stored `params` attribute; a value that is not a JSON object reads as {}. */
function readDesignShaderParams(
  type: DesignShaderType,
  attribute: string | undefined,
): Record<string, DesignShaderParamValue> {
  if (!attribute) return {};
  try {
    return normalizeDesignShaderParams(type, JSON.parse(attribute)).params;
  } catch {
    return {};
  }
}

export const serializeDesignShaderParams = (params: DesignShaderParams) => JSON.stringify(params);

/** A stored `speed` or `frame`, clamped to its range; absent or unreadable is null. */
function readDesignShaderNumber(
  attribute: string | undefined,
  range: { min: number; max: number },
): number | null {
  if (attribute === undefined || attribute.trim() === "") return null;
  const value = Number(attribute);
  return Number.isFinite(value) ? round(Math.min(range.max, Math.max(range.min, value))) : null;
}

/** The shader a layer draws, read from its attributes; null when its type is unknown. */
export type DesignShaderLayer = {
  type: DesignShaderType;
  params: Record<string, DesignShaderParamValue>;
  speed: number;
  frame: number;
};
export function readDesignShaderLayer(
  attributes: Readonly<Record<string, string>>,
): DesignShaderLayer | null {
  const type = attributes.type;
  if (!isDesignShaderType(type)) return null;
  return {
    type,
    params: readDesignShaderParams(type, attributes.params),
    speed:
      readDesignShaderNumber(attributes.speed, DESIGN_SHADER_SPEED) ?? DESIGN_SHADERS[type].speed,
    frame: readDesignShaderNumber(attributes.frame, DESIGN_SHADER_FRAME) ?? 0,
  };
}

/**
 * Whether a stored shader attribute is exactly valid: a known type, numbers in range, params a
 * JSON object the catalog accepts unchanged. Imports normalize first; this guards everything else.
 */
export function isDesignShaderAttributeAllowed(name: string, value: string): boolean {
  switch (name) {
    case "type":
      return isDesignShaderType(value);
    case "speed":
    case "frame": {
      const range = name === "speed" ? DESIGN_SHADER_SPEED : DESIGN_SHADER_FRAME;
      const number = Number(value);
      return (
        value.trim() !== "" && Number.isFinite(number) && number >= range.min && number <= range.max
      );
    }
    case "params":
      return value.length <= MAX_PARAMS_LENGTH && isJsonObject(value);
    default:
      return false;
  }
}

/** Params are checked against the layer's type by `designShaderParamsProblem`. */
function isJsonObject(value: string): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return false;
  }
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
}

/**
 * Why a shader layer's stored params are refused, or null: they must be exactly what the
 * catalog makes of them (canonical, nothing dropped or clamped), as imports and the inspector write.
 */
export function designShaderParamsProblem(type: string, value: string | undefined): string | null {
  if (!isDesignShaderType(type)) return `Unknown shader type "${type}".`;
  if (value === undefined) return null;
  if (value.length > MAX_PARAMS_LENGTH) return "Shader params are too long.";
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return "Shader params are not valid JSON.";
  }
  const { params, dropped } = normalizeDesignShaderParams(type, parsed);
  if (dropped.length > 0) return `Invalid shader params: ${dropped[0]}.`;
  return serializeDesignShaderParams(params) === value
    ? null
    : "Shader params are not in canonical form (catalog order, lowercase hex colours).";
}
