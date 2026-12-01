import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";

import * as McpToolAccess from "../../McpToolAccess.ts";
import * as MatterDesignHandlers from "./handlers.ts";

const builds = <A, E>(layer: Layer.Layer<A, E>) =>
  Effect.gen(function* () {
    const built = yield* Layer.build(layer).pipe(Effect.scoped, Effect.exit);
    expect(Exit.isSuccess(built)).toBe(true);
  });

it.effect("builds the design tool handlers, so the server starts", () =>
  builds(McpToolAccess.HandlersLayer.layer(MatterDesignHandlers.layer)),
);

it.effect("builds the design screenshot handler, so the server starts", () =>
  builds(McpToolAccess.HandlersLayer.layer(MatterDesignHandlers.layerScreenshot)),
);
