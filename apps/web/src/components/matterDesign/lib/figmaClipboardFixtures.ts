// Test fixtures for Figma clipboard pastes: a Kiwi encoder, a hand-written schema with the
// documented NodeChange fields the mapper reads, and Figma's clipboard HTML around the result.
// No real Figma payload is committed.

import { deflateSync, zlibSync } from "fflate";
import {
  KIWI_KINDS,
  KIWI_NATIVE_TYPES,
  type KiwiDefinition,
  type KiwiSchema,
  type KiwiValue,
} from "./kiwi";

class KiwiWriter {
  readonly bytes: number[] = [];
  byte(value: number) {
    this.bytes.push(value & 255);
  }
  varUint(value: number) {
    let rest = value >>> 0;
    do {
      const byte = rest & 127;
      rest >>>= 7;
      this.byte(rest ? byte | 128 : byte);
    } while (rest);
  }
  varInt(value: number) {
    this.varUint((value << 1) ^ (value >> 31));
  }
  varFloat(value: number) {
    const scratch = new DataView(new ArrayBuffer(4));
    scratch.setFloat32(0, value, true);
    const bits = ((scratch.getUint32(0, true) >>> 23) | (scratch.getUint32(0, true) << 9)) >>> 0;
    if ((bits & 255) === 0) return this.byte(0);
    for (let shift = 0; shift < 32; shift += 8) this.byte(bits >>> shift);
  }
  string(value: string) {
    for (const byte of new TextEncoder().encode(value)) this.byte(byte);
    this.byte(0);
  }
  varUint64(value: bigint) {
    let rest = value;
    for (let at = 0; at < 8 && rest > 127n; at++) {
      this.byte(Number(rest & 127n) | 128);
      rest >>= 7n;
    }
    this.byte(Number(rest));
  }
  result() {
    return Uint8Array.from(this.bytes);
  }
}

export function encodeKiwiSchema(schema: KiwiSchema): Uint8Array {
  const writer = new KiwiWriter();
  const index = new Map(schema.definitions.map((definition, at) => [definition.name, at]));
  writer.varUint(schema.definitions.length);
  for (const definition of schema.definitions) {
    writer.string(definition.name);
    writer.byte(KIWI_KINDS.indexOf(definition.kind));
    writer.varUint(definition.fields.length);
    for (const field of definition.fields) {
      writer.string(field.name);
      const native = (KIWI_NATIVE_TYPES as readonly string[]).indexOf(field.type);
      writer.varInt(
        definition.kind === "ENUM" ? 0 : native >= 0 ? ~native : index.get(field.type)!,
      );
      writer.byte(field.isArray ? 1 : 0);
      writer.varUint(field.value);
    }
  }
  return writer.result();
}

export function encodeKiwiMessage(schema: KiwiSchema, root: string, value: unknown): Uint8Array {
  const writer = new KiwiWriter();
  const byName = new Map(schema.definitions.map((definition) => [definition.name, definition]));
  const single = (type: string, item: unknown): void => {
    switch (type) {
      case "bool":
        return writer.byte(item ? 1 : 0);
      case "byte":
        return writer.byte(item as number);
      case "int":
        return writer.varInt(item as number);
      case "uint":
        return writer.varUint(item as number);
      case "float":
        return writer.varFloat(item as number);
      case "string":
        return writer.string(item as string);
      case "int64": {
        const signed = BigInt(item as number);
        return writer.varUint64(signed < 0n ? (-signed << 1n) - 1n : signed << 1n);
      }
      case "uint64":
        return writer.varUint64(BigInt(item as number));
    }
    definition(byName.get(type)!, item);
  };
  const definition = (def: KiwiDefinition, item: unknown) => {
    if (def.kind === "ENUM") {
      const field = def.fields.find((entry) => entry.name === item);
      if (!field) throw new Error(`${String(item)} is not a ${def.name}`);
      return writer.varUint(field.value);
    }
    const record = item as Record<string, unknown>;
    for (const field of def.fields) {
      const fieldValue = record[field.name];
      if (fieldValue === undefined) {
        if (def.kind === "STRUCT") throw new Error(`${def.name}.${field.name} is required`);
        continue;
      }
      if (def.kind === "MESSAGE") writer.varUint(field.value);
      if (!field.isArray) single(field.type, fieldValue);
      else if (field.type === "byte") {
        const bytes = fieldValue as Uint8Array;
        writer.varUint(bytes.length);
        for (const byte of bytes) writer.byte(byte);
      } else {
        const list = fieldValue as unknown[];
        writer.varUint(list.length);
        for (const entry of list) single(field.type, entry);
      }
    }
    if (def.kind === "MESSAGE") writer.varUint(0);
  };
  definition(byName.get(root)!, value);
  return writer.result();
}

