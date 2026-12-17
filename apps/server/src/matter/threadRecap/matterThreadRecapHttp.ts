import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  MatterThreadRecapRequest,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpRouter } from "effect/http";

import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
  readQuery,
} from "../../bots/matterHttp.ts";
import * as ClaudeCloudSessionsApi from "../../cloud/ClaudeCloudSessionsApi.ts";
import * as MatterThreadRecaps from "./MatterThreadRecaps.ts";

const decodeRequest = Schema.decodeUnknownEffect(MatterThreadRecapRequest);

const STATUS_BY_REASON = {
  not_found: 404,
  nothing_to_recap: 422,
  no_account: 503,
  failed: 502,
} as const;

const recapErrorResponse = (error: MatterThreadRecaps.MatterThreadRecapError) =>
  Effect.succeed(json({ error: error.reason }, STATUS_BY_REASON[error.reason]));

const layerRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const recaps = yield* MatterThreadRecaps.MatterThreadRecaps;

    const getRoute = HttpRouter.add(
      "GET",
      "/api/mattr/thread-recap",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const query = yield* readQuery;
        const body = yield* decodeRequest({ threadId: query.get("threadId") }).pipe(Effect.option);
        if (body._tag === "None") return INVALID_REQUEST;
        return yield* recaps.get(body.value.threadId).pipe(
          Effect.map((response) => json(response)),
          Effect.catchTags({ MatterThreadRecapError: recapErrorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    // Spends model usage, so it needs the operate scope.
    const generateRoute = HttpRouter.add(
      "POST",
      "/api/mattr/thread-recap",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const body = yield* readJson(decodeRequest);
        if (!body) return INVALID_REQUEST;
        return yield* recaps.generate(body.threadId).pipe(
          Effect.map((response) => json(response)),
          Effect.catchTags({ MatterThreadRecapError: recapErrorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    return Layer.mergeAll(getRoute, generateRoute);
  }),
);

// The cloud API is the routes' and /mcp's own reference, so memoization shares its transcript cache.
export const layerMatterThreadRecap = layerRoutes.pipe(
  Layer.provide(MatterThreadRecaps.layer),
  Layer.provide(ClaudeCloudSessionsApi.layerWithService),
);
