import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import {
  MATTER_T3_IMPORT_PATH,
  type MatterT3ImportErrorCode,
} from "@t3tools/contracts/matterT3Import";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";

import { authenticate, catchAuthErrors, json } from "../../bots/matterHttp.ts";
import * as MatterT3ImportService from "./MatterT3ImportService.ts";

const STATUS_BY_REASON: Readonly<Record<MatterT3ImportErrorCode, number>> = {
  not_found: 404,
  same_install: 409,
  empty: 409,
  destination_not_empty: 409,
  source_running: 409,
  schema_older: 409,
  schema_newer: 409,
  schema_incompatible: 409,
  busy: 409,
  unreadable: 422,
  failed: 500,
};

const importErrorResponse = (error: MatterT3ImportService.MatterT3ImportError) =>
  Effect.succeed(
    json(
      {
        error: error.reason,
        message: error.message,
        ...(error.sourceMigrationHead === undefined
          ? {}
          : { sourceMigrationHead: error.sourceMigrationHead }),
        ...(error.targetMigrationHead === undefined
          ? {}
          : { targetMigrationHead: error.targetMigrationHead }),
      },
      STATUS_BY_REASON[error.reason],
    ),
  );

const layerRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const t3Import = yield* MatterT3ImportService.MatterT3ImportService;

    const statusRoute = HttpRouter.add(
      "GET",
      MATTER_T3_IMPORT_PATH,
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationReadScope);
        return json(yield* t3Import.inspect);
      }).pipe(catchAuthErrors),
    );

    const importRoute = HttpRouter.add(
      "POST",
      MATTER_T3_IMPORT_PATH,
      Effect.gen(function* () {
        yield* authenticate(AuthOrchestrationOperateScope, AuthSettingsWriteScope);
        return yield* t3Import.importFromT3.pipe(
          Effect.map((result) => json(result)),
          Effect.catchTags({ MatterT3ImportError: importErrorResponse }),
        );
      }).pipe(catchAuthErrors),
    );

    return Layer.mergeAll(statusRoute, importRoute);
  }),
);

export const layerMatterT3Import = layerRoutes.pipe(Layer.provide(MatterT3ImportService.layer));