/** A schema from `name: [kind, fields]`; fields are `name:Type` or `name:Type[]`, numbered from 1. */
export function kiwiSchema(
  spec: Record<string, ["ENUM" | "STRUCT" | "MESSAGE", string[]]>,
): KiwiSchema {
  return {
    definitions: Object.entries(spec).map(([name, [kind, fields]]) => ({
      name,
      kind,
      fields: fields.map((field, at) => {
        const [fieldName, type = ""] = field.split(":");
        return {
          name: fieldName!,
          type: type.replace("[]", ""),
          isArray: type.endsWith("[]"),
          value: kind === "ENUM" ? at : at + 1,
        };
      }),
    })),
  };
}

const enumOf = (...names: string[]): ["ENUM", string[]] => ["ENUM", names];

/** The NodeChange fields Figma documents and the mapper reads, in a schema of their own. */
export const FIGMA_TEST_SCHEMA = kiwiSchema({
  MessageType: enumOf("JOIN_START", "NODE_CHANGES"),
  NodePhase: enumOf("CREATED", "REMOVED"),
  NodeType: enumOf(
    "NONE",
    "DOCUMENT",
    "CANVAS",
    "GROUP",
    "FRAME",
    "BOOLEAN_OPERATION",
    "VECTOR",
    "STAR",
    "LINE",
    "ELLIPSE",
    "RECTANGLE",
    "REGULAR_POLYGON",
    "ROUNDED_RECTANGLE",
    "TEXT",
    "SLICE",
    "SYMBOL",
    "INSTANCE",
    "STICKY",
  ),
  PaintType: enumOf(
    "SOLID",
    "GRADIENT_LINEAR",
    "GRADIENT_RADIAL",
    "GRADIENT_ANGULAR",
    "GRADIENT_DIAMOND",
    "IMAGE",
  ),
  BlendMode: enumOf("PASS_THROUGH", "NORMAL", "DARKEN", "MULTIPLY", "SCREEN"),
  StackMode: enumOf("NONE", "HORIZONTAL", "VERTICAL"),
  StackJustify: enumOf("MIN", "CENTER", "MAX", "SPACE_EVENLY", "SPACE_BETWEEN"),
  StackAlign: enumOf("MIN", "CENTER", "MAX", "BASELINE"),
  StackSize: enumOf("FIXED", "RESIZE_TO_FIT", "RESIZE_TO_FIT_WITH_IMPLICIT_SIZE"),
  StackPositioning: enumOf("AUTO", "ABSOLUTE"),
  StackCounterAlign: enumOf("AUTO", "STRETCH"),
  TextAlignHorizontal: enumOf("LEFT", "CENTER", "RIGHT", "JUSTIFIED"),
  TextAlignVertical: enumOf("TOP", "CENTER", "BOTTOM"),
  TextAutoResize: enumOf("NONE", "WIDTH_AND_HEIGHT", "HEIGHT"),
  NumberUnits: enumOf("RAW", "PIXELS", "PERCENT"),
  TextCase: enumOf("ORIGINAL", "UPPER", "LOWER", "TITLE"),
  TextDecoration: enumOf("NONE", "UNDERLINE", "STRIKETHROUGH"),
  EffectType: enumOf("INNER_SHADOW", "DROP_SHADOW", "FOREGROUND_BLUR", "BACKGROUND_BLUR"),
  StrokeAlign: enumOf("CENTER", "INSIDE", "OUTSIDE"),
  WindingRule: enumOf("NONZERO", "ODD"),
  GUID: ["STRUCT", ["sessionID:uint", "localID:uint"]],
  Color: ["STRUCT", ["r:float", "g:float", "b:float", "a:float"]],
  Vector: ["STRUCT", ["x:float", "y:float"]],
  Matrix: [
    "STRUCT",
    ["m00:float", "m01:float", "m02:float", "m10:float", "m11:float", "m12:float"],
  ],
  FontName: ["STRUCT", ["family:string", "style:string", "postscript:string"]],
  Number: ["STRUCT", ["value:float", "units:NumberUnits"]],
  ParentIndex: ["MESSAGE", ["guid:GUID", "position:string"]],
  ColorStop: ["STRUCT", ["color:Color", "position:float"]],
  Paint: [
    "MESSAGE",
    [
      "type:PaintType",
      "color:Color",
      "opacity:float",
      "visible:bool",
      "blendMode:BlendMode",
      "stops:ColorStop[]",
      "transform:Matrix",
    ],
  ],
  Effect: [
    "MESSAGE",
    [
      "type:EffectType",
      "color:Color",
      "offset:Vector",
      "radius:float",
      "visible:bool",
      "spread:float",
    ],
  ],
  Path: ["MESSAGE", ["windingRule:WindingRule", "commandsBlob:uint", "styleID:uint"]],
  VectorData: ["MESSAGE", ["vectorNetworkBlob:uint", "normalizedSize:Vector"]],
  TextData: [
    "MESSAGE",
    ["characters:string", "characterStyleIDs:uint[]", "styleOverrideTable:NodeChange[]"],
  ],
  GUIDPath: ["MESSAGE", ["guids:GUID[]"]],
  SymbolData: ["MESSAGE", ["symbolID:GUID", "symbolOverrides:NodeChange[]"]],
  NodeChange: [
    "MESSAGE",
    [
      "guid:GUID",
      "phase:NodePhase",
      "parentIndex:ParentIndex",
      "type:NodeType",
      "name:string",
      "visible:bool",
      "opacity:float",
      "blendMode:BlendMode",
      "size:Vector",
      "transform:Matrix",
      "fillPaints:Paint[]",
      "strokePaints:Paint[]",
      "strokeWeight:float",
      "strokeAlign:StrokeAlign",
      "cornerRadius:float",
      "effects:Effect[]",
      "frameMaskDisabled:bool",
      "mask:bool",
      "stackMode:StackMode",
      "stackSpacing:float",
      "stackHorizontalPadding:float",
      "stackVerticalPadding:float",
      "stackPaddingRight:float",
      "stackPaddingBottom:float",
      "stackPrimaryAlignItems:StackJustify",
      "stackCounterAlignItems:StackAlign",
      "stackPrimarySizing:StackSize",
      "stackCounterSizing:StackSize",
      "stackChildPrimaryGrow:float",
      "stackChildAlignSelf:StackCounterAlign",
      "stackPositioning:StackPositioning",
      "textData:TextData",
      "fontSize:float",
      "fontName:FontName",
      "lineHeight:Number",
      "letterSpacing:Number",
      "textCase:TextCase",
      "textDecoration:TextDecoration",
      "textAlignHorizontal:TextAlignHorizontal",
      "textAlignVertical:TextAlignVertical",
      "textAutoResize:TextAutoResize",
      "styleID:uint",
      "fillGeometry:Path[]",
      "strokeGeometry:Path[]",
      "vectorData:VectorData",
      "symbolData:SymbolData",
      "guidPath:GUIDPath",
      "internalOnly:bool",
      "overrideKey:GUID",
    ],
  ],
  Blob: ["MESSAGE", ["bytes:byte[]"]],
  Message: [
    "MESSAGE",
    ["type:MessageType", "sessionID:uint", "nodeChanges:NodeChange[]", "blobs:Blob[]"],
  ],
});

