import { describe, expect, it } from "vite-plus/test";
import {
  DESIGN_IMAGE_SHADER_TYPES,
  designShaderComponentName,
  designShaderParamsProblem,
  isDesignShaderAttributeAllowed,
  normalizeDesignShaderParams,
  parseDesignShaderColor,
  readDesignShaderLayer,
  resolveDesignShaderParams,
} from "./designCanvasShaders.ts";

describe("parseDesignShaderColor", () => {
  it("reads hex, rgb() and hsl() as canonical lowercase hex, alpha only when not opaque", () => {
    const cases: Array<[input: unknown, expected: string | null]> = [
      ["#ABC", "#aabbcc"],
      ["#abcf", "#aabbcc"],
      ["#abc8", "#aabbcc88"],
      ["  #FF5500 ", "#ff5500"],
      ["#ff550080", "#ff550080"],
      ["#ff5500ff", "#ff5500"],
      ["transparent", "#00000000"],
      ["rgb(255, 85, 0)", "#ff5500"],
      ["RGB(255 85 0)", "#ff5500"],
      ["rgba(255, 85, 0, 0.5)", "#ff550080"],
      ["rgb(255 85 0 / 50%)", "#ff550080"],
      ["rgb(100%, 0%, 0%)", "#ff0000"],
      ["rgb(300, -5, 0)", "#ff0000"],
      ["rgba(0, 0, 0, 2)", "#000000"],
      ["rgba(0, 0, 0, -1)", "#00000000"],
      ["hsl(120, 100%, 50%)", "#00ff00"],
      ["hsl(240deg 100% 50%)", "#0000ff"],
      ["hsl(-120 100% 50%)", "#0000ff"],
      ["hsla(0, 0%, 100%, 0.25)", "#ffffff40"],
      ["hsl(0 0% 100% / 25%)", "#ffffff40"],
    ];
    for (const [input, expected] of cases)
      expect(parseDesignShaderColor(input), String(input)).toBe(expected);
  });

  it("refuses names, variables, broken syntax and non-strings", () => {
    for (const input of [
      "red",
      "var(--accent)",
      "#ggg",
      "#12345",
      "rgb(1, 2)",
      "rgb(1, 2, 3, 4, 5)",
      "rgb(a, b, c)",
      "hsl(120, 100, 50)",
      "hsl(0.5turn 100% 50%)",
      "oklch(0.7 0.1 200)",
      "",
      0xff0000,
      null,
      ["#fff"],
    ])
      expect(parseDesignShaderColor(input), JSON.stringify(input)).toBeNull();
  });
});

describe("normalizeDesignShaderParams", () => {
  it("keeps valid params in catalog order, own params first, then sizing", () => {
    const { params, dropped } = normalizeDesignShaderParams("mesh-gradient", {
      scale: 1.5,
      swirl: 0.2,
      fit: "cover",
      distortion: 0.5,
      colors: ["#FFF", "rgb(0, 0, 0)"],
    });
    expect(dropped).toEqual([]);
    expect(Object.keys(params)).toEqual(["colors", "distortion", "swirl", "fit", "scale"]);
    expect(params).toEqual({
      colors: ["#ffffff", "#000000"],
      distortion: 0.5,
      swirl: 0.2,
      fit: "cover",
      scale: 1.5,
    });
    // The same params in another order serialize the same.
    const reordered = normalizeDesignShaderParams("mesh-gradient", {
      colors: ["#ffffff", "#000000"],
      scale: 1.5,
      fit: "cover",
      distortion: 0.5,
      swirl: 0.2,
    });
    expect(JSON.stringify(reordered.params)).toBe(JSON.stringify(params));
  });

  it("clamps numbers to their range and reports each clamp", () => {
    const { params, dropped } = normalizeDesignShaderParams("mesh-gradient", {
      distortion: 2,
      swirl: -1,
      rotation: 720,
      grainMixer: 0.123456,
    });
    expect(params).toEqual({ distortion: 1, swirl: 0, grainMixer: 0.1235, rotation: 360 });
    expect(dropped).toEqual([
      "Clamped shader param distortion to 1 (0 to 1)",
      "Clamped shader param swirl to 0 (0 to 1)",
      "Clamped shader param rotation to 360 (0 to 360)",
    ]);
  });

  it("drops unknown params and values of the wrong kind, keeping the rest", () => {
    const { params, dropped } = normalizeDesignShaderParams(
      "dithering",
      JSON.parse(
        '{"__proto__":{"x":1},"colors":["#fff"],"colorBack":"red","size":"4","shape":"cube","type":"2x2","speed":1}',
      ),
    );
    expect(params).toEqual({ type: "2x2" });
    expect(Object.getPrototypeOf(params)).toBe(Object.prototype);
    expect(dropped).toEqual([
      "Dropped shader param __proto__: Dithering has no such param",
      "Dropped shader param colors: Dithering has no such param",
      "Dropped shader param speed: Dithering has no such param",
      "Dropped shader param colorBack: expected a hex, rgb() or hsl() colour",
      "Dropped shader param shape: expected one of simplex, warp, dots, wave, ripple, swirl, sphere",
      "Dropped shader param size: expected a number from 0.5 to 20",
    ]);
    expect(
      normalizeDesignShaderParams("halftone-dots", { inverted: "true", originalColors: true }),
    ).toEqual({
      params: { originalColors: true },
      dropped: ["Dropped shader param inverted: expected true or false"],
    });
    expect(normalizeDesignShaderParams("mesh-gradient", undefined)).toEqual({
      params: {},
      dropped: [],
    });
    for (const raw of [[], "colors", 3])
      expect(normalizeDesignShaderParams("mesh-gradient", raw)).toEqual({
        params: {},
        dropped: ["Dropped shader params: not a JSON object"],
      });
  });

  it("trims colour lists to the shader's maximum and drops unreadable colours", () => {
    const seven = ["#111", "#222", "#333", "#444", "#555", "#666", "#777"];
    expect(normalizeDesignShaderParams("voronoi", { colors: seven })).toEqual({
      params: { colors: ["#111111", "#222222", "#333333", "#444444", "#555555"] },
      dropped: ["Kept the first 5 colours of colors (the shader's maximum)"],
    });
    expect(normalizeDesignShaderParams("voronoi", { colors: ["#fff", "red", 4] })).toEqual({
      params: { colors: ["#ffffff"] },
      dropped: ["Dropped 2 unreadable colour(s) in colors"],
    });
    expect(normalizeDesignShaderParams("voronoi", { colors: ["red"] })).toEqual({
      params: {},
      dropped: [
        "Dropped 1 unreadable colour(s) in colors",
        "Dropped shader param colors: needs at least one colour",
      ],
    });
    expect(normalizeDesignShaderParams("voronoi", { colors: "#fff" }).dropped).toEqual([
      "Dropped shader param colors: expected a list of colours",
    ]);
  });

  it("takes an image only as a work asset reference", () => {
    expect(
      normalizeDesignShaderParams("halftone-dots", { image: "matter-asset:photo_01" }).params,
    ).toEqual({ image: "matter-asset:photo_01" });
    for (const image of [
      "https://example.com/a.png",
      "data:image/png;base64,iVBORw0KGgo=",
      "matter-asset:../secret",
      "matter-asset:",
      "matter-asset:a b",
      `matter-asset:${"a".repeat(81)}`,
      42,
    ])
      expect(normalizeDesignShaderParams("halftone-dots", { image }), String(image)).toEqual({
        params: {},
        dropped: [
          "Dropped shader param image: expected matter-asset:ID (import images with design_import_asset)",
        ],
      });
    expect(
      normalizeDesignShaderParams("mesh-gradient", { image: "matter-asset:a" }).dropped,
    ).toEqual(["Dropped shader param image: Mesh gradient has no such param"]);
  });
});

