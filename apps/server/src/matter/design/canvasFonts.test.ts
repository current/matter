// @effect-diagnostics nodeBuiltinImport:off globalDate:off preferTypedSchemaDecoder:off -- Fixture files and a fake clock-free cache age.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";
import { CanvasAssetUpload } from "@t3tools/contracts";
import { FontHttpError, type FontHttpRequest } from "./canvasFontHttp.ts";
import { Schema } from "effect";
import { afterEach, expect, it } from "@effect/vitest";
import { makeCanvasFontService, type CanvasFontHttp } from "./canvasFonts.ts";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => NodeFSP.rm(directory, { recursive: true, force: true })),
  );
});
async function tempDir() {
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-design-fonts-"));
  directories.push(directory);
  return directory;
}

const CSS_ORIGIN = "https://fonts.googleapis.com";
const FILE_ORIGIN = "https://fonts.gstatic.com";
const HUNDREDS = [100, 200, 300, 400, 500, 600, 700, 800, 900];
const RANGES = {
  cyrillic: "U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116",
  "latin-ext": "U+0100-02BA, U+02BD-02C5, U+1E00-1E9F, U+A720-A7FF",
  latin: "U+0000-00FF, U+0131, U+0152-0153, U+2000-206F, U+FEFF, U+FFFD",
  japanese: "U+3000-303F, U+4E00-4E3F",
};

function metadataFamily(
  family: string,
  fonts: string[],
  options: { popularity: number; category?: string; wght?: [number, number]; subsets?: string[] },
) {
  return {
    family,
    category: options.category ?? "Sans Serif",
    popularity: options.popularity,
    fonts: Object.fromEntries(fonts.map((key) => [key, { thickness: 5 }])),
    axes: options.wght ? [{ tag: "wght", min: options.wght[0], max: options.wght[1] }] : [],
    subsets: options.subsets ?? ["menu", "latin", "latin-ext"],
  };
}
const withItalics = (weights: number[]) => weights.flatMap((w) => [`${w}`, `${w}i`]);
const METADATA = {
  axisRegistry: [],
  familyMetadataList: [
    metadataFamily("Lato", withItalics([100, 300, 400, 700, 900]), { popularity: 9 }),
    metadataFamily("Inter", withItalics(HUNDREDS), { popularity: 5, wght: [100, 900] }),
    metadataFamily("Cardo", ["400", "400i", "700"], { popularity: 300, category: "Serif" }),
    metadataFamily("Sofia Sans Extra Condensed", ["1", ...HUNDREDS.map(String), "1000"], {
      popularity: 50,
      wght: [1, 1000],
    }),
    metadataFamily("Noto Sans Arabic", ["400"], { popularity: 1, subsets: ["menu", "arabic"] }),
    metadataFamily("Playfair Display", ["400", "700"], { popularity: 23, category: "Serif" }),
  ],
};

type Block = { subset: keyof typeof RANGES; style: string; weight: string; label?: string | null };
/** A css2 stylesheet shaped like Google's: a subset comment before each @font-face. */
function stylesheet(family: string, blocks: Block[]) {
  return blocks
    .map(({ subset, style, weight, label = subset }) =>
      [
        label === null ? "" : `/* ${label} */\n`,
        "@font-face {\n",
        `  font-family: '${family}';\n`,
        `  font-style: ${style};\n`,
        `  font-weight: ${weight};\n`,
        "  font-display: swap;\n",
        `  src: url(${FILE_ORIGIN}/s/${family.replaceAll(" ", "").toLowerCase()}/v1/${subset}-${style}-${weight.replace(" ", "-")}.woff2) format('woff2');\n`,
        `  unicode-range: ${RANGES[subset]};\n`,
        "}\n",
      ].join(""),
    )
    .join("");
}
const subsets = (
  style: string,
  weight: string,
  names: Block["subset"][],
  unlabeled = false,
): Block[] =>
  names.map((subset) =>
    unlabeled ? { subset, style, weight, label: null } : { subset, style, weight },
  );
