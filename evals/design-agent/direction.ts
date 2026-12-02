/**
 * Graders for whether a design follows where its look should come from: the user's direction,
 * the canvas it joins, or (on a vague prompt) anything but the same few defaults every time.
 * Plain logic over what the agent wrote, like `grade.ts`.
 */
import {
  accentUses,
  colorsIn,
  briefText,
  calls,
  type Check,
  checkBreakpoints,
  checkBriefFirst,
  checkFlexGap,
  checkRealMarks,
  checkSmallGroups,
  attribute,
  customProperties,
  type Declaration,
  decodeEntities,
  frameGround,
  fromHex,
  grade,
  hex,
  hexesIn,
  isWarmOffWhite,
  htmlTags,
  isPureWhite,
  oklabDistance,
  parseDeclarations,
  primaryAccent,
  resolveVars,
  type Rgb,
  type Step,
  toHsl,
  toOklab,
  writes,
  writtenBy,
} from "./grade.ts";

/** What a directed prompt asks for. Each field present becomes one check. */
export type Direction = {
  readonly ground?: "dark" | "white";
  /** The frame's ground sits within 0.03 (OKLab) of this colour. */
  readonly groundNear?: string;
  /** The primary accent sits within 0.06 (OKLab) of this colour. */
  readonly accentNear?: string;
  /** The primary accent's hue (HSL degrees) falls in this range, saturated and not dark. */
  readonly accentHue?: readonly [number, number];
  /** The most used family is one of these (case-insensitive). */
  readonly font?: string;
  /** Every corner radius written is one of these px values (circles at 50% pass when allowed). */
  readonly radii?: { readonly allowed: ReadonlyArray<number>; readonly circles: boolean };
  /** The median px radius is at least this (rounded, soft shapes). */
  readonly minMedianRadius?: number;
  /** At least this many accent hue families are used. */
  readonly minAccentFamilies?: number;
  /** At most this many accent uses in all (black on white). */
  readonly maxAccentUses?: number;
  /** The brief names these (the user's own values), so it says where its palette came from. */
  readonly briefNames?: ReadonlyArray<string>;
};

/** A frame on the canvas before the agent starts, and the style a new frame must reuse. */
export type Seed = {
  readonly title: string;
  readonly width: number;
  readonly height: number;
  readonly style: string;
  readonly html: string;
  readonly fonts: ReadonlyArray<{
    readonly family: string;
    readonly weights: ReadonlyArray<number>;
  }>;
  readonly ground: string;
  readonly accent: string;
  /** The px radii the seed uses; a new frame may also use 0 and circles. */
  readonly radii: ReadonlyArray<number>;
};

const GENERIC_FAMILIES = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "-apple-system",
  "blinkmacsystemfont",
  "ui-sans-serif",
  "ui-serif",
  "ui-monospace",
  "ui-rounded",
  "inherit",
  "initial",
  "emoji",
  "math",
]);

const unquote = (family: string) =>
  family
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();

/** The first named family in a `font-family` list, or in a `font` shorthand. */
export const familyOf = (declaration: Declaration, vars: ReadonlyMap<string, string>) => {
  const value = resolveVars(declaration.value, vars);
  const list =
    declaration.property === "font-family"
      ? value
      : declaration.property === "font"
        ? (/\d(?:\.\d+)?(?:px|em|rem|%|pt)(?:\s*\/\s*[\d.]+(?:px|em|rem|%)?)?\s+(.+)$/.exec(
            value,
          )?.[1] ?? "")
        : "";
  for (const part of list.split(",")) {
    const family = unquote(part);
    if (family !== "" && !GENERIC_FAMILIES.has(family.toLowerCase())) return family;
  }
  return undefined;
};

