import { MatterBotCardService } from "../cards/MatterBotCardService.ts";
import { vault } from "../connectors/connectorVault.ts";
import { apiPrefix, apiInstall } from "../connectors/httpApiConnector.ts";
import { GoogleConnector, googlePrefix } from "../connectors/googleOAuthConnector.ts";
import {
  AuthSettingsWriteScope,
  MatterBotApiInstall,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  mcpServerTransportSummary,
  MatterBotGoogleCallback,
  MatterBotGoogleGrant,
  MatterBotConnectionUpdate,
  type MatterBot,
  type MatterBotConnection,
  type MatterBotConnectionSaved,
  type MatterBotConnectionsState,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, type HttpServerResponse } from "effect/http";
import * as Addons from "../../../bots/AddonConfigService.ts";
import {
  authenticate,
  catchAuthErrors,
  INVALID_REQUEST,
  json,
  readJson,
} from "../../../bots/matterHttp.ts";
import * as ProviderSessionManager from "../../../orchestration-v2/ProviderSessionManager.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { mainThreadIdFor } from "../MatterBotService.ts";
import * as Store from "../MatterBotStore.ts";

import { accessKey, makeOlderRulesSessions, rulesKey } from "./botSessionRules.ts";
import * as Connections from "./MatterBotConnections.ts";

const STATUS = {
  disabled: 404,
  not_found: 404,
  conflict: 409,
  replies_waiting: 409,
  invalid_path: 400,
  invalid_request: 400,
  limit: 429,
  forbidden: 403,
  storage: 500,
  thread: 409,
  request_waiting: 409,
  request_unknown: 409,
} as const;
const decodeUpdate = Schema.decodeUnknownEffect(MatterBotConnectionUpdate);
const base = "/api/mattr/native-bots/:id/connections";

