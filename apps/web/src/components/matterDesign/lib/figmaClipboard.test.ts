// @effect-diagnostics nodeBuiltinImport:off -- zstd fixtures: fzstd only decompresses.
import * as NodeZlib from "node:zlib";
import { deflateSync } from "fflate";
import { describe, expect, it } from "vite-plus/test";
import { hasFigmaPayload, readFigKiwi, readFigmaClipboard } from "./figmaClipboard";
import {
  encodeKiwiMessage,
  encodeKiwiSchema,
  FIGMA_TEST_SCHEMA,
  figKiwiBuffer,
  figmaClipboardHtml,
  figmaHtml,
  kiwiSchema,
} from "./figmaClipboardFixtures";
import { decodeKiwiMessage, decodeKiwiSchema, KiwiReader } from "./kiwi";

const rectangle = {
  guid: { sessionID: 1, localID: 7 },
  type: "RECTANGLE",
  name: "Card",
  size: { x: 120, y: 80 },
};

describe("kiwi", () => {
  it("reads back the schema it was given", () => {
    expect(decodeKiwiSchema(encodeKiwiSchema(FIGMA_TEST_SCHEMA))).toEqual(FIGMA_TEST_SCHEMA);
  });

  it("round-trips every native type", () => {
    const schema = kiwiSchema({
      Kind: ["ENUM", ["A", "B"]],
      Point: ["STRUCT", ["x:float", "y:float"]],
      All: [
        "MESSAGE",
        [
          "flag:bool",
          "small:byte",
          "signed:int",
          "count:uint",
          "ratio:float",
          "label:string",
          "big:int64",
          "huge:uint64",
          "kind:Kind",
          "points:Point[]",
          "data:byte[]",
          "ids:uint[]",
        ],
      ],
    });
    const value = {
      flag: true,
      small: 200,
      signed: -123456,
      count: 4_000_000_000,
      ratio: -0.25,
      label: "Hé — 🎨",
      big: -9,
      huge: 2 ** 40,
      kind: "B",
      points: [
        { x: 0, y: 1.5 },
        { x: -3, y: 1e-3 },
      ],
      data: Uint8Array.of(0, 1, 255),
      ids: [0, 1, 300],
    };
    const decoded = decodeKiwiMessage(
      decodeKiwiSchema(encodeKiwiSchema(schema)),
      encodeKiwiMessage(schema, "All", value),
      "All",
    );
    expect(decoded).toEqual({
      ...value,
      points: [
        { x: 0, y: 1.5 },
        { x: -3, y: Math.fround(1e-3) },
      ],
    });
  });

  it("stores zero as one byte and other floats as four", () => {
    const schema = kiwiSchema({ F: ["STRUCT", ["value:float"]] });
    expect(encodeKiwiMessage(schema, "F", { value: 0 })).toHaveLength(1);
    expect(encodeKiwiMessage(schema, "F", { value: 2.5 })).toHaveLength(4);
    expect(new KiwiReader(encodeKiwiMessage(schema, "F", { value: 2.5 })).varFloat()).toBe(2.5);
  });

  it("refuses data that claims more than it holds", () => {
    const schema = kiwiSchema({ List: ["MESSAGE", ["ids:uint[]"]] });
    // Field 1 (`ids`), then a length of 1000 with no elements after it.
    expect(() => decodeKiwiMessage(schema, Uint8Array.of(1, 0xe8, 0x07), "List")).toThrow();
    expect(() => decodeKiwiMessage(schema, Uint8Array.of(9, 0), "List")).toThrow(/unknown field/);
    expect(() => decodeKiwiSchema(Uint8Array.of(0xff, 0xff, 0xff, 0x0f))).toThrow();
  });

  it("keeps a field named __proto__ an ordinary key", () => {
    const schema = kiwiSchema({ Odd: ["MESSAGE", ["__proto__:string"]] });
    const decoded = decodeKiwiMessage(
      schema,
      encodeKiwiMessage(schema, "Odd", { ["__proto__"]: "x" }),
      "Odd",
    );
    expect(Object.getPrototypeOf(decoded)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(decoded, "__proto__")?.value).toBe("x");
  });
});

describe("Figma clipboard", () => {
  it("finds the payload in Figma's HTML and nowhere else", () => {
    expect(hasFigmaPayload(figmaClipboardHtml({ nodeChanges: [rectangle] }))).toBe(true);
    expect(hasFigmaPayload("<p>Hello</p>")).toBe(false);
    expect(readFigmaClipboard("<p>Hello</p>")).toBeNull();
  });

  it.each([
    ["raw deflate", "deflate" as const],
    ["zlib", "zlib" as const],
    ["zstd", (bytes: Uint8Array) => new Uint8Array(NodeZlib.zstdCompressSync(bytes))],
  ])("decodes a message compressed with %s", (_name, compress) => {
    const clipboard = readFigmaClipboard(
      figmaClipboardHtml({ nodeChanges: [rectangle] }, compress),
    );
    expect(clipboard?.meta).toEqual({ fileKey: "test", pasteID: 1 });
    expect(clipboard?.version).toBe(15);
    expect(clipboard?.message).toMatchObject({
      type: "NODE_CHANGES",
      nodeChanges: [{ type: "RECTANGLE", name: "Card", size: { x: 120, y: 80 } }],
    });
  });

  it("reads the payload when the browser escaped the comment inside the attribute", () => {
    const html = figmaClipboardHtml({ nodeChanges: [rectangle] })
      .replaceAll("<!--", "&lt;!--")
      .replaceAll("-->", "--&gt;");
    expect(readFigmaClipboard(html)?.message.nodeChanges).toHaveLength(1);
  });

  it("throws on a payload that is not fig-kiwi or is cut short", () => {
    expect(() => readFigmaClipboard(figmaHtml(new TextEncoder().encode("not-figma-data")))).toThrow(
      /Not a Figma/,
    );
    const schema = deflateSync(encodeKiwiSchema(FIGMA_TEST_SCHEMA));
    const whole = figKiwiBuffer([schema, deflateSync(Uint8Array.of(0))]);
    expect(() => readFigKiwi(whole.subarray(0, whole.length - 2))).toThrow(/ends early/);
    expect(() => readFigKiwi(figKiwiBuffer([schema]))).toThrow(/no data/);
  });
});
