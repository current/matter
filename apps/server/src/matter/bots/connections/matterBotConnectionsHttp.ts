import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  mcpServerTransportSummary,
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
import { HttpRouter, type HttpServerResponse } from "effect/http";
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
import { supportsPerToolModes, unlistedToolsAsk } from "./botConnectionPolicy.ts";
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

    /**
     * A connection's rules changed (`connection` null: it was removed): closes the bot's idle
     * sessions, so its next message opens one with the new rules. Succeeds with whether a
     * session is still working on older ones.
     */
    const rulesChanged = (bot: MatterBot, server: string, connection: MatterBotConnection | null) =>
      // A server that is off or gone gives a session nothing, whatever rules are saved for it.
      (connection === null
        ? Effect.succeed(null)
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
      const { settings, servers } = yield* projectServers(bot);
      const driver = settings.providerInstances[bot.providerInstanceId]?.driver;
      return {
        connections: yield* connections.list(bot.id).pipe(Effect.mapError(storage)),
        servers: Object.entries(servers)
          .map(([name, server]) => ({
            name,
            summary: mcpServerTransportSummary(server.transport),
            enabled: server.enabled,
          }))
          .toSorted((left, right) => left.name.localeCompare(right.name)),
        canPreviewTools: bot.enabled,
        perTool: supportsPerToolModes(driver ?? bot.providerInstanceId),
        unlistedToolsAsk: unlistedToolsAsk(driver ?? bot.providerInstanceId),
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
          yield* authenticate(
            method === "GET" ? AuthOrchestrationReadScope : AuthOrchestrationOperateScope,
          );
          const params = yield* HttpRouter.params;
          return yield* store.get(params.id ?? "").pipe(
            Effect.flatMap((bot) => handler(bot, decodeURIComponent(params.server ?? ""))),
            Effect.catchTags({
              MatterBotError: (e) => Effect.succeed(json({ error: e.reason }, STATUS[e.reason])),
            }),
          );
        }).pipe(catchAuthErrors),
      );

    return Layer.mergeAll(
      route("GET", base, (bot) => state(bot).pipe(Effect.map(json))),
      route("POST", `${base}/:server/preview`, (bot, server) =>
        connections.preview(bot, server).pipe(Effect.map(json)),
      ),
      // Adding lists the tools: read-only ones are allowed, the rest ask.
      route("POST", `${base}/:server`, (bot, server) =>
        connections.discover(bot, server, "add").pipe(
          Effect.flatMap(({ connection, before }) => saved(bot, connection, before)),
          Effect.map((answer) => json(answer, 201)),
        ),
      ),
      route("POST", `${base}/:server/refresh`, (bot, server) =>
        connections.discover(bot, server, "refresh").pipe(
          Effect.flatMap(({ connection, before }) => saved(bot, connection, before)),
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
          Effect.andThen(rulesChanged(bot, server, null)),
          Effect.flatMap((still) => olderRules(bot, still)),
          Effect.map((olderRules) => json({ ok: true, ...olderRules })),
        ),
      ),
    );
  }),
);
