import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  MATTER_LIVE_STATUS_EVENTS_PATH,
  MATTER_LIVE_STATUS_PATH,
  MatterLiveStatusEvent,
  type MatterLiveStatusSnapshot,
} from "@t3tools/contracts/matterLiveStatus";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";

import { authenticate, catchAuthErrors, json } from "../../bots/matterHttp.ts";
import { eventStreamResponse } from "../../eventStreamResponse.ts";
import * as MatterLiveStatusNarrator from "./MatterLiveStatusNarrator.ts";

const encodeEvent = Schema.encodeEffect(Schema.fromJsonString(MatterLiveStatusEvent));

const layerRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const narrator = yield* MatterLiveStatusNarrator.MatterLiveStatusNarrator;

    const snapshotRoute = HttpRouter.add(
      "GET",
      MATTER_LIVE_STATUS_PATH,
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        const entries = yield* narrator.list();
        return json({ entries } satisfies MatterLiveStatusSnapshot);
      }).pipe(catchAuthErrors),
    );

    const eventsRoute = HttpRouter.add(
      "GET",
      MATTER_LIVE_STATUS_EVENTS_PATH,
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        return eventStreamResponse(narrator.events(), encodeEvent);
      }).pipe(catchAuthErrors),
    );

    return Layer.mergeAll(snapshotRoute, eventsRoute);
  }),
);

export const layerMatterLiveStatus = layerRoutes.pipe(
  Layer.provide(MatterLiveStatusNarrator.layer),
);