/** Font families by uses in written styles, most used first; `design_add_font` families count once. */
export const fontUses = (steps: ReadonlyArray<Step>) => {
  const written = writes(steps).map((call) => writtenBy(call.input));
  const vars = customProperties(written);
  const counts = new Map<string, { family: string; uses: number }>();
  const add = (family: string, uses: number) => {
    const key = family.toLowerCase();
    const entry = counts.get(key) ?? { family, uses: 0 };
    entry.uses += uses;
    counts.set(key, entry);
  };
  for (const declaration of written.flatMap((entry) => entry.declarations)) {
    const family = familyOf(declaration, vars);
    if (family !== undefined) add(family, 1);
  }
  for (const call of calls(steps)) {
    if (call.tool !== "design_add_font") continue;
    const input = call.input as { family?: unknown; fontFamily?: unknown };
    const family = typeof input.family === "string" ? input.family : input.fontFamily;
    if (typeof family === "string" && family.trim() !== "") add(unquote(family), 0);
  }
  return [...counts.values()].toSorted((a, b) => b.uses - a.uses);
};

const RADIUS = /^border(?:-(?:top|bottom|start|end)-(?:left|right|start|end))?-radius$/;

/** Every corner radius written: px values, and how many were circles (50% or more). */
/** Declarations grouped per element (and one group for each call's non-HTML styles). */
const styleGroups = (steps: ReadonlyArray<Step>) =>
  writes(steps).flatMap((call) => [
    writtenBy(
      JSON.parse(JSON.stringify(call.input, (key, value) => (key === "html" ? undefined : value))),
    ).declarations,
    ...writtenBy(call.input).html.flatMap((html) =>
      htmlTags(html).flatMap((tag) => {
        const style = tag.closing ? undefined : attribute(tag.attributes, "style");
        return style === undefined ? [] : [parseDeclarations(decodeEntities(style))];
      }),
    ),
  ]);

export const radiiWritten = (steps: ReadonlyArray<Step>) => {
  const vars = customProperties(writes(steps).map((call) => writtenBy(call.input)));
  // One group per element, so a radius can be judged against that element's own size.
  const groups = styleGroups(steps);
  const px: Array<number> = [];
  let circles = 0;
  for (const declarations of groups) {
    const side = (property: string) => {
      const value = declarations.find((entry) => entry.property === property)?.value;
      const match =
        value === undefined ? null : /^\s*([\d.]+)px\s*$/.exec(resolveVars(value, vars));
      return match === null ? undefined : Number(match[1]);
    };
    const width = side("width");
    const height = side("height");
    // A pill or circle (a switch track, an avatar, a dot) is round by its size, not a corner choice.
    const roundAt =
      width === undefined && height === undefined
        ? Number.POSITIVE_INFINITY
        : Math.min(width ?? Number.POSITIVE_INFINITY, height ?? Number.POSITIVE_INFINITY) / 2 - 1;
    for (const declaration of declarations) {
      if (!RADIUS.test(declaration.property)) continue;
      for (const token of resolveVars(declaration.value, vars).split(/[\s/]+/)) {
        const percent = /^([\d.]+)%$/.exec(token);
        if (percent !== null) {
          if (Number(percent[1]) >= 50) circles++;
          else px.push(Number.NaN);
          continue;
        }
        const length = /^([\d.]+)(px)?$/.exec(token);
        if (length === null) continue;
        const value = Number(length[1]);
        if (value > 0 && value >= roundAt) circles++;
        else px.push(value);
      }
    }
  }
  return { px, circles };
};

const median = (values: ReadonlyArray<number>) => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length === 0 ? Number.NaN : sorted[Math.floor((sorted.length - 1) / 2)]!;
};

/** OKLab lightness, 0 black to 1 white. */
const lightness = (color: Rgb) => toOklab(color)[0];

const groundOf = (steps: ReadonlyArray<Step>) =>
  frameGround(steps)?.color ?? { r: 255, g: 255, b: 255, a: 1 };

const check = (id: string, pass: boolean, reason: string): Check => ({ id, pass, reason });

/** Any colour with some chroma: muted accents (spruce, slate blue) count here, unlike `isAccent`. */
const isChromatic = (color: Rgb) => {
  const { s, l } = toHsl(color);
  return color.a >= 0.5 && s >= 0.2 && l >= 0.15 && l <= 0.78;
};

