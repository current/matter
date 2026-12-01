import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";

import * as McpToolAccess from "../../McpToolAccess.ts";
import * as MatterDesignHandlers from "./handlers.ts";

// One test per layer: a tuple of both widens them to a union that HandlersLayer.layer rejects.
it.effect("builds the design tools handlers, so the server starts", () =>
  Effect.gen(function* () {
    const built = yield* Layer.build(
      McpToolAccess.HandlersLayer.layer(MatterDesignHandlers.layer),
    ).pipe(Effect.scoped, Effect.exit);
    expect(Exit.isSuccess(built)).toBe(true);
  }),
);

it.effect("builds the design screenshot handlers, so the server starts", () =>
  Effect.gen(function* () {
    const built = yield* Layer.build(
      McpToolAccess.HandlersLayer.layer(MatterDesignHandlers.layerScreenshot),
    ).pipe(Effect.scoped, Effect.exit);
    expect(Exit.isSuccess(built)).toBe(true);
  }),
);
