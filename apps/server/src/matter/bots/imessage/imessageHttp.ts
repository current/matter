import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
} from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { managedCapabilityDenial } from "@t3tools/contracts/managedPolicy";
import {
  IMessageEnrollment,
  IMessageHandles,
  IMessagePane,
} from "@t3tools/contracts/matterBotIMessage";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import {
  authenticate,
  catchAuthErrors,
  json,
  INVALID_REQUEST,
  readJson,
} from "../../../bots/matterHttp.ts";
import * as Auth from "../../../auth/EnvironmentAuth.ts";
import * as Settings from "../../../serverSettings.ts";
import { LINK_EXPIRES_AT_HEADER } from "../../../mcp/McpInvocationContext.ts";
import { BridgeRequest, IMessageError, isIMessageError, peerPath } from "./bridge.ts";
import { MatterBotIMessage } from "./MatterBotIMessageService.ts";

const body = <A, I>(codec: Schema.Codec<A, I>) => readJson(Schema.decodeUnknownEffect(codec));
const issues = <A, R>(op: Effect.Effect<A, IMessageError, R>) =>
  op.pipe(
    Effect.map(json),
    Effect.catch((e) => Effect.succeed(json({ error: "imessage", detail: e.message }, 409))),
  );
const saveSchema = Schema.Struct({ bridgeId: EnvironmentId, enrollment: IMessageEnrollment });
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const im = yield* MatterBotIMessage;
    const auth = yield* Auth.EnvironmentAuth;
    const settings = yield* Settings.ServerSettingsService;
    const route = <R>(
      method: "GET" | "POST",
      path: `/${string}`,
      action: (bot: string) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
    ) =>
      HttpRouter.add(
        method,
        path,
        Effect.gen(function* () {
          yield* method === "GET"
            ? authenticate(AuthOrchestrationReadScope)
            : authenticate(AuthOrchestrationOperateScope, AuthSettingsWriteScope);
          if (!(yield* im.enabled))
            return json(
              { error: "disabled", detail: "Turn on Matter Bots in Add-ons on this machine." },
              404,
            );
          return yield* action((yield* HttpRouter.params).id ?? "");
        }).pipe(catchAuthErrors),
      );
    const bot = "/api/mattr/native-bots/:id/imessage";
    const mac = "/api/mattr/imessage";
    return Layer.mergeAll(
      route("GET", bot, (id) => issues(im.settings(id))),
      route("POST", bot, (id) =>
        Effect.gen(function* () {
          const input = yield* body(Schema.Struct({ channel: Schema.NullOr(saveSchema) }));
          return input ? yield* issues(im.save(id, input.channel)) : INVALID_REQUEST;
        }),
      ),
      route("POST", `${bot}/prepare`, (id) =>
        Effect.gen(function* () {
          const input = yield* body(
            Schema.Struct({
              bridgeId: EnvironmentId,
              handles: IMessageHandles,
              ownerHandles: Schema.optionalKey(IMessageHandles),
            }),
          );
          return input
            ? yield* issues(im.prepare(id, input.bridgeId, input.handles, input.ownerHandles))
            : INVALID_REQUEST;
        }),
      ),
      route("POST", `${mac}/authorize`, () =>
        Effect.gen(function* () {
          const input = yield* body(IMessageEnrollment);
          return input
            ? yield* issues(
                im.bridge.enroll(input).pipe(
                  Effect.mapError((e) =>
                    isIMessageError(e)
                      ? e
                      : new IMessageError({
                          message: "Could not save the Mac’s iMessage settings.",
                        }),
                  ),
                  Effect.as({ ok: true }),
                ),
              )
            : INVALID_REQUEST;
        }),
      ),
      route("POST", `${mac}/permissions`, () => issues(im.bridge.permissions())),
      route("POST", `${mac}/settings`, () =>
        Effect.gen(function* () {
          const input = yield* body(Schema.Struct({ pane: IMessagePane }));
          return input
            ? yield* issues(im.bridge.open(input.pane).pipe(Effect.as({ ok: true })))
            : INVALID_REQUEST;
        }),
      ),
      HttpRouter.add(
        "POST",
        peerPath,
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          if (request.headers.origin !== undefined)
            return json({ error: "origin_not_allowed" }, 403);
          const client = yield* auth.authenticateMcpClient(request).pipe(Effect.option);
          if (client._tag === "None" || !client.value.peerLink)
            return json({ error: "unauthorized" }, 401);
          if (
            !(yield* im.enabled) ||
            managedCapabilityDenial(settings.managedPolicy, "linkedEnvironments") !== undefined
          )
            return json(
              {
                error: "disabled",
                detail:
                  "Enable Matter Bots on the bridge Mac; its policy must allow linked environments.",
              },
              403,
            );
          if (
            client.value.access !== "full-access" ||
            (settings.managedPolicy?.limits?.maxRuntimeMode ?? "full-access") !== "full-access"
          )
            return json(
              {
                error: "forbidden",
                detail: "The bot host needs a full-access environment link to the bridge Mac.",
              },
              403,
            );
          const input = yield* body(BridgeRequest);
          if (!input) return INVALID_REQUEST;
          const response = yield* issues(
            im.bridge
              .perform(client.value.sessionId, input)
              .pipe(
                Effect.mapError((e) =>
                  isIMessageError(e)
                    ? e
                    : new IMessageError({ message: "Could not read the bridge state." }),
                ),
              ),
          );
          return client.value.linkExpiresAt
            ? HttpServerResponse.setHeader(
                response,
                LINK_EXPIRES_AT_HEADER,
                DateTime.formatIso(client.value.linkExpiresAt),
              )
            : response;
        }),
      ),
    );
  }),
);