/** A bot's connected apps: which of the user's MCP servers its sessions get, and each tool's rule. */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const cards = yield* MatterBotCardService;
    const connected = (bot: MatterBot, server: string) =>
      cards
        .settleConnect(bot.id, server.trim().toLowerCase(), server)
        .pipe(
          Effect.catch(() =>
            Effect.logWarning("Could not resolve bot connection card", { botId: bot.id }),
          ),
        );
    const secrets = yield* vault;
    const google = yield* GoogleConnector;
    const store = yield* Store.MatterBotStore;
    const addons = yield* Addons.AddonConfigService;
    const settingsService = yield* ServerSettings.ServerSettingsService;
    const connections = yield* Connections.MatterBotConnections;
    const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const storage = (cause: unknown) => new Store.MatterBotError({ reason: "storage", cause });

    const older = makeOlderRulesSessions(connections.sessionRules, {
      isLive: sessions.isLive,
      closeIfIdle: Effect.fn("MatterBotConnectionsHttp.closeIfIdle")(
        function* (botId, providerSessionId) {
          const others = yield* sessions.otherWorkingThreads({
            providerSessionId,
            threadId: mainThreadIdFor(botId),
          });
          if (others.length > 0) return false;
          return yield* sessions.releaseUnlessBusy({
            providerSessionId,
            ownProviderThreadIds: [],
            throughRunOrdinal: 0,
            reason: "manual_shutdown",
            detail: "The bot's connections changed.",
          });
        },
        Effect.orElseSucceed(() => false),
      ),
    });
    // A session kept through a change closes once its turn ends. A turn that starts before the
    // sweep gets there closes it itself (ProviderSessionManager.open).
    yield* older.sweep.pipe(Effect.repeat(Schedule.spaced("5 seconds")), Effect.forkScoped);

    const isHostManaged = (server: string) =>
      server.startsWith(googlePrefix) || server.startsWith(apiPrefix);

    /**
     * A connection's rules changed (`connection` null: it was removed): closes the bot's idle
     * sessions, so its next message opens one with the new rules. Succeeds with whether a
     * session is still working on older ones.
     */
    const rulesChanged = (bot: MatterBot, server: string, connection: MatterBotConnection | null) =>
      // A server that is off or gone gives a session nothing, whatever rules are saved for it.
      (connection === null
        ? Effect.succeed(null)
        : isHostManaged(server)
          ? Effect.succeed(connection)
          : settingsService.getSettings.pipe(
              Effect.map((settings) =>
                resolveProjectSettings(settings, bot.projectId).settings.mcpServers[server]?.enabled
                  ? connection
                  : null,
              ),
              Effect.orElseSucceed(() => null),
            )
      ).pipe(
        Effect.flatMap((current) => older.changed(bot.id, server, current)),
        Effect.catchCause((cause) =>
          Effect.logWarning("Matter Bot connections: could not reopen sessions", cause).pipe(
            Effect.as(false),
          ),
        ),
      );

    /** What a working session has not seen yet, for the page: whether any, and for which servers. */
    const olderRules = (bot: MatterBot, sessionOnOlderRules: boolean) =>
      (sessionOnOlderRules ? older.pendingServers(bot.id) : Effect.succeed([])).pipe(
        Effect.map((serversOnOlderRules) => ({ sessionOnOlderRules, serversOnOlderRules })),
      );

    const projectServers = (bot: MatterBot) =>
      settingsService.getSettings.pipe(
        Effect.map((settings) => ({
          settings,
          servers: resolveProjectSettings(settings, bot.projectId).settings.mcpServers,
        })),
        Effect.mapError(storage),
      );
    const state = Effect.fn("MatterBotConnectionsHttp.state")(function* (bot: MatterBot) {
      const { servers } = yield* projectServers(bot);
      const savedConnections = yield* connections.list(bot.id).pipe(Effect.mapError(storage));
      return {
        googleConfigured: google.configured,
        hostManagedConnectors: true,
        connections: savedConnections,
        servers: Object.entries(servers)
          .map(([name, server]) => ({
            name,
            summary: mcpServerTransportSummary(server.transport),
            enabled: server.enabled,
          }))
          .concat(
            savedConnections
              .filter((c) => c.server.startsWith(googlePrefix) || c.server.startsWith(apiPrefix))
              .map((c) => ({ name: c.server, enabled: true, summary: c.server })),
          )
          .toSorted((left, right) => left.name.localeCompare(right.name)),
        canPreviewTools: bot.enabled,
        perTool: true,
        unlistedToolsAsk: false,
        ...(yield* olderRules(bot, yield* older.pending(bot.id))),
      } satisfies MatterBotConnectionsState;
    });
    /**
     * A write's answer. A change to the rules closes the bot's idle sessions first; `before`
     * is the connection it replaced.
     */
    const saved = Effect.fn("MatterBotConnectionsHttp.saved")(function* (
      bot: MatterBot,
      connection: MatterBotConnection,
      before: MatterBotConnection | undefined,
    ) {
      return {
        connection,
        ...(yield* olderRules(
          bot,
          rulesKey(before) === rulesKey(connection) &&
            accessKey(before, false) === accessKey(connection, false)
            ? yield* older.pending(bot.id)
            : yield* rulesChanged(bot, connection.server, connection),
        )),
      } satisfies MatterBotConnectionSaved;
    });
    const route = <R>(
      method: "GET" | "POST" | "PATCH" | "DELETE",
      path: `/${string}`,
      handler: (
        bot: MatterBot,
        server: string,
      ) => Effect.Effect<HttpServerResponse.HttpServerResponse, Store.MatterBotError, R>,
    ) =>
      HttpRouter.add(
        method,
        path,
        Effect.gen(function* () {
          if (!(yield* addons.isEnabled("matter-bots"))) return json({ error: "disabled" }, 404);
          if (method === "GET") yield* authenticate(AuthOrchestrationReadScope);
          else yield* authenticate(AuthOrchestrationOperateScope, AuthSettingsWriteScope);
          const params = yield* HttpRouter.params;
          return yield* store.get(params.id ?? "").pipe(
            Effect.flatMap((bot) => handler(bot, decodeURIComponent(params.server ?? ""))),
            Effect.catchTags({
              MatterBotError: (e) => Effect.succeed(json({ error: e.reason }, STATUS[e.reason])),
            }),
          );
        }).pipe(catchAuthErrors),
      );

    const finishGoogle = Effect.fn("MatterBotConnectionsHttp.finishGoogle")(function* (
      bot: MatterBot,
      input: MatterBotGoogleCallback,
    ) {
      const { server, tools } = yield* google
        .finish(bot.id, input.state, input.code)
        .pipe(
          Effect.mapError(
            (cause) => new Store.MatterBotError({ reason: "invalid_request", cause }),
          ),
        );
      let before: MatterBotConnection | undefined;
      const updatedAt = DateTime.formatIso(yield* DateTime.now);
      const connection = yield* connections
        .update(bot.id, server, (previous) => {
          before = previous;
          return {
            server,
            listError: null,
            updatedAt,
            tools: tools.map((tool) => ({
              ...tool,
              mode: previous?.tools.find((t) => t.name === tool.name)?.mode ?? tool.mode,
            })),
          };
        })
        .pipe(Effect.mapError(storage));
      if (!connection) return INVALID_REQUEST;
      yield* connected(bot, server);
      // Before OAuth, a card can only name the app. The account-specific server name arrives here.
      const service = server.slice(googlePrefix.length).split("/")[0];
      if (service === "gmail" || service === "calendar") yield* connected(bot, service);
      return json(yield* saved(bot, connection, before));
    });
    return Layer.mergeAll(
      // The browser redirect has no Matter bearer. Its one-time state binds the operator's bot and grant.
      HttpRouter.add(
        "GET",
        "/api/mattr/native-bots/google/callback",
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const params = new URL(request.url, "http://local").searchParams;
          const state = params.get("state"),
            code = params.get("code");
          if (!state || !code || !google.configured || !(yield* addons.isEnabled("matter-bots")))
            return INVALID_REQUEST;
          const owner = google.owner(state);
          if (!owner) return INVALID_REQUEST;
          const bot = yield* store.get(owner);
          if (!bot.enabled || bot.archivedAt) return INVALID_REQUEST;
          yield* finishGoogle(bot, { state, code });
          return json({ connected: true });
        }).pipe(Effect.orElseSucceed(() => INVALID_REQUEST)),
      ),
      route("POST", `${base}/:server/health`, (bot, server) =>
        Effect.gen(function* () {
          const grants = yield* connections.list(bot.id).pipe(Effect.mapError(storage));
          const connection = grants.find((g) => g.server === server);
          if (!connection) return json({ error: "not_found" }, 404);
          const ready = server.startsWith(googlePrefix)
            ? yield* Effect.isSuccess(google.access(bot.id, server))
            : server.startsWith(apiPrefix)
              ? yield* Effect.isSuccess(secrets.read(secrets.file(bot.id, server)))
              : connection.listError === null &&
                (yield* projectServers(bot)).servers[server]?.enabled === true;
          return json({ ready });
        }),
      ),
      route("POST", `${base}/api/install`, (bot) =>
        Effect.gen(function* () {
          const input = yield* readJson(Schema.decodeUnknownEffect(MatterBotApiInstall));
          if (!input || !bot.enabled) return INVALID_REQUEST;
          const { server, tools } = yield* Effect.try({
            try: () => apiInstall(input),
            catch: (cause) => new Store.MatterBotError({ reason: "invalid_request", cause }),
          });
          const updatedAt = DateTime.formatIso(yield* DateTime.now);
          const before = (yield* connections.list(bot.id).pipe(Effect.mapError(storage))).find(
            (entry) => entry.server === server,
          );
          yield* secrets.save(secrets.file(bot.id, server), input).pipe(Effect.mapError(storage));
          const connection: MatterBotConnection = {
            server,
            tools: tools.map((tool) => ({
              ...tool,
              mode: before?.tools.find((entry) => entry.name === tool.name)?.mode ?? tool.mode,
            })),
            listError: null,
            updatedAt,
          };
          yield* connections.save(bot.id, connection).pipe(Effect.mapError(storage));
          yield* connected(bot, server);
          return json(yield* saved(bot, connection, before), 201);
        }),
      ),
      route("POST", `${base}/google/start`, (bot) =>
        Effect.gen(function* () {
          const grant = yield* readJson(Schema.decodeUnknownEffect(MatterBotGoogleGrant));
          if (!grant || !google.configured || !bot.enabled) return INVALID_REQUEST;
          return json({ url: yield* google.start(bot.id, grant) });
        }),
      ),
      route("POST", `${base}/google/finish`, (bot) =>
        Effect.gen(function* () {
          const input = yield* readJson(Schema.decodeUnknownEffect(MatterBotGoogleCallback));
          if (!input || !google.configured || !bot.enabled) return INVALID_REQUEST;
          return yield* finishGoogle(bot, input);
        }),
      ),
      route("GET", base, (bot) => state(bot).pipe(Effect.map(json))),
      route("POST", `${base}/:server/preview`, (bot, server) =>
        connections.preview(bot, server).pipe(Effect.map(json)),
      ),
      // Adding lists the tools: read-only ones are allowed, the rest ask.
      route("POST", `${base}/:server`, (bot, server) =>
        connections.discover(bot, server, "add").pipe(
          Effect.flatMap(({ connection, before }) => saved(bot, connection, before)),
          Effect.tap(({ connection }) =>
            connection.listError === null ? connected(bot, server) : Effect.void,
          ),
          Effect.map((answer) => json(answer, 201)),
        ),
      ),
      route("POST", `${base}/:server/refresh`, (bot, server) =>
        isHostManaged(server)
          ? Effect.gen(function* () {
              const ready = server.startsWith(googlePrefix)
                ? yield* Effect.isSuccess(google.access(bot.id, server))
                : yield* Effect.isSuccess(secrets.read(secrets.file(bot.id, server)));
              const updatedAt = DateTime.formatIso(yield* DateTime.now);
              let before: MatterBotConnection | undefined;
              const connection = yield* connections
                .update(bot.id, server, (current) => {
                  before = current;
                  if (current === undefined) return null;
                  return {
                    ...current,
                    updatedAt,
                    listError: ready
                      ? null
                      : server.startsWith(googlePrefix)
                        ? "Google sign-in expired or revoked."
                        : "Stored API credentials could not be read.",
                    ...(ready
                      ? {}
                      : {
                          listErrorKind: server.startsWith(googlePrefix)
                            ? ("sign_in" as const)
                            : ("failed" as const),
                        }),
                  };
                })
                .pipe(Effect.mapError(storage));
              if (connection === null) return json({ error: "not_found" }, 404);
              return json(yield* saved(bot, connection, before));
            })
          : connections.discover(bot, server, "refresh").pipe(
              Effect.flatMap(({ connection, before }) => saved(bot, connection, before)),
              Effect.tap(({ connection }) =>
                connection.listError === null ? connected(bot, server) : Effect.void,
              ),
              Effect.map(json),
            ),
      ),
      route("PATCH", `${base}/:server`, (bot, server) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeUpdate);
          if (input === null) return INVALID_REQUEST;
          const updatedAt = DateTime.formatIso(yield* DateTime.now);
          let before: MatterBotConnection | undefined;
          let unlisted = false;
          const connection = yield* connections
            .update(bot.id, server, (current) => {
              before = current;
              // A refresh dropped the tool meanwhile: nothing would be stored, so nothing is confirmed.
              unlisted =
                current !== undefined &&
                Object.keys(input.tools).some(
                  (name) => !current.tools.some((tool) => tool.name === name),
                );
              return current === undefined || unlisted
                ? null
                : {
                    ...current,
                    tools: current.tools.map((tool) => ({
                      ...tool,
                      mode: Object.hasOwn(input.tools, tool.name)
                        ? input.tools[tool.name]!
                        : tool.mode,
                    })),
                    updatedAt,
                  };
            })
            .pipe(Effect.mapError(storage));
          if (connection === null)
            return unlisted ? json({ error: "conflict" }, 409) : json({ error: "not_found" }, 404);
          return json(yield* saved(bot, connection, before));
        }),
      ),
      route("DELETE", `${base}/:server`, (bot, server) =>
        connections.remove(bot.id, server).pipe(
          Effect.mapError(storage),
          Effect.andThen(
            server.startsWith(googlePrefix)
              ? google.disconnect(bot.id, server).pipe(Effect.mapError(storage))
              : Effect.void,
          ),
          Effect.andThen(
            server.startsWith(apiPrefix)
              ? secrets.remove(secrets.file(bot.id, server)).pipe(Effect.mapError(storage))
              : Effect.void,
          ),
          Effect.andThen(rulesChanged(bot, server, null)),
          Effect.flatMap((still) => olderRules(bot, still)),
          Effect.map((olderRules) => json({ ok: true, ...olderRules })),
        ),
      ),
    );
  }),
);
