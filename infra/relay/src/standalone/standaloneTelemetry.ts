import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import * as AccountEmails from "../accounts/AccountEmails.ts";
import * as MobileTelemetry from "../mobileTelemetry/MobileTelemetry.ts";

export const layer = Layer.mergeAll(
  Layer.succeed(HttpMiddleware.TracerDisabledWhen, () => true),
  Layer.succeed(MobileTelemetry.MobileTelemetry, {
    handle: Effect.fn("StandaloneTelemetry.handle")(() =>
      Effect.succeed(HttpServerResponse.empty({ status: 204 })),
    ),
  }),
  Layer.succeed(AccountEmails.AccountEmails, {
    sendDeletionNotice: Effect.fn("StandaloneTelemetry.sendDeletionNotice")(() =>
      Effect.logInfo("Account deleted. Email delivery is disabled."),
    ),
  }),
);
