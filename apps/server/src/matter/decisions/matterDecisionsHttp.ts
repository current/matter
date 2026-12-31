import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { MatterDecisionAction } from "@t3tools/contracts/matterDecisions";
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
import { eventStreamResponse } from "../../eventStreamResponse.ts";
import * as Runner from "../composerPredictions/MatterPredictionRunner.ts";
import * as Ledger from "../orchestrator/MatterOrchestratorService.ts";
import { makeDecisionInbox } from "./MatterDecisionInboxService.ts";

const path = "/api/mattr/decisions";
const read = readJson(
  Schema.decodeUnknownEffect(MatterDecisionAction, { onExcessProperty: "error" }),
);
const failed = () => json({ error: "unavailable" }, 503);
export const decisionRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const inbox = yield* makeDecisionInbox.pipe(Effect.orDie);
    return Layer.mergeAll(
      HttpRouter.add(
        "GET",
        path,
        Effect.gen(function* () {
          const session = yield* authenticate(AuthOrchestrationReadScope);
          return yield* inbox.read.pipe(
            Effect.map((snapshot) =>
              json(
                session.scopes.includes(AuthOrchestrationOperateScope)
                  ? snapshot
                  : {
                      ...snapshot,
                      decisions: snapshot.decisions.map((d) => ({
                        ...d,
                        allowedActions: ["open"],
                      })),
                    },
              ),
            ),
            Effect.orElseSucceed(failed),
          );
        }).pipe(catchAuthErrors),
      ),
      HttpRouter.add(
        "GET",
        `${path}/events`,
        Effect.gen(function* () {
          yield* authenticate(AuthOrchestrationReadScope);
          return eventStreamResponse(
            inbox.changes,
            Schema.encodeEffect(Schema.fromJsonString(Schema.Number)),
          );
        }).pipe(catchAuthErrors),
      ),
      HttpRouter.add(
        "POST",
        `${path}/:id/actions`,
        Effect.gen(function* () {
          yield* authenticate(AuthOrchestrationReadScope, AuthOrchestrationOperateScope);
          const { id } = yield* HttpRouter.params;
          const body = yield* read;
          if (!id || !body) return INVALID_REQUEST;
          return yield* inbox.act(id, body).pipe(
            Effect.map((ok) => (ok ? json({ ok }) : json({ error: "Already handled" }, 409))),
            Effect.orElseSucceed(failed),
          );
        }).pipe(catchAuthErrors),
      ),
    );
  }),
);
export const layerMatterDecisions = decisionRoutes.pipe(
  Layer.provide(Runner.layer),
  Layer.provide(Ledger.layer),
);