const STYLESHEETS: Record<string, string> = {
  Inter: stylesheet("Inter", [
    ...subsets("italic", "100 900", ["cyrillic", "latin-ext", "latin"]),
    ...subsets("normal", "100 900", ["cyrillic", "latin-ext", "latin"]),
    { subset: "japanese", style: "normal", weight: "100 900", label: "[0]" },
  ]),
  "Sofia Sans Extra Condensed": stylesheet(
    "Sofia Sans Extra Condensed",
    subsets("normal", "100 900", ["latin-ext", "latin"]),
  ),
  // Unlabeled blocks: the unicode-range decides the subset.
  Cardo: stylesheet("Cardo", [
    ...subsets("normal", "400", ["cyrillic", "latin-ext", "latin"], true),
    ...subsets("normal", "700", ["latin"], true),
    ...subsets("italic", "400", ["latin"], true),
  ]),
  "Playfair Display": stylesheet("Playfair Display", [
    ...subsets("normal", "400", ["latin"]),
    ...subsets("normal", "700", ["latin"]),
  ]),
};

function woff2(size = 64) {
  const bytes = Buffer.alloc(size);
  bytes.write("wOF2", 0, "ascii");
  bytes.writeUInt32BE(size, 8);
  bytes.writeUInt32BE(size * 2, 16);
  return bytes;
}

/** A minimal WOFF2 holding a GSUB feature list (ss01, tnum) and one `fvar` axis (wdth 75..125). */
function woff2WithTables() {
  const gsub = Buffer.alloc(24);
  gsub.writeUInt16BE(1, 0);
  gsub.writeUInt16BE(10, 6);
  gsub.writeUInt16BE(2, 10);
  gsub.write("ss01", 12, "latin1");
  gsub.write("tnum", 18, "latin1");
  const fvar = Buffer.alloc(36);
  fvar.writeUInt16BE(1, 0);
  fvar.writeUInt16BE(16, 4);
  fvar.writeUInt16BE(2, 6);
  fvar.writeUInt16BE(1, 8);
  fvar.writeUInt16BE(20, 10);
  fvar.write("wdth", 16, "latin1");
  fvar.writeInt32BE(75 * 65536, 20);
  fvar.writeInt32BE(100 * 65536, 24);
  fvar.writeInt32BE(125 * 65536, 28);
  fvar.writeUInt16BE(256, 34);
  // Directory entries: the known-table index (GSUB 28, fvar 47), then the length in one byte.
  const directory = Buffer.from([28, gsub.length, 47, fvar.length]);
  const compressed = NodeZlib.brotliCompressSync(Buffer.concat([gsub, fvar]));
  const header = Buffer.alloc(48);
  header.write("wOF2", 0, "latin1");
  header.writeUInt32BE(0x00010000, 4);
  header.writeUInt16BE(2, 12);
  header.writeUInt32BE(12 + 2 * 16 + gsub.length + fvar.length, 16);
  header.writeUInt32BE(compressed.length, 20);
  const file = Buffer.concat([header, directory, compressed]);
  file.writeUInt32BE(file.length, 8);
  return file;
}

const decodeAssetUpload = Schema.decodeUnknownSync(CanvasAssetUpload);
type Reply = { status?: number; body: string | Uint8Array } | Error;
function googleFonts(overrides: { metadata?: string; file?: () => Reply; css?: () => Reply } = {}) {
  return (url: URL): Reply => {
    if (url.origin === "https://fonts.google.com") {
      return { body: overrides.metadata ?? JSON.stringify(METADATA) };
    }
    if (url.origin === CSS_ORIGIN) {
      const family = url.searchParams.get("family")!.split(":")[0]!;
      return overrides.css?.() ?? { body: STYLESHEETS[family]! };
    }
    return overrides.file?.() ?? { body: woff2() };
  };
}
const offline = () => new FontHttpError("dns", "Outbound destination DNS lookup failed.");

function fakeHttp(respond: (url: URL) => Reply) {
  const requests: FontHttpRequest[] = [];
  const http: CanvasFontHttp = {
    async request(input) {
      const url = new URL(input.url);
      expect(input.policy.allowedOrigins).toEqual([url.origin]);
      requests.push(input);
      const reply = respond(url);
      if (reply instanceof Error) throw reply;
      const body =
        typeof reply.body === "string" ? new TextEncoder().encode(reply.body) : reply.body;
      return { status: reply.status ?? 200, body };
    },
  };
  const urls = (origin: string) =>
    requests.map((request) => String(request.url)).filter((url) => url.startsWith(origin));
  return { http, requests, urls };
}