const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** A fig-kiwi buffer: magic, version, then each chunk as a length and its bytes. */
export function figKiwiBuffer(chunks: readonly Uint8Array[], version = 15): Uint8Array {
  const length = 12 + chunks.reduce((sum, chunk) => sum + 4 + chunk.length, 0);
  const bytes = new Uint8Array(length);
  bytes.set(new TextEncoder().encode("fig-kiwi"));
  const view = new DataView(bytes.buffer);
  view.setUint32(8, version, true);
  let at = 12;
  for (const chunk of chunks) {
    view.setUint32(at, chunk.length, true);
    bytes.set(chunk, at + 4);
    at += 4 + chunk.length;
  }
  return bytes;
}

/** Figma's clipboard `text/html` around a buffer. */
export const figmaHtml = (buffer: Uint8Array, meta: object = { fileKey: "test", pasteID: 1 }) =>
  `<meta charset="utf-8"><div><span data-metadata="<!--(figmeta)${base64(new TextEncoder().encode(JSON.stringify(meta)))}(/figmeta)-->"></span><span data-buffer="<!--(figma)${base64(buffer)}(/figma)-->"></span></div><span style="white-space:pre-wrap;">Copy</span>`;

/**
 * Figma's clipboard HTML for these node changes: the schema raw-deflated, the message raw-
 * deflated (or zlib, or `compress` for zstd, which the browser libraries only decode).
 */
export function figmaClipboardHtml(
  message: { nodeChanges: Record<string, KiwiValue | undefined>[]; blobs?: Uint8Array[] },
  compress: "deflate" | "zlib" | ((bytes: Uint8Array) => Uint8Array) = "deflate",
): string {
  const encoded = encodeKiwiMessage(FIGMA_TEST_SCHEMA, "Message", {
    type: "NODE_CHANGES",
    sessionID: 1,
    nodeChanges: message.nodeChanges,
    blobs: (message.blobs ?? []).map((bytes) => ({ bytes })),
  });
  const data =
    compress === "deflate"
      ? deflateSync(encoded)
      : compress === "zlib"
        ? zlibSync(encoded)
        : compress(encoded);
  return figmaHtml(figKiwiBuffer([deflateSync(encodeKiwiSchema(FIGMA_TEST_SCHEMA)), data]));
}

/** Path commands as Figma stores them: a command byte, then little-endian float32 points. */
export function figmaCommands(commands: readonly (["Z"] | [string, ...number[]])[]): Uint8Array {
  const codes: Record<string, number> = { Z: 0, M: 1, L: 2, Q: 3, C: 4 };
  const size = commands.reduce((sum, [, ...points]) => sum + 1 + points.length * 4, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let at = 0;
  for (const [letter, ...points] of commands) {
    bytes[at++] = codes[letter]!;
    for (const point of points as number[]) {
      view.setFloat32(at, point, true);
      at += 4;
    }
  }
  return bytes;
}
