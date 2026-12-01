// @effect-diagnostics nodeBuiltinImport:off -- node:vm runs the page expressions on a fake window.
import * as NodeVM from "node:vm";
import { it } from "@effect/vitest";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import { previewSnapshotStashExpression } from "@t3tools/shared/matterDesign/previewSnapshotCapture";
import * as Effect from "effect/Effect";
import { expect } from "vite-plus/test";

import fixture from "../../../matter/design/previewSnapshot.fixture.json" with { type: "json" };
import { capturePreviewSnapshot } from "./previewImport.ts";

const KEY = "matterSnapshot_test";

/**
 * The preview's evaluate over a fake page: the capture itself needs a DOM (see the browser
 * test), so its expression stashes the fixture; reads and cleanup run for real on `window`.
 */
function fakePage(options: { failRead?: number } = {}) {
  const window: Record<string, unknown> = {};
  const calls: string[] = [];
  const stashed = { length: 0 };
  let reads = 0;
  const evaluate = (expression: string) =>
    Effect.suspend(() => {
      if (expression === previewSnapshotStashExpression(KEY)) {
        calls.push("capture");
        const json = JSON.stringify(fixture).replace(
          /[\u007f-\uffff]/g,
          (char) => `\\u${`000${char.charCodeAt(0).toString(16)}`.slice(-4)}`,
        );
        window[KEY] = json;
        stashed.length = json.length;
        return Effect.succeed({ length: json.length });
      }
      if (expression.includes("btoa")) {
        calls.push("read");
        if (++reads === options.failRead)
          return Effect.fail(
            new OrchestratorMcpFailure({ code: "invalid_request", message: "tab closed" }),
          );
      } else calls.push("cleanup");
      return Effect.succeed(NodeVM.runInNewContext(expression, { window, btoa }) as unknown);
    });
  return { window, calls, stashed, evaluate };
}

it.effect("reads the stashed snapshot back in slices and removes it from the page", () =>
  Effect.gen(function* () {
    const page = fakePage();
    const snapshot = yield* capturePreviewSnapshot(page.evaluate, KEY, 2000);
    expect(snapshot.title).toBe("Pricing — Acme");
    expect(snapshot.root.children?.length).toBe(1);
    // Non-ASCII text (the title's dash) crossed as \u escapes, so every slice is plain base64.
    expect(page.calls).toEqual([
      "capture",
      ...Array.from({ length: Math.ceil(page.stashed.length / 2000) }, () => "read"),
      "cleanup",
    ]);
    expect(page.window).toEqual({});
  }),
);

it.effect("removes the page copy when a read fails", () =>
  Effect.gen(function* () {
    const page = fakePage({ failRead: 2 });
    const error = yield* Effect.flip(capturePreviewSnapshot(page.evaluate, KEY, 2000));
    expect(error).toMatchObject({ message: "tab closed" });
    expect(page.calls).toEqual(["capture", "read", "read", "cleanup"]);
    expect(page.window).toEqual({});
  }),
);
