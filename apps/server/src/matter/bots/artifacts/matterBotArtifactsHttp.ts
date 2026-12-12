import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  MatterBotArtifactCreateRequest,
  MatterBotArtifactUpdateRequest,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpIncomingMessage, HttpRouter, type HttpServerResponse } from "effect/http";
import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
  readQuery,
} from "../../../bots/matterHttp.ts";
import * as Bots from "../MatterBotService.ts";
import type { MatterBotError } from "../MatterBotStore.ts";
import * as Artifacts from "./MatterBotArtifacts.ts";

const base = "/api/mattr/native-bots/:id/artifacts";
const item = `${base}/:artifactId` as const;
const status: Partial<Record<MatterBotError["reason"], number>> = {
  disabled: 404,
  not_found: 404,
  invalid_request: 400,
  conflict: 409,
  limit: 429,
};
const decodeCreate = Schema.decodeUnknownEffect(MatterBotArtifactCreateRequest);
const decodeUpdate = Schema.decodeUnknownEffect(MatterBotArtifactUpdateRequest);
const readVersion = Effect.map(readQuery, (params) => {
  const values = params.getAll("version");
  if (!values.length) return undefined;
  const value = values[0]!;
  if (values.length !== 1 || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    return null;
  }
  return Number(value);
});

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const bots = yield* Bots.MatterBotService;
    const artifacts = yield* Artifacts.MatterBotArtifacts;
    const route = <R>(
      method: "GET" | "POST" | "PUT" | "DELETE",
      path: typeof base | typeof item,
      handle: (
        botId: string,
        artifactId: string,
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, MatterBotError, R>,
    ) =>
      HttpRouter.add(
        method,
        path,
        Effect.gen(function* () {
          yield* authenticate(
            method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
          );
          const { id, artifactId } = yield* HttpRouter.params;
          const bot = yield* bots.get(id!);
          // Pausing stops the agent. Operators still manage its files and stage transfers.
          return yield* handle(bot.id, artifactId ?? "");
        }).pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(2 * 1024 * 1024)),
          Effect.catchTags({
            MatterBotError: ({ reason }) =>
              Effect.succeed(json({ error: reason }, status[reason] ?? 500)),
          }),
          catchAuthErrors,
        ),
      );
    return Layer.mergeAll(
      route("GET", base, (botId) =>
        artifacts.list(botId).pipe(Effect.map((artifacts) => json({ artifacts }))),
      ),
      route("POST", base, (botId) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeCreate);
          if (!input) return INVALID_REQUEST;
          const artifact = yield* artifacts.write(botId, input);
          return json({ artifact: { ...artifact, content: input.content } }, 201);
        }),
      ),
      route("GET", item, (botId, artifactId) =>
        Effect.gen(function* () {
          const version = yield* readVersion;
          if (version === null) return INVALID_REQUEST;
          return json({ artifact: yield* artifacts.read(botId, artifactId, version) });
        }),
      ),
      route("PUT", item, (botId, artifactId) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeUpdate);
          if (!input) return INVALID_REQUEST;
          const artifact = yield* artifacts.write(botId, { ...input, artifactId });
          return json({ artifact: { ...artifact, content: input.content } });
        }),
      ),
      route("DELETE", item, (botId, artifactId) =>
        Effect.gen(function* () {
          const version = yield* readVersion;
          if (!version) return INVALID_REQUEST;
          yield* artifacts.remove(botId, artifactId, version);
          return json({ ok: true });
        }),
      ),
    );
  }),
).pipe(Layer.provide(Artifacts.layer));