describe("shader layers as stored", () => {
  it("reads a layer's attributes, filling speed and frame from the catalog", () => {
    expect(
      readDesignShaderLayer({
        type: "mesh-gradient",
        params: '{"distortion":3,"bogus":1}',
        speed: "9",
        frame: "1200",
      }),
    ).toEqual({ type: "mesh-gradient", params: { distortion: 1 }, speed: 4, frame: 1200 });
    expect(readDesignShaderLayer({ type: "god-rays" })).toEqual({
      type: "god-rays",
      params: {},
      speed: 0.75,
      frame: 0,
    });
    expect(readDesignShaderLayer({ type: "waves", params: "not json", speed: "x" })).toEqual({
      type: "waves",
      params: {},
      speed: 0,
      frame: 0,
    });
    expect(readDesignShaderLayer({ type: "plasma" })).toBeNull();
    expect(readDesignShaderLayer({})).toBeNull();
  });

  it("resolves defaults for every param but the image", () => {
    const resolved = resolveDesignShaderParams("halftone-dots", { size: 0.2 });
    expect(resolved).toMatchObject({ size: 0.2, colorBack: "#f2f1e8", fit: "cover", scale: 1 });
    expect(resolved).not.toHaveProperty("image");
  });

  it("allows only exact stored values and names the first problem with params", () => {
    expect(isDesignShaderAttributeAllowed("type", "mesh-gradient")).toBe(true);
    expect(isDesignShaderAttributeAllowed("type", "plasma")).toBe(false);
    expect(isDesignShaderAttributeAllowed("speed", "-4")).toBe(true);
    for (const speed of ["4.5", "", " ", "fast", "Infinity"])
      expect(isDesignShaderAttributeAllowed("speed", speed), speed).toBe(false);
    expect(isDesignShaderAttributeAllowed("frame", "10000000")).toBe(true);
    expect(isDesignShaderAttributeAllowed("frame", "-1")).toBe(false);
    expect(isDesignShaderAttributeAllowed("params", "{}")).toBe(true);
    for (const params of ["[]", "null", "{", `{"a":"${"x".repeat(4000)}"}`])
      expect(isDesignShaderAttributeAllowed("params", params), params.slice(0, 8)).toBe(false);
    expect(isDesignShaderAttributeAllowed("src", "x")).toBe(false);

    expect(designShaderParamsProblem("mesh-gradient", undefined)).toBeNull();
    expect(designShaderParamsProblem("mesh-gradient", '{"distortion":0.5}')).toBeNull();
    expect(designShaderParamsProblem("mesh-gradient", '{"distortion":2}')).toBe(
      "Invalid shader params: Clamped shader param distortion to 1 (0 to 1).",
    );
    expect(designShaderParamsProblem("mesh-gradient", "{")).toBe(
      "Shader params are not valid JSON.",
    );
    expect(designShaderParamsProblem("plasma", "{}")).toBe('Unknown shader type "plasma".');
  });

  it("names each shader's React component and knows which filter an image", () => {
    expect(designShaderComponentName("mesh-gradient")).toBe("MeshGradient");
    expect(designShaderComponentName("halftone-cmyk")).toBe("HalftoneCmyk");
    expect(designShaderComponentName("heatmap")).toBe("Heatmap");
    expect([...DESIGN_IMAGE_SHADER_TYPES].toSorted()).toEqual([
      "fluted-glass",
      "gem-smoke",
      "halftone-cmyk",
      "halftone-dots",
      "heatmap",
      "image-dithering",
      "lens-distortion",
      "liquid-metal",
      "paper-texture",
      "water",
    ]);
  });
});
