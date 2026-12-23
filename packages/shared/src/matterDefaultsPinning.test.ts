import { describe, expect, it } from "vite-plus/test";
import {
  applyObjectDefaultPins,
  parsePinMarker,
  planDefaultPins,
  serializePinMarker,
  type ObjectDefaultPin,
} from "./matterDefaultsPinning.ts";

describe("matterDefaultsPinning", () => {
  const samplePins: readonly ObjectDefaultPin[] = [
    { id: "prompt-suggestions-v1", path: ["promptSuggestionsEnabled"], legacyDefault: true },
    {
      id: "worktree-after-days-v1",
      path: ["storageCleanup", "worktreeAfterDays"],
      legacyDefault: 14,
    },
  ];

  it("treats a brand-new install as getting new defaults while recording evaluated IDs", () => {
    const plan = planDefaultPins({
      marker: null,
      isExistingPrePinInstall: false,
      pins: samplePins,
    });
    expect(plan.toApply).toEqual([]);
    expect(plan.nextEvaluated).toEqual(["prompt-suggestions-v1", "worktree-after-days-v1"]);
    expect(plan.markerChanged).toBe(true);
  });

  it("applies all pins once on a pre-pin existing install", () => {
    const plan = planDefaultPins({
      marker: null,
      isExistingPrePinInstall: true,
      pins: samplePins,
    });
    expect(plan.toApply).toEqual(samplePins);
    expect(plan.nextEvaluated).toEqual(["prompt-suggestions-v1", "worktree-after-days-v1"]);
    expect(plan.markerChanged).toBe(true);
  });

  it("applies only newly introduced pins on later upgrades once the marker exists", () => {
    const marker = parsePinMarker(serializePinMarker(["prompt-suggestions-v1"]));
    expect(marker).toEqual({ version: 1, evaluated: ["prompt-suggestions-v1"] });

    const plan = planDefaultPins({
      marker,
      isExistingPrePinInstall: false,
      pins: samplePins,
    });
    expect(plan.toApply).toEqual([samplePins[1]]);
    expect(plan.nextEvaluated).toEqual(["prompt-suggestions-v1", "worktree-after-days-v1"]);
    expect(plan.markerChanged).toBe(true);

    const steady = planDefaultPins({
      marker: parsePinMarker(serializePinMarker(plan.nextEvaluated)),
      isExistingPrePinInstall: false,
      pins: samplePins,
    });
    expect(steady.toApply).toEqual([]);
    expect(steady.markerChanged).toBe(false);
  });

  it("pins missing keys while preserving explicit user values including false and null", () => {
    const result = applyObjectDefaultPins(
      {
        promptSuggestionsEnabled: false,
        storageCleanup: { worktreeAfterDays: null, worktreeOnMerge: false },
      },
      samplePins,
    );
    expect(result.changed).toBe(false);
    expect(result.next).toEqual({
      promptSuggestionsEnabled: false,
      storageCleanup: { worktreeAfterDays: null, worktreeOnMerge: false },
    });

    const nested = applyObjectDefaultPins({ storageCleanup: { logsAfterDays: 7 } }, samplePins);
    expect(nested.changed).toBe(true);
    expect(nested.next).toEqual({
      promptSuggestionsEnabled: true,
      storageCleanup: { logsAfterDays: 7, worktreeAfterDays: 14 },
    });
  });

  it("rejects malformed marker JSON", () => {
    expect(parsePinMarker(null)).toBeNull();
    expect(parsePinMarker("not-json")).toBeNull();
    expect(parsePinMarker('{"version":2,"evaluated":[]}')).toBeNull();
  });
});