it("maps Google's metadata by popularity and caches it for a week", async () => {
  const stateDir = await tempDir();
  const google = fakeHttp(googleFonts({ metadata: `)]}'\n${JSON.stringify(METADATA)}` }));
  const catalog = await makeCanvasFontService({ stateDir, http: google.http }).catalog();

  expect(catalog.available).toBe(true);
  // Most popular first; the family without Latin files is left out.
  expect(catalog.families.map((font) => font.family)).toEqual([
    "Inter",
    "Lato",
    "Playfair Display",
    "Sofia Sans Extra Condensed",
    "Cardo",
  ]);
  expect(catalog.families).toContainEqual({
    family: "Inter",
    category: "Sans Serif",
    weights: HUNDREDS,
    italic: true,
    variable: true,
  });
  // CSS weights stop at 100..900, so wider axes are clamped.
  expect(catalog.families).toContainEqual({
    family: "Sofia Sans Extra Condensed",
    category: "Sans Serif",
    weights: HUNDREDS,
    italic: false,
    variable: true,
  });
  expect(catalog.families).toContainEqual({
    family: "Cardo",
    category: "Serif",
    weights: [400, 700],
    italic: true,
    variable: false,
  });

  const disconnected = fakeHttp(offline);
  const cached = makeCanvasFontService({ stateDir, http: disconnected.http });
  expect(await cached.catalog()).toEqual(catalog);
  expect(disconnected.requests).toHaveLength(0);
});

it("serves a stale catalog offline, refreshes it online, and reports none without a cache", async () => {
  const stateDir = await tempDir();
  await makeCanvasFontService({ stateDir, http: fakeHttp(googleFonts()).http }).catalog();
  const catalogPath = NodePath.join(stateDir, "matter-design", "fonts", "catalog.json");
  const file = JSON.parse(await NodeFSP.readFile(catalogPath, "utf8")) as Record<string, unknown>;
  await NodeFSP.writeFile(catalogPath, JSON.stringify({ ...file, fetchedAt: 0 }));

  const disconnected = fakeHttp(offline);
  const stale = makeCanvasFontService({ stateDir, http: disconnected.http });
  const staleCatalog = await stale.catalog();
  expect(staleCatalog.available).toBe(true);
  expect(staleCatalog.families).toHaveLength(5);
  await stale.catalog();
  // A failed refresh backs off instead of retrying on every call.
  expect(disconnected.requests).toHaveLength(1);

  const onlyLato = JSON.stringify({ familyMetadataList: [METADATA.familyMetadataList[0]] });
  const online = makeCanvasFontService({
    stateDir,
    http: fakeHttp(googleFonts({ metadata: onlyLato })).http,
  });
  expect((await online.catalog()).families.map((font) => font.family)).toEqual(["Lato"]);

  const empty = makeCanvasFontService({ stateDir: await tempDir(), http: fakeHttp(offline).http });
  expect(await empty.catalog()).toEqual({ families: [], available: false });
  await expect(empty.download("Inter")).rejects.toThrow("isn't available offline");
});

it("refetches a version 1 cache, which predates each family's extra axes", async () => {
  const stateDir = await tempDir();
  await makeCanvasFontService({ stateDir, http: fakeHttp(googleFonts()).http }).catalog();
  const catalogPath = NodePath.join(stateDir, "matter-design", "fonts", "catalog.json");
  const file = JSON.parse(await NodeFSP.readFile(catalogPath, "utf8")) as Record<string, unknown>;
  await NodeFSP.writeFile(catalogPath, JSON.stringify({ ...file, version: 1 }));

  const disconnected = fakeHttp(offline);
  const old = makeCanvasFontService({ stateDir, http: disconnected.http });
  expect((await old.catalog()).families).toHaveLength(5);
  expect(disconnected.requests).toHaveLength(1);
});

