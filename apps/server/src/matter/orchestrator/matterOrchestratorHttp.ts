import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { MatterOrchestratorSetRequest } from "@t3tools/contracts/matterOrchestrator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";

import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
} from "../../bots/matterHttp.ts";
import * as MatterOrchestratorService from "./MatterOrchestratorService.ts";

const decodeSet = Schema.decodeUnknownEffect(MatterOrchestratorSetRequest);

const errorResponse = (error: MatterOrchestratorService.MatterOrchestratorError) =>
  Effect.succeed(json({ error: error.reason }, error.reason === "not_found" ? 404 : 500));

const layerRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const orchestrator = yield* MatterOrchestratorService.MatterOrchestratorService;

    const listRoute = HttpRouter.add(
      "GET",
      "/api/mattr/orchestrator/threads",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        // threadIds stays for clients that predate the per-thread counts.
        return yield* orchestrator.threadSummaries.pipe(
          Effect.map((threads) =>
            json({ threadIds: threads.map((thread) => thread.threadId), threads }),
          ),
          Effect.catchTags({ MatterOrchestratorError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    const getRoute = HttpRouter.add(
      "GET",
      "/api/mattr/orchestrator/threads/:id",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const { id } = yield* HttpRouter.params;
        if (!id) return INVALID_REQUEST;
        return yield* orchestrator.get(id).pipe(
          Effect.map((state) => json(state)),
          Effect.catchTags({ MatterOrchestratorError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    // POST, not PUT: the browser API's CORS allows no PUT.
    const setRoute = HttpRouter.add(
      "POST",
      "/api/mattr/orchestrator/threads/:id",
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope);
        const { id } = yield* HttpRouter.params;
        const body = yield* readJson(decodeSet);
        if (!id || !body) return INVALID_REQUEST;
        return yield* orchestrator.setEnabled(id, body.enabled).pipe(
          Effect.map((state) => json(state)),
          Effect.catchTags({ MatterOrchestratorError: errorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    return Layer.mergeAll(listRoute, getRoute, setRoute);
  }),
);

export const layerMatterOrchestrator = layerRoutes.pipe(
  Layer.provide(MatterOrchestratorService.layer),
);