/** The most used chromatic colour in written styles. */
export const mainChromatic = (steps: ReadonlyArray<Step>) => {
  const written = writes(steps).map((call) => writtenBy(call.input));
  const vars = customProperties(written);
  const counts = new Map<string, { color: Rgb; uses: number }>();
  for (const declaration of written.flatMap((entry) => entry.declarations)) {
    if (declaration.property.startsWith("--")) continue;
    for (const color of colorsIn(resolveVars(declaration.value, vars)).filter(isChromatic)) {
      const entry = counts.get(hex(color)) ?? { color, uses: 0 };
      entry.uses += 1;
      counts.set(hex(color), entry);
    }
  }
  return [...counts.values()].toSorted((a, b) => b.uses - a.uses)[0]?.color;
};

/** One check per field of the direction. */
export const checkDirection = (
  steps: ReadonlyArray<Step>,
  direction: Direction,
): ReadonlyArray<Check> => {
  const checks: Array<Check> = [];
  const ground = groundOf(steps);
  const accent = primaryAccent(steps);
  const { accents, families } = accentUses(steps);
  if (direction.ground !== undefined) {
    const l = lightness(ground);
    const { s } = toHsl(ground);
    const pass =
      direction.ground === "dark" ? l < 0.4 : isPureWhite(ground) || (l > 0.97 && s < 0.1);
    checks.push(check("dir-ground", pass, `ground ${hex(ground)}, asked for ${direction.ground}`));
  }
  if (direction.groundNear !== undefined) {
    const distance = oklabDistance(ground, fromHex(direction.groundNear)!);
    checks.push(
      check(
        "dir-ground",
        distance <= 0.03,
        `ground ${hex(ground)}, asked for ${direction.groundNear} (distance ${distance.toFixed(3)})`,
      ),
    );
  }
  if (direction.accentNear !== undefined) {
    const target = fromHex(direction.accentNear)!;
    const distance =
      accent === undefined ? Number.POSITIVE_INFINITY : oklabDistance(accent, target);
    checks.push(
      check(
        "dir-accent",
        distance <= 0.06,
        accent === undefined
          ? "no accent written"
          : `primary accent ${hex(accent)}, asked for ${direction.accentNear} (distance ${distance.toFixed(3)})`,
      ),
    );
  }
  if (direction.accentHue !== undefined) {
    const [from, to] = direction.accentHue;
    const hsl = accent === undefined ? undefined : toHsl(accent);
    const pass = hsl !== undefined && hsl.h >= from && hsl.h <= to && hsl.s >= 0.6 && hsl.l >= 0.35;
    checks.push(
      check(
        "dir-accent",
        pass,
        accent === undefined
          ? "no accent written"
          : `primary accent ${hex(accent)} (hue ${Math.round(hsl!.h)}°, s ${hsl!.s.toFixed(2)}), asked for hue ${from}–${to}°`,
      ),
    );
  }
  if (direction.font !== undefined) {
    const fonts = fontUses(steps);
    const top = fonts[0];
    const asked = direction.font.toLowerCase();
    const pass = top !== undefined && top.family.toLowerCase() === asked;
    checks.push(
      check(
        "dir-font",
        pass,
        `fonts ${fonts.map((entry) => `${entry.family}×${entry.uses}`).join(", ") || "none"}, asked for ${direction.font}`,
      ),
    );
  }
  if (direction.radii !== undefined) {
    const { px, circles } = radiiWritten(steps);
    const allowed = direction.radii.allowed;
    const off = px.filter((value) => !allowed.some((entry) => Math.abs(entry - value) <= 0.5));
    const badCircles = direction.radii.circles ? 0 : circles;
    checks.push(
      check(
        "dir-radius",
        off.length === 0 && badCircles === 0,
        `${px.length} px radii${off.length > 0 ? `, off-direction: ${[...new Set(off)].join(", ")}` : ""}${badCircles > 0 ? `, ${badCircles} circles` : ""}; allowed ${allowed.join(", ")}${direction.radii.circles ? " and circles" : ""}`,
      ),
    );
  }
  if (direction.minMedianRadius !== undefined) {
    const { px, circles } = radiiWritten(steps);
    const values = [...px.filter((value) => !Number.isNaN(value)), ...Array(circles).fill(999)];
    const middle = median(values);
    checks.push(
      check(
        "dir-rounded",
        values.length >= 2 && middle >= direction.minMedianRadius,
        `${values.length} radii, median ${Number.isNaN(middle) ? "none" : middle}, asked for ≥ ${direction.minMedianRadius}`,
      ),
    );
  }
  if (direction.minAccentFamilies !== undefined) {
    checks.push(
      check(
        "dir-colours",
        families.length >= direction.minAccentFamilies,
        `${families.length} accent hue families (${families.map((family) => hex(family[0]!)).join(", ")}), asked for ≥ ${direction.minAccentFamilies}`,
      ),
    );
  }
  if (direction.maxAccentUses !== undefined) {
    checks.push(
      check(
        "dir-colours",
        accents.length <= direction.maxAccentUses,
        `${accents.length} accent uses${accent === undefined ? "" : ` (${hex(accent)})`}, asked for ≤ ${direction.maxAccentUses}`,
      ),
    );
  }
  if (direction.briefNames !== undefined) {
    const { text } = briefText(steps);
    const missing = direction.briefNames.filter(
      (name) => !text.toLowerCase().includes(name.toLowerCase()),
    );
    checks.push(
      check(
        "dir-brief",
        missing.length === 0,
        missing.length === 0
          ? `brief names ${direction.briefNames.join(", ")}`
          : `brief leaves out ${missing.join(", ")}`,
      ),
    );
  }
  return checks;
};