it("installs a variable family's Latin faces as valid work assets", async () => {
  const google = fakeHttp(googleFonts());
  const service = makeCanvasFontService({ stateDir: await tempDir(), http: google.http });
  const assets = await service.download("inter");

  const cssRequest = google.requests.find((request) => String(request.url).startsWith(CSS_ORIGIN));
  expect(String(cssRequest!.url)).toBe(
    `${CSS_ORIGIN}/css2?family=Inter:ital,wght@0,100..900;1,100..900&display=swap`,
  );
  expect(new Headers(cssRequest!.headers).get("user-agent")).toMatch(/Chrome\/\d+/);
  expect(assets.map((asset) => asset.id)).toEqual([
    "font_inter_100-900_italic_latin-ext",
    "font_inter_100-900_italic_latin",
    "font_inter_100-900_normal_latin-ext",
    "font_inter_100-900_normal_latin",
  ]);
  // Cyrillic and CJK slices are never fetched.
  expect(google.urls(FILE_ORIGIN)).toHaveLength(4);
  for (const asset of assets) expect(decodeAssetUpload(asset)).toEqual(asset);
  expect(assets[3]).toMatchObject({
    name: "Inter",
    mimeType: "font/woff2",
    sizeBytes: 64,
    font: { family: "Inter", weight: "100 900", style: "normal", unicodeRange: RANGES.latin },
  });
  expect(Buffer.from(assets[3]!.data, "base64").equals(woff2())).toBe(true);

  const sofia = await service.download("Sofia Sans Extra Condensed");
  expect(google.urls(CSS_ORIGIN)[1]).toBe(
    `${CSS_ORIGIN}/css2?family=Sofia+Sans+Extra+Condensed:wght@100..900&display=swap`,
  );
  expect(sofia.map((asset) => asset.id)).toEqual([
    "font_sofia-sans-extra-condensed_100-900_normal_latin-ext",
    "font_sofia-sans-extra-condensed_100-900_normal_latin",
  ]);
  for (const asset of sofia) expect(decodeAssetUpload(asset)).toEqual(asset);
});

it("installs a variable family's other axes, and only its weights when they are too large", async () => {
  const metadata = JSON.stringify({
    familyMetadataList: [
      {
        ...metadataFamily("Roboto Flex", ["400"], { popularity: 1, subsets: ["latin"] }),
        axes: [
          { tag: "GRAD", min: -200, max: 150 },
          { tag: "wght", min: 100, max: 1000 },
          { tag: "opsz", min: 8, max: 144 },
          { tag: "wdth", min: 25, max: 151 },
          { tag: "XOPQ", min: 27, max: 175 },
          { tag: "slnt", min: -10, max: 0 },
          { tag: "bad!", min: 0, max: 1 },
          { tag: "YTAS", min: 649, max: 649 },
        ],
      },
    ],
  });
  const respond =
    (fullTooLarge: boolean) =>
    (url: URL): Reply => {
      if (url.origin === "https://fonts.google.com") return { body: metadata };
      if (url.origin === CSS_ORIGIN) {
        const css = stylesheet("Roboto Flex", subsets("normal", "100 900", ["latin"]));
        const full = url.searchParams.get("family")!.includes("GRAD");
        return { body: full ? css.replace("/v1/", "/full/") : css };
      }
      return fullTooLarge && url.pathname.includes("/full/")
        ? new FontHttpError("response-too-large", "The response is too large.")
        : { body: woff2() };
    };
  const allAxes = `${CSS_ORIGIN}/css2?family=Roboto+Flex:opsz,slnt,wdth,wght,GRAD,XOPQ@8..144,-10..0,25..151,100..900,-200..150,27..175&display=swap`;

  const google = fakeHttp(respond(false));
  const service = makeCanvasFontService({ stateDir: await tempDir(), http: google.http });
  const [asset] = await service.download("Roboto Flex");
  expect(google.urls(CSS_ORIGIN)).toEqual([allAxes]);
  expect(google.urls(FILE_ORIGIN)[0]).toContain("/full/");
  expect(asset).toMatchObject({ id: "font_roboto-flex_100-900_normal_latin" });

  const large = fakeHttp(respond(true));
  const fallback = makeCanvasFontService({ stateDir: await tempDir(), http: large.http });
  const [weightsOnly] = await fallback.download("Roboto Flex");
  expect(large.urls(CSS_ORIGIN)).toEqual([
    allAxes,
    `${CSS_ORIGIN}/css2?family=Roboto+Flex:wght@100..900&display=swap`,
  ]);
  expect(weightsOnly).toMatchObject({ id: "font_roboto-flex_100-900_normal_latin" });
});

