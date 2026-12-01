import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";

import * as McpToolAccess from "../../McpToolAccess.ts";
import * as MatterDesignHandlers from "./handlers.ts";

it.effect.each([
  ["design tools", MatterDesignHandlers.layer],
  ["design screenshot", MatterDesignHandlers.layerScreenshot],
] as const)("builds the %s handlers, so the server starts", ([, handlers]) =>
  Effect.gen(function* () {
    const built = yield* Layer.build(McpToolAccess.HandlersLayer.layer(handlers)).pipe(
      Effect.scoped,
      Effect.exit,
    );
    expect(Exit.isSuccess(built)).toBe(true);
  }),
);
