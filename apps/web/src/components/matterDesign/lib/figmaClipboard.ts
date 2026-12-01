// Figma's clipboard: copying in Figma puts `text/html` on the clipboard holding a base64 JSON
// header between `(figmeta)` markers and a base64 "fig-kiwi" payload between `(figma)` markers.
// The payload is an 8-byte magic, a version, then length-prefixed compressed chunks: a Kiwi
// schema, then a `Message` of node changes encoded against it.

import { inflateSync, unzlibSync } from "fflate";
import { decompress as zstdDecompress } from "fzstd";
import { decodeKiwiMessage, decodeKiwiSchema, type KiwiValue } from "./kiwi";

const PAYLOAD_PATTERN = /\(figma\)([A-Za-z0-9+/=\s]+?)\(\/figma\)/;
const META_PATTERN = /\(figmeta\)([A-Za-z0-9+/=\s]+?)\(\/figmeta\)/;
/** Payloads larger than this (base64 characters) are not read. */
const MAX_PAYLOAD_CHARS = 64 * 1024 * 1024;
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];

export type FigmaClipboard = {
  /** The `(figmeta)` header (file key, paste ID), when it decodes. */
  meta: Record<string, unknown> | null;
  version: number;
  message: Record<string, KiwiValue>;
};

/** Whether pasted HTML came from Figma. */
export const hasFigmaPayload = (html: string) => html.includes("(figma)");

const base64Bytes = (text: string) =>
  Uint8Array.from(atob(text.replace(/\s+/g, "")), (char) => char.charCodeAt(0));

function decompressChunk(chunk: Uint8Array): Uint8Array {
  if (ZSTD_MAGIC.every((byte, at) => chunk[at] === byte)) return zstdDecompress(chunk);
  const zlib = chunk[0] === 0x78 && ((chunk[0]! << 8) | chunk[1]!) % 31 === 0;
  if (zlib) {
    try {
      return unzlibSync(chunk);
    } catch {
      // Raw deflate can start with these bytes too.
    }
  }
  return inflateSync(chunk);
}

/** The chunks of a fig-kiwi buffer, decompressed. */
export function readFigKiwi(bytes: Uint8Array): { version: number; chunks: Uint8Array[] } {
  const magic = new TextDecoder().decode(bytes.subarray(0, 8));
  if (!magic.startsWith("fig-")) throw new Error("Not a Figma clipboard payload");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12) throw new Error("Figma clipboard payload ends early");
  const version = view.getUint32(8, true);
  const chunks: Uint8Array[] = [];
  for (let at = 12; at + 4 <= bytes.length;) {
    const length = view.getUint32(at, true);
    at += 4;
    if (at + length > bytes.length) throw new Error("Figma clipboard payload ends early");
    chunks.push(decompressChunk(bytes.subarray(at, at + length)));
    at += length;
  }
  if (chunks.length < 2) throw new Error("Figma clipboard payload has no data");
  return { version, chunks };
}

/** Decodes Figma's clipboard HTML; throws when the payload is present but unreadable. */
export function readFigmaClipboard(html: string): FigmaClipboard | null {
  const payload = PAYLOAD_PATTERN.exec(html)?.[1];
  if (!payload) return null;
  if (payload.length > MAX_PAYLOAD_CHARS) throw new Error("Figma clipboard payload is too large");
  let meta: Record<string, unknown> | null = null;
  const metaText = META_PATTERN.exec(html)?.[1];
  if (metaText)
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(base64Bytes(metaText)));
      if (parsed && typeof parsed === "object") meta = parsed as Record<string, unknown>;
    } catch {
      meta = null;
    }
  const { version, chunks } = readFigKiwi(base64Bytes(payload));
  const schema = decodeKiwiSchema(chunks[0]!);
  return { meta, version, message: decodeKiwiMessage(schema, chunks[1]!, "Message") };
}