it("records each file's OpenType features and variation axes", async () => {
  const google = fakeHttp(googleFonts({ file: () => ({ body: woff2WithTables() }) }));
  const service = makeCanvasFontService({ stateDir: await tempDir(), http: google.http });
  const assets = await service.download("Inter");
  for (const asset of assets) {
    expect(asset.font).toMatchObject({
      features: ["ss01", "tnum"],
      axes: [{ tag: "wdth", min: 75, default: 100, max: 125 }],
    });
    expect(decodeAssetUpload(asset)).toEqual(asset);
  }
  // A file whose tables can't be read just has no record of them.
  const plain = await makeCanvasFontService({
    stateDir: await tempDir(),
    http: fakeHttp(googleFonts()).http,
  }).download("Inter");
  expect(plain[0]!.font).not.toHaveProperty("features");
});

it("requests each listed weight of a static family", async () => {
  const google = fakeHttp(googleFonts());
  const service = makeCanvasFontService({ stateDir: await tempDir(), http: google.http });

  const cardo = await service.download("  Cardo ");
  expect(google.urls(CSS_ORIGIN)[0]).toBe(
    `${CSS_ORIGIN}/css2?family=Cardo:ital,wght@0,400;0,700;1,400&display=swap`,
  );
  expect(cardo.map((asset) => [asset.id, asset.font?.weight, asset.font?.style])).toEqual([
    ["font_cardo_400_normal_latin-ext", "400", "normal"],
    ["font_cardo_400_normal_latin", "400", "normal"],
    ["font_cardo_700_normal_latin", "700", "normal"],
    ["font_cardo_400_italic_latin", "400", "italic"],
  ]);

  await service.download("Playfair Display");
  expect(google.urls(CSS_ORIGIN)[1]).toBe(
    `${CSS_ORIGIN}/css2?family=Playfair+Display:wght@400;700&display=swap`,
  );
});

it("reuses downloaded files for later adds, even offline", async () => {
  const stateDir = await tempDir();
  const assets = await makeCanvasFontService({
    stateDir,
    http: fakeHttp(googleFonts()).http,
  }).download("Inter");

  const again = fakeHttp(googleFonts());
  expect(await makeCanvasFontService({ stateDir, http: again.http }).download("Inter")).toEqual(
    assets,
  );
  expect(again.urls(FILE_ORIGIN)).toHaveLength(0);

  const disconnected = makeCanvasFontService({ stateDir, http: fakeHttp(offline).http });
  expect(await disconnected.download("Inter")).toEqual(assets);
});

it("rejects files that are not WOFF2 and does not cache them", async () => {
  const stateDir = await tempDir();
  const html = { body: "<!doctype html><title>Not a font</title>".padEnd(96, " ") };
  const service = makeCanvasFontService({
    stateDir,
    http: fakeHttp(googleFonts({ file: () => html })).http,
  });
  await expect(service.download("Inter")).rejects.toThrow("not a valid WOFF2 font");

  const retry = fakeHttp(googleFonts());
  await makeCanvasFontService({ stateDir, http: retry.http }).download("Inter");
  expect(retry.urls(FILE_ORIGIN)).toHaveLength(4);
});

it("explains unknown families, oversized families, and network failures", async () => {
  const service = makeCanvasFontService({
    stateDir: await tempDir(),
    http: fakeHttp(googleFonts()).http,
  });
  await expect(service.download("Comic Sans")).rejects.toThrow(
    `"Comic Sans" isn't a Google Fonts family.`,
  );

  const oversized = makeCanvasFontService({
    stateDir: await tempDir(),
    http: fakeHttp(googleFonts({ file: () => ({ body: woff2(1_100_000) }) })).http,
  });
  await expect(oversized.download("Inter")).rejects.toThrow("more than 3 MiB");

  const unreachable = makeCanvasFontService({
    stateDir: await tempDir(),
    http: fakeHttp(googleFonts({ css: offline })).http,
  });
  await expect(unreachable.download("Inter")).rejects.toThrow(
    "Couldn't download Inter from Google Fonts. Check your connection and try again.",
  );
});
