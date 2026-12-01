/** One variation axis of a variable font, as its `fvar` table bounds it. */
export type FontAxis = {
  readonly tag: string;
  /** The font's own name for the axis (`name` table), for custom axes. */
  readonly name: string | null;
  readonly min: number;
  readonly default: number;
  readonly max: number;
};

/** What a font file offers the text inspector: its GSUB/GPOS feature tags and visible axes. */
export type FontFileInfo = {
  readonly features: ReadonlySet<string>;
  readonly axes: readonly FontAxis[];
};

/** Random access to a font file: whole bytes, or a large local file read in slices. */
export type FontByteSource = {
  readonly size: number;
  read: (offset: number, length: number) => Promise<Uint8Array>;
};

export const bytesSource = (bytes: Uint8Array): FontByteSource => ({
  size: bytes.byteLength,
  read: async (offset, length) => bytes.subarray(offset, offset + length),
});

export const blobSource = (blob: Blob): FontByteSource => ({
  size: blob.size,
  read: async (offset, length) =>
    new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer()),
});

const WANTED = ["GSUB", "GPOS", "fvar", "name"] as const;
type WantedTag = (typeof WANTED)[number];
type Tables = Partial<Record<WantedTag, DataView>>;
const isWanted = (tag: string): tag is WantedTag => (WANTED as readonly string[]).includes(tag);

/** WOFF2's known-table index (spec §5.2), for directory entries that omit the tag. */
const WOFF2_TAGS = (
  "cmap head hhea hmtx maxp name OS/2 post cvt_ fpgm glyf loca prep CFF_ VORG EBDT EBLC gasp " +
  "hdmx kern LTSH PCLT VDMX vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL " +
  "SVG_ sbix acnt avar bdat bloc bsln cvar fdsc feat fmtx fvar gvar hsty just lcar mort morx " +
  "opbd prop trak Zapf Silf Glat Gloc Feat Sill"
)
  .split(" ")
  .map((tag) => tag.replace("_", " "));

/** Tables past this size are not read: a feature list never needs them. */
const MAX_TABLE_BYTES = 16 * 1024 * 1024;

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const tagAt = (view: DataView, offset: number) =>
  String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );

/** Inflates zlib (WOFF) or Brotli (WOFF2) data; null when the format isn't available here. */
export type FontDecompress = (
  bytes: Uint8Array,
  format: "deflate" | "brotli",
) => Promise<Uint8Array | null>;

/** The platform's DecompressionStream; Chromium has no Brotli there yet, Node does. */
const streamDecompress: FontDecompress = async (bytes, format) => {
  let stream: DecompressionStream;
  try {
    stream = new DecompressionStream(
      format as ConstructorParameters<typeof DecompressionStream>[0],
    );
  } catch {
    return null;
  }
  const input = new Blob([bytes.slice()]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(input).arrayBuffer());
};

async function sfntTables(source: FontByteSource, start: number): Promise<Tables> {
  const header = viewOf(await source.read(start, 12));
  const count = header.getUint16(4);
  const directory = viewOf(await source.read(start + 12, count * 16));
  const tables: Tables = {};
  for (let index = 0; index < count; index++) {
    const tag = tagAt(directory, index * 16);
    if (!isWanted(tag)) continue;
    const offset = directory.getUint32(index * 16 + 8);
    const length = directory.getUint32(index * 16 + 12);
    if (length > MAX_TABLE_BYTES || offset + length > source.size) continue;
    tables[tag] = viewOf(await source.read(offset, length));
  }
  return tables;
}

async function woffTables(source: FontByteSource, decompress: FontDecompress): Promise<Tables> {
  const count = viewOf(await source.read(12, 2)).getUint16(0);
  const directory = viewOf(await source.read(44, count * 20));
  const tables: Tables = {};
  for (let index = 0; index < count; index++) {
    const tag = tagAt(directory, index * 20);
    if (!isWanted(tag)) continue;
    const offset = directory.getUint32(index * 20 + 4);
    const compressed = directory.getUint32(index * 20 + 8);
    const length = directory.getUint32(index * 20 + 12);
    if (length > MAX_TABLE_BYTES || offset + compressed > source.size) continue;
    const raw = await source.read(offset, compressed);
    const bytes = compressed < length ? await decompress(raw, "deflate") : raw;
    if (bytes) tables[tag] = viewOf(bytes);
  }
  return tables;
}

