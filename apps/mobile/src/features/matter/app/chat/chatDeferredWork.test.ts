import { describe, expect, it, vi } from "vite-plus/test";

import {
  createDeferredWorkAnchorDeduper,
  deferredWorkAnchorsKey,
  isDeferredWorkLoadOk,
} from "./chatDeferredWorkLogic";

describe("deferredWorkAnchorsKey", () => {
  it("normalizes empty and populated anchor ID lists", () => {
    expect(deferredWorkAnchorsKey(undefined)).toBe("");
    expect(deferredWorkAnchorsKey([])).toBe("");
    expect(deferredWorkAnchorsKey(["", "anchor-1", "", "anchor-2"])).toBe("anchor-1\nanchor-2");
  });
});

describe("isDeferredWorkLoadOk", () => {
  it("accepts loaded and noop successes and rejects errors or command failures", () => {
    expect(isDeferredWorkLoadOk({ _tag: "Success", value: { _tag: "loaded" } })).toBe(true);
    expect(isDeferredWorkLoadOk({ _tag: "Success", value: { _tag: "noop" } })).toBe(true);
    expect(isDeferredWorkLoadOk({ _tag: "Success", value: { _tag: "error" } })).toBe(false);
    expect(isDeferredWorkLoadOk({ _tag: "Failure" })).toBe(false);
  });
});

describe("createDeferredWorkAnchorDeduper", () => {
  it("coalesces concurrent loads for the same anchor and allows fresh retries after failure", async () => {
    const deduper = createDeferredWorkAnchorDeduper();
    const first = Promise.withResolvers<boolean>();
    const run = vi.fn(() => first.promise);

    const a = deduper.load("env\0thread\0anchor-1", run);
    const b = deduper.load("env\0thread\0anchor-1", run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(b).toBe(a);

    first.resolve(false);
    expect(await a).toBe(false);
    expect(await b).toBe(false);

    const retry = vi.fn(async () => true);
    expect(await deduper.load("env\0thread\0anchor-1", retry)).toBe(true);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("converts rejected or throwing loaders into false and clears in-flight state", async () => {
    const deduper = createDeferredWorkAnchorDeduper();
    expect(
      await deduper.load("env\0thread\0anchor-2", async () => {
        throw new Error("network");
      }),
    ).toBe(false);
    expect(
      await deduper.load("env\0thread\0anchor-2", () => {
        throw new Error("sync");
      }),
    ).toBe(false);
    expect(await deduper.load("env\0thread\0anchor-2", async () => true)).toBe(true);
  });
});