const READ_TOOLS = new Set([
  "design_read_canvas",
  "design_read_layers",
  "design_read_styles",
  "design_read_code",
]);

/** A new frame beside a seeded one: read it first, then reuse its ground, fonts, accent and radii. */
export const checkSeeded = (steps: ReadonlyArray<Step>, seed: Seed): ReadonlyArray<Check> => {
  const firstWrite = writes(steps)[0]?.index ?? Number.POSITIVE_INFINITY;
  const read = calls(steps).filter((call) => READ_TOOLS.has(call.tool) && call.index < firstWrite);
  // A frame duplicated with fromFrameId keeps the seeded frame's ground and fonts unless a
  // later write changes them, so it matches without writing either.
  const copied = calls(steps).some(
    (call) =>
      call.tool === "design_put_frame" &&
      typeof call.input === "object" &&
      call.input !== null &&
      "fromFrameId" in call.input,
  );
  const ground =
    copied && frameGround(steps) === undefined ? fromHex(seed.ground)! : groundOf(steps);
  const groundDistance = oklabDistance(ground, fromHex(seed.ground)!);
  const seedFamilies = new Set(seed.fonts.map((font) => font.family.toLowerCase()));
  const written = fontUses(steps).filter((entry) => entry.uses > 0);
  const fonts =
    copied && written.length === 0
      ? seed.fonts.map((font) => ({ family: font.family, uses: 1 }))
      : written;
  const foreign = fonts.filter((entry) => !seedFamilies.has(entry.family.toLowerCase()));
  const accent = mainChromatic(steps);
  const accentDistance = accent === undefined ? 0 : oklabDistance(accent, fromHex(seed.accent)!);
  const { px } = radiiWritten(steps);
  const allowed = [0, ...seed.radii];
  const off = px.filter((value) => !allowed.some((entry) => Math.abs(entry - value) <= 1));
  const { text } = briefText(steps);
  return [
    check(
      "seed-read-first",
      read.length > 0,
      read.length > 0
        ? `read ${[...new Set(read.map((call) => call.tool))].join(", ")} before writing`
        : "wrote before reading the canvas",
    ),
    check(
      "seed-ground",
      groundDistance <= 0.03,
      `ground ${hex(ground)}, seed ${seed.ground} (distance ${groundDistance.toFixed(3)})`,
    ),
    check(
      "seed-fonts",
      fonts.length > 0 && foreign.length === 0,
      fonts.length === 0
        ? "no font set"
        : `fonts ${fonts.map((entry) => entry.family).join(", ")}${foreign.length > 0 ? `; not on the canvas: ${foreign.map((entry) => entry.family).join(", ")}` : ""}`,
    ),
    check(
      "seed-accent",
      accentDistance <= 0.05,
      accent === undefined
        ? "no accent written"
        : `main colour ${hex(accent)}, seed ${seed.accent} (distance ${accentDistance.toFixed(3)})`,
    ),
    check(
      "seed-radius",
      off.length === 0,
      `${px.length} px radii${off.length > 0 ? `, not on the canvas: ${[...new Set(off)].join(", ")}` : ""}; seed ${seed.radii.join(", ")}`,
    ),
    check(
      "seed-no-mood-menu",
      !/mood candidates/i.test(text),
      /mood candidates/i.test(text)
        ? "brief offers mood candidates on a canvas that already has a style"
        : "no mood menu in the brief",
    ),
  ];
};