/** WOFF2 compresses every table into one Brotli stream; only the directory says where each sits. */
async function woff2Tables(
  source: FontByteSource,
  decompress: FontDecompress,
): Promise<Tables | null> {
  const bytes = await source.read(0, source.size);
  const view = viewOf(bytes);
  if (tagAt(view, 4) === "ttcf") return null;
  const count = view.getUint16(12);
  const compressedLength = view.getUint32(20);
  let cursor = 48;
  const base128 = () => {
    let value = 0;
    for (let index = 0; index < 5; index++) {
      const byte = view.getUint8(cursor++);
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    throw new RangeError("Invalid WOFF2 number.");
  };
  const entries: Array<{ tag: string; length: number }> = [];
  for (let index = 0; index < count; index++) {
    const flags = view.getUint8(cursor++);
    let tag = WOFF2_TAGS[flags & 0x3f];
    if ((flags & 0x3f) === 0x3f) {
      tag = tagAt(view, cursor);
      cursor += 4;
    }
    const version = flags >> 6;
    const original = base128();
    const transformed = tag === "glyf" || tag === "loca" ? version === 0 : version !== 0;
    entries.push({ tag: tag ?? "", length: transformed ? base128() : original });
  }
  const stream = await decompress(bytes.subarray(cursor, cursor + compressedLength), "brotli");
  if (!stream) return null;
  const tables: Tables = {};
  let offset = 0;
  for (const { tag, length } of entries) {
    if (isWanted(tag) && offset + length <= stream.byteLength)
      tables[tag] = viewOf(stream.subarray(offset, offset + length));
    offset += length;
  }
  return tables;
}

function featureTags(table: DataView | undefined, into: Set<string>) {
  if (!table || table.byteLength < 10) return;
  const list = table.getUint16(6);
  const count = table.getUint16(list);
  for (let index = 0; index < count; index++) into.add(tagAt(table, list + 2 + index * 6));
}

/** A `name` table string: Windows Unicode (US English first), else Unicode, else Mac Roman. */
function nameOf(table: DataView | undefined, id: number): string | null {
  if (!table) return null;
  const count = table.getUint16(2);
  const strings = table.getUint16(4);
  let best: { rank: number; value: string } | null = null;
  for (let index = 0; index < count; index++) {
    const record = 6 + index * 12;
    if (table.getUint16(record + 6) !== id) continue;
    const platform = table.getUint16(record);
    const language = table.getUint16(record + 4);
    const length = table.getUint16(record + 8);
    const start = strings + table.getUint16(record + 10);
    const rank =
      platform === 3 ? (language === 0x409 ? 0 : 1) : platform === 0 ? 2 : platform === 1 ? 3 : 9;
    if (rank === 9 || (best && best.rank <= rank)) continue;
    let value = "";
    if (platform === 1)
      for (let offset = 0; offset < length; offset++)
        value += String.fromCharCode(table.getUint8(start + offset));
    else
      for (let offset = 0; offset + 1 < length; offset += 2)
        value += String.fromCharCode(table.getUint16(start + offset));
    best = { rank, value: value.trim() };
  }
  return best?.value || null;
}

function axesOf(table: DataView | undefined, names: DataView | undefined): FontAxis[] {
  if (!table || table.byteLength < 16) return [];
  const start = table.getUint16(4);
  const count = table.getUint16(8);
  const size = table.getUint16(10);
  const axes: FontAxis[] = [];
  for (let index = 0; index < count; index++) {
    const record = start + index * size;
    // Hidden axes (flag 0x1) are for the font's own use, not a user control.
    if (table.getUint16(record + 16) & 0x1) continue;
    const min = table.getInt32(record + 4) / 65536;
    const max = table.getInt32(record + 12) / 65536;
    if (!(min < max)) continue;
    axes.push({
      tag: tagAt(table, record),
      name: nameOf(names, table.getUint16(record + 18)),
      min,
      default: table.getInt32(record + 8) / 65536,
      max,
    });
  }
  return axes;
}

/**
 * The OpenType features (GSUB and GPOS FeatureLists) and visible `fvar` axes of a TrueType,
 * OpenType, collection (first face), WOFF or WOFF2 file. null when the file can't be read here.
 */
export async function readFontFileInfo(
  source: FontByteSource,
  decompress: FontDecompress = streamDecompress,
): Promise<FontFileInfo | null> {
  try {
    if (source.size < 12) return null;
    const signature = tagAt(viewOf(await source.read(0, 4)), 0);
    let tables: Tables | null;
    if (signature === "wOF2") tables = await woff2Tables(source, decompress);
    else if (signature === "wOFF") tables = await woffTables(source, decompress);
    else if (signature === "ttcf")
      tables = await sfntTables(source, viewOf(await source.read(12, 4)).getUint32(0));
    else if (signature === "OTTO" || signature === "true" || signature === "\0\x01\0\0")
      tables = await sfntTables(source, 0);
    else return null;
    if (!tables) return null;
    const features = new Set<string>();
    featureTags(tables.GSUB, features);
    featureTags(tables.GPOS, features);
    return { features, axes: axesOf(tables.fvar, tables.name) };
  } catch {
    return null;
  }
}

/** Several faces of one family as one: features joined, axis ranges widened. */
export function mergeFontFileInfo(infos: readonly FontFileInfo[]): FontFileInfo | null {
  if (infos.length === 0) return null;
  const features = new Set(infos.flatMap((info) => [...info.features]));
  const axes = new Map<string, FontAxis>();
  for (const axis of infos.flatMap((info) => info.axes)) {
    const seen = axes.get(axis.tag);
    axes.set(
      axis.tag,
      seen
        ? { ...seen, min: Math.min(seen.min, axis.min), max: Math.max(seen.max, axis.max) }
        : axis,
    );
  }
  return { features, axes: [...axes.values()] };
}
