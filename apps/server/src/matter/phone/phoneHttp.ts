import {
  AuthAccessWriteScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import {
  PhoneCallEvent,
  PhoneFunnelRequest,
  PhoneInstructRequest,
  PhoneSettingsPatch,
  PhoneVerifyConfirmRequest,
  PhoneVerifyStartRequest,
} from "@t3tools/contracts/matterPhone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
  readQuery,
} from "../../bots/matterHttp.ts";
import { eventStreamResponse } from "../../eventStreamResponse.ts";
import * as Phone from "./PhoneCallService.ts";

const decodePatch = Schema.decodeUnknownEffect(PhoneSettingsPatch);
const decodeFunnel = Schema.decodeUnknownEffect(PhoneFunnelRequest);
const decodeVerifyStart = Schema.decodeUnknownEffect(PhoneVerifyStartRequest);
const decodeVerifyConfirm = Schema.decodeUnknownEffect(PhoneVerifyConfirmRequest);
const decodeInstruct = Schema.decodeUnknownEffect(PhoneInstructRequest);
const encodeEvent = Schema.encodeEffect(Schema.fromJsonString(PhoneCallEvent));

const STATUS: Record<Phone.PhoneError["reason"], number> = {
  disabled: 404,
  not_configured: 409,
  consent_required: 409,
  blocked: 400,
  busy: 409,
  not_found: 404,
  not_live: 409,
  provider: 502,
  invalid_request: 400,
  storage: 500,
};

const base = "/api/mattr/phone";

/** Settings, funnel, caller-ID verification and live call controls for the Phone Calls add-on. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const phone = yield* Phone.PhoneCallService;
    const route = <R>(
      method: "GET" | "POST" | "PUT",
      suffix: string,
      scopes: AuthEnvironmentScope | readonly [AuthEnvironmentScope, ...AuthEnvironmentScope[]],
      handler: Effect.Effect<HttpServerResponse.HttpServerResponse, Phone.PhoneError, R>,
    ) =>
      HttpRouter.add(
        method,
        `${base}${suffix}`,
        Effect.gen(function* () {
          yield* typeof scopes === "string" ? authenticate(scopes) : authenticate(...scopes);
          if (!(yield* phone.enabled)) return json({ error: "disabled" }, 404);
          return yield* handler.pipe(
            Effect.catchTags({
              PhoneError: (error) =>
                Effect.succeed(
                  json({ error: error.reason, detail: error.message }, STATUS[error.reason]),
                ),
            }),
          );
        }).pipe(catchAuthErrors),
      );
    const callId = Effect.map(HttpRouter.params, (params) => params.id ?? "");

    return Layer.mergeAll(
      route("GET", "/settings", AuthOrchestrationReadScope, Effect.map(phone.getSettings, json)),
      route(
        "PUT",
        "/settings",
        // The settings decide where the call provider's credentials are sent.
        [AuthSettingsWriteScope, AuthProvidersManageScope],
        Effect.gen(function* () {
          const patch = yield* readJson(decodePatch);
          return patch ? json(yield* phone.updateSettings(patch)) : INVALID_REQUEST;
        }),
      ),
      route(
        "POST",
        "/funnel",
        // Opens a port to the internet, as preview tunnels do.
        [AuthSettingsWriteScope, AuthAccessWriteScope],
        Effect.gen(function* () {
          const body = yield* readJson(decodeFunnel);
          return body ? json({ funnel: yield* phone.setFunnel(body.on) }) : INVALID_REQUEST;
        }),
      ),
      route(
        "POST",
        "/verify/start",
        AuthSettingsWriteScope,
        Effect.gen(function* () {
          const body = yield* readJson(decodeVerifyStart);
          return body ? json(yield* phone.startVerification(body.number)) : INVALID_REQUEST;
        }),
      ),
      route(
        "POST",
        "/verify/confirm",
        AuthSettingsWriteScope,
        Effect.gen(function* () {
          const body = yield* readJson(decodeVerifyConfirm);
          return body ? json(yield* phone.confirmVerification(body)) : INVALID_REQUEST;
        }),
      ),
      route(
        "GET",
        "/calls",
        AuthOrchestrationReadScope,
        Effect.gen(function* () {
          const query = yield* readQuery;
          const threadId = query.get("threadId");
          const botId = query.get("botId");
          return json({
            calls: yield* phone.list({
              ...(threadId ? { threadId } : {}),
              ...(botId ? { botId } : {}),
            }),
          });
        }),
      ),
      route(
        "GET",
        "/calls/:id",
        AuthOrchestrationReadScope,
        Effect.gen(function* () {
          return json({ call: yield* phone.get(yield* callId) });
        }),
      ),
      route(
        "GET",
        "/calls/:id/recording",
        AuthOrchestrationReadScope,
        Effect.gen(function* () {
          const response = yield* phone.recording(yield* callId);
          if (!response.ok || !response.body) return json({ error: "not_found" }, 404);
          const body = response.body;
          return HttpServerResponse.stream(
            Stream.fromReadableStream({ evaluate: () => body, onError: (error) => error }),
            {
              contentType: response.headers.get("content-type") ?? "audio/mpeg",
              headers: { "cache-control": "private, max-age=3600" },
            },
          );
        }),
      ),
      route(
        "POST",
        "/calls/:id/hangup",
        AuthOrchestrationOperateScope,
        Effect.gen(function* () {
          return json({ call: yield* phone.hangup(yield* callId) });
        }),
      ),
      route(
        "POST",
        "/calls/:id/takeover",
        AuthOrchestrationOperateScope,
        Effect.gen(function* () {
          return json({ call: yield* phone.takeOver(yield* callId) });
        }),
      ),
      route(
        "POST",
        "/calls/:id/instruct",
        AuthOrchestrationOperateScope,
        Effect.gen(function* () {
          const body = yield* readJson(decodeInstruct);
          return body
            ? json({ call: yield* phone.instruct(yield* callId, body.text) })
            : INVALID_REQUEST;
        }),
      ),
      route(
        "GET",
        "/events",
        AuthOrchestrationReadScope,
        Effect.succeed(eventStreamResponse(phone.events, encodeEvent)),
      ),
    );
  }),
);