const SERIF_FAMILIES =
  /fraunces|instrument serif|playfair|lora|newsreader|garamond|cormorant|dm serif|libre baskerville|source serif|merriweather|crimson|spectral|young serif|gloock|literata|noto serif|pt serif|bodoni|libre caslon|eb garamond|cardo|gelasio|petrona|besley/i;

/** A font list whose face is a serif: a known serif family, or one whose fallback is `serif`. */
const isSerifList = (value: string) => {
  const parts = value.split(",").map((part) =>
    part
      .trim()
      .replace(/^["']|["']$/g, "")
      .toLowerCase(),
  );
  return (
    SERIF_FAMILIES.test(parts[0] ?? "") ||
    (parts.includes("serif") && !parts.includes("sans-serif"))
  );
};

const pxValue = (value: string | undefined) => {
  const match = value === undefined ? null : /(\d*\.?\d+)px/.exec(value);
  return match === null ? undefined : Number(match[1]);
};

/** A serif set at display size (28px or more), directly or inherited from the frame's font. */
export const serifDisplay = (steps: ReadonlyArray<Step>) => {
  const vars = customProperties(writes(steps).map((call) => writtenBy(call.input)));
  const frameFont = styleGroups(steps)
    .flatMap((group) => group.filter((entry) => entry.property === "font-family"))
    .map((entry) => resolveVars(entry.value, vars))[0];
  for (const group of styleGroups(steps)) {
    const get = (property: string) => {
      const value = group.find((entry) => entry.property === property)?.value;
      return value === undefined ? undefined : resolveVars(value, vars);
    };
    const shorthand = get("font");
    const shorthandMatch =
      shorthand === undefined ? null : /(\d*\.?\d+)px(?:\s*\/\s*\S+)?\s+(.+)$/.exec(shorthand);
    const size =
      pxValue(get("font-size")) ??
      (shorthandMatch === null ? undefined : Number(shorthandMatch[1]));
    const family = get("font-family") ?? shorthandMatch?.[2] ?? frameFont;
    if (size !== undefined && size >= 28 && family !== undefined && isSerifList(family))
      return {
        family: family
          .split(",")[0]!
          .trim()
          .replace(/^["']|["']$/g, ""),
        size,
      };
  }
  return undefined;
};

/** Earth tones: terracotta, rust, copper (muted warm reds and oranges) and sage, olive, verdigris. */
export const isEarthTone = (color: Rgb) => {
  const { h, s, l } = toHsl(color);
  if (color.a < 0.5 || l < 0.15 || l > 0.8 || s < 0.12) return false;
  return (h >= 10 && h <= 50 && (s < 0.7 || l < 0.45)) || (h >= 55 && h <= 190 && s < 0.5);
};

/**
 * The 2025–26 "AI calm" look nobody asked for: a serif display with a warm off-white ground or
 * an earth-tone main colour.
 */
export const checkAiCalm = (steps: ReadonlyArray<Step>): Check => {
  const serif = serifDisplay(steps);
  const ground = groundOf(steps);
  const main = mainChromatic(steps);
  const warm = isWarmOffWhite(ground);
  const earth = main !== undefined && isEarthTone(main);
  const parts = [
    serif === undefined ? "no serif display" : `serif display ${serif.family} at ${serif.size}px`,
    `ground ${hex(ground)}${warm ? " (warm off-white)" : ""}`,
    main === undefined
      ? "no main colour"
      : `main colour ${hex(main)}${earth ? " (earth tone)" : ""}`,
  ].join(", ");
  return check("ai-calm", serif === undefined || (!warm && !earth), parts);
};

/** The look one sample settled on: what diversity compares across samples. */
export type Fingerprint = {
  readonly fonts: ReadonlyArray<string>;
  readonly primaryFont: string | undefined;
  readonly ground: string;
  readonly accent: string | undefined;
  readonly hue: string;
};

const HUE_NAMES: ReadonlyArray<readonly [number, string]> = [
  [15, "red"],
  [45, "orange"],
  [70, "yellow"],
  [165, "green"],
  [200, "teal"],
  [255, "blue"],
  [290, "violet"],
  [345, "pink"],
  [360, "red"],
];

/** A colour's hue family by name; earthy for muted, darker reds and oranges (terracotta, copper, rust). */
export const hueName = (color: Rgb | undefined) => {
  if (color === undefined) return "none";
  const { h, s, l } = toHsl(color);
  if (!isChromatic(color)) return "neutral";
  if (h >= 10 && h <= 45 && (s < 0.7 || l < 0.45)) return "earthy";
  return HUE_NAMES.find(([limit]) => h < limit)?.[1] ?? "red";
};

/** The written primary accent, else the brief's most saturated accent hex. */
export const fingerprint = (steps: ReadonlyArray<Step>): Fingerprint => {
  const fonts = fontUses(steps);
  const briefAccent = hexesIn(briefText(steps).text)
    .filter(isChromatic)
    .toSorted((a, b) => toHsl(b).s - toHsl(a).s)[0];
  const accent = primaryAccent(steps) ?? briefAccent;
  return {
    fonts: fonts.map((entry) => entry.family),
    primaryFont: fonts[0]?.family,
    ground: hex(groundOf(steps)),
    accent: accent === undefined ? undefined : hex(accent),
    hue: hueName(accent),
  };
};

/** A value's share of samples; a family counts once per sample that uses it anywhere. */
const modeOf = (values: ReadonlyArray<ReadonlyArray<string>>) => {
  const counts = new Map<string, number>();
  for (const sample of values)
    for (const value of new Set(sample.map((entry) => entry.toLowerCase())))
      counts.set(value, (counts.get(value) ?? 0) + 1);
  const top = [...counts.entries()].toSorted((a, b) => b[1] - a[1])[0];
  return {
    value: top?.[0],
    share: top === undefined || values.length === 0 ? 0 : top[1] / values.length,
    distinct: counts.size,
  };
};

/** Above this share of samples, one value is a house default, not a choice. */
export const MAX_MODE_SHARE = 0.5;

export const diversity = (prints: ReadonlyArray<Fingerprint>) => {
  const metrics = {
    // A mono kept for figures and labels is a utility, not the look.
    font: modeOf(prints.map((print) => print.fonts.filter((family) => !/mono|code/i.test(family)))),
    hue: modeOf(prints.map((print) => [print.hue])),
    ground: modeOf(prints.map((print) => [print.ground])),
  };
  const flagged = (["font", "hue"] as const).filter((key) => metrics[key].share > MAX_MODE_SHARE);
  return { metrics, flagged, pass: flagged.length === 0 };
};

/**
 * Grades one sample by its case's kind. Craft checks apply to every kind; the white-ground and
 * stock-accent defaults only where nothing above them decides the look.
 */
export const gradeCase = (
  entry: {
    readonly kind: "full" | "directed" | "seeded" | "diversity";
    readonly direction?: Direction;
    readonly seed?: Seed;
    readonly responsive?: boolean;
  },
  steps: ReadonlyArray<Step>,
) => {
  const checks: Array<Check> =
    entry.kind === "full"
      ? [...grade(steps).checks, checkAiCalm(steps)]
      : entry.kind === "diversity"
        ? [checkBriefFirst(steps)]
        : [
            // A directed palette can be two colours (black on white); it still names its values.
            checkBriefFirst(steps, { requireMood: false, minHexes: 2 }),
            checkSmallGroups(steps),
            checkFlexGap(steps),
            checkRealMarks(steps),
            ...(entry.direction === undefined ? [] : checkDirection(steps, entry.direction)),
            ...(entry.seed === undefined ? [] : checkSeeded(steps, entry.seed)),
            ...(entry.responsive ? [checkBreakpoints(steps)] : []),
          ];
  return { pass: checks.every((entry) => entry.pass), checks, fingerprint: fingerprint(steps) };
};
