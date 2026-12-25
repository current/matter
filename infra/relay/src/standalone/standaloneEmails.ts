import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import * as AccountEmails from "../accounts/AccountEmails.ts";

const layerDisabled = Layer.succeed(AccountEmails.AccountEmails, {
  sendDeletionNotice: Effect.fn("StandaloneEmails.sendDeletionNotice")(() =>
    Effect.logInfo("Account deleted. Email delivery is disabled."),
  ),
  sendNotice: Effect.fn("StandaloneEmails.sendNotice")(({ subject }) =>
    Effect.logWarning("Notice not mailed. Email delivery is disabled.", { subject }),
  ),
});

/** Sends account emails through Cloudflare's REST API once `CLOUDFLARE_MAIL_TOKEN` is set. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const token = Option.getOrUndefined(
      yield* Config.option(Config.Redacted("CLOUDFLARE_MAIL_TOKEN")),
    );
    if (!token) return layerDisabled;
    const accountId = yield* Config.NonEmptyString("CLOUDFLARE_ACCOUNT_ID");
    const zoneName = yield* Config.NonEmptyString("RELAY_TUNNEL_ZONE_NAME");
    const http = yield* HttpClient.HttpClient;
    return AccountEmails.layer({
      from: AccountEmails.accountEmailSender(zoneName).address,
      send: ({ from, replyTo, ...message }) =>
        HttpClientRequest.post(
          `https://api.cloudflare.com/client/v4/accounts/${accountId}/email/sending/send`,
        ).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.bodyJsonUnsafe({
            ...message,
            from: { address: from.email, name: from.name },
            reply_to: replyTo,
          }),
          http.execute,
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.scoped,
          Effect.timeout("20 seconds"),
        ),
    });
  }),
);
