import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest } from "effect/http";
import { catchAuthErrors, INVALID_REQUEST, json } from "../../../bots/matterHttp.ts";
import { makeChannelSettingsRoutes } from "../channels/matterBotChannelHttp.ts";
import * as Telegram from "./MatterBotTelegramService.ts";
import type { TelegramUpdate } from "./matterBotTelegramRouting.ts";

/** Bot Telegram settings plus Telegram's unauthenticated webhook endpoint, guarded by its secret header. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const telegram = yield* Telegram.MatterBotTelegramService;
    const settings = makeChannelSettingsRoutes({ channel: "telegram", service: telegram });
    const webhook = HttpRouter.add(
      "POST",
      "/api/mattr/bot-telegram/webhook/:id",
      Effect.gen(function* () {
        if (!(yield* telegram.enabled)) return json({ error: "disabled" }, 404);
        // Telegram proves this call with the per-installation secret token configured on setWebhook.
        const request = yield* HttpServerRequest.HttpServerRequest;
        const params = yield* HttpRouter.params;
        const presented = request.headers["x-telegram-bot-api-secret-token"] ?? null;
        const authentication = presented
          ? yield* Effect.result(telegram.validHookSecret(params.id ?? "", presented))
          : ({ _tag: "Success", success: false } as const);
        if (authentication._tag === "Failure") return json({ error: "processing_failed" }, 500);
        if (!authentication.success) return json({ error: "unauthorized" }, 401);
        const update = yield* request.json.pipe(Effect.option);
        if (update._tag === "None" || typeof update.value !== "object") return INVALID_REQUEST;
        const current = yield* Effect.result(telegram.status(params.id ?? ""));
        if (current._tag === "Failure") return json({ error: "processing_failed" }, 500);
        if (!current.success.webhookUrl) return json({ error: "webhook_unavailable" }, 503);
        const received = yield* Effect.result(
          telegram.receiveWebhook(params.id ?? "", presented, update.value as TelegramUpdate),
        );
        if (received._tag === "Failure") return json({ error: "processing_failed" }, 500);
        // Duplicates, refusals and unsupported updates were handled deliberately; acknowledging
        // them keeps Telegram from retrying what this host will never accept.
        return json({ ok: true, received: received.success });
      }).pipe(catchAuthErrors),
    );
    return Layer.mergeAll(settings, webhook);
  }),
);
