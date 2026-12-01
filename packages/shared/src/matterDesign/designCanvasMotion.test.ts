import { describe, expect, it } from "vite-plus/test";
import {
  designAnimations,
  designHasTransition,
  designKeyframesCss,
  isDesignKeyframesName,
  mergeDesignKeyframes,
} from "./designCanvasMotion.ts";

const styles = (entries: Record<string, string>) => new Map(Object.entries(entries));

describe("designCanvasMotion", () => {
  it("reads keyframes names and durations from animation values", () => {
    expect(
      designAnimations(
        styles({
          animation: "rise 300ms cubic-bezier(0.2, 0, 0, 1) both, spin 2s linear infinite",
        }),
      ),
    ).toEqual([
      { name: "rise", durationMs: 300 },
      { name: "spin", durationMs: 2000 },
    ]);
    expect(
      designAnimations(styles({ "animation-name": "a, b", "animation-duration": ".5s" })),
    ).toEqual([
      { name: "a", durationMs: 500 },
      { name: "b", durationMs: 500 },
    ]);
    expect(designAnimations(styles({ animation: "none" }))).toEqual([]);
  });

  it("tells a playable transition from none", () => {
    expect(designHasTransition(styles({ transition: "opacity .2s ease-out" }))).toBe(true);
    expect(designHasTransition(styles({ transition: "none" }))).toBe(false);
    expect(designHasTransition(styles({ transition: "opacity 0s" }))).toBe(false);
  });

  it("refuses keyframes names that read as animation keywords", () => {
    expect(isDesignKeyframesName("fade-in")).toBe(true);
    expect(isDesignKeyframesName("ease")).toBe(false);
    expect(isDesignKeyframesName("9lives")).toBe(false);
  });

  it("merges keyframes by name and writes them as CSS", () => {
    const fade = { name: "fade", steps: [{ offsets: "0%,50%", style: "opacity:0" }] };
    const spin = { name: "spin", steps: [{ offsets: "100%", style: "rotate:1turn" }] };
    expect(
      mergeDesignKeyframes([fade], [spin, { ...fade, steps: [] }], []).map((r) => r.name),
    ).toEqual(["fade", "spin"]);
    expect(mergeDesignKeyframes([fade, spin], [], ["fade"])).toEqual([spin]);
    expect(designKeyframesCss([fade])).toBe("@keyframes fade {\n  0%, 50% { opacity:0 }\n}");
  });
});
