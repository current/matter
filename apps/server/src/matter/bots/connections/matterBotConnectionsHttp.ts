import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  mcpServerTransportSummary,
  MatterBotConnectionUpdate,
  type MatterBot,
  type MatterBotConnectionsState,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as ProviderSessionManager from "../../../orchestration-v2/ProviderSessionManager.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { mainThreadIdFor } from "../MatterBotService.ts";
import * as Store from "../MatterBotStore.ts";
import { mergeListedTools, supportsPerToolModes } from "./botConnectionPolicy.ts";
import * as Connections from "./MatterBotConnections.ts";
import { probeMcpTools } from "./probeMcpTools.ts";

const STATUS = {
  disabled: 404,
  not_found: 404,
  conflict: 409,
  invalid_path: 400,
  invalid_request: 400,
  limit: 429,
  forbidden: 403,
  storage: 500,
  thread: 409,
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
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const storage = (cause: unknown) => new Store.MatterBotError({ reason: "storage", cause });

    /**
     * A session's tools are fixed when it opens, so a change closes the bot's idle sessions and
     * its next message opens one with the new rules. A session that is working keeps its tools
     * until it ends.
     */
    const reopenIdleSessions = Effect.fn("MatterBotConnectionsHttp.reopenIdleSessions")(
      function* (bot: MatterBot) {
        const threadId = mainThreadIdFor(bot.id);
        const { providerSessions } = yield* projections.getThreadRecords(threadId, [
          "providerSessions",
        ]);
        for (const session of providerSessions) {
          if (session.status === "stopped" || session.status === "error") continue;
          if (!(yield* sessions.isLive(session.id))) continue;
          const others = yield* sessions.otherWorkingThreads({
            providerSessionId: session.id,
            threadId,
          });
          if (others.length > 0) continue;
          yield* sessions.releaseUnlessBusy({
            providerSessionId: session.id,
            ownProviderThreadIds: [],
            throughRunOrdinal: 0,
            reason: "manual_shutdown",
            detail: "The bot's connections changed.",
          });
        }
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("Matter Bot connections: could not reopen sessions", cause),
      ),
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
        perTool: supportsPerToolModes(driver ?? bot.providerInstanceId),
      } satisfies MatterBotConnectionsState;
    });
    /** Lists the server's tools now; a failure keeps the grant and the tools it had. */
    const listTools = Effect.fn("MatterBotConnectionsHttp.listTools")(function* (
      bot: MatterBot,
      server: string,
    ) {
      const { servers } = yield* projectServers(bot);
      const config = servers[server];
      if (config === undefined) return yield* new Store.MatterBotError({ reason: "not_found" });
      // Off in MCP settings: no chat would get it, so there is nothing to list.
      if (!config.enabled) return yield* new Store.MatterBotError({ reason: "conflict" });
      const listed = yield* Effect.tryPromise({
        try: () => probeMcpTools(config.transport),
        catch: (cause) => (cause instanceof Error ? cause.message : "Listing failed."),
      }).pipe(
        Effect.map((tools) => ({ tools, error: null })),
        Effect.catch((error) => Effect.succeed({ tools: null, error })),
      );
      const updatedAt = DateTime.formatIso(yield* DateTime.now);
      // Merged with what is stored now, so a rule changed while the listing ran is kept.
      const connection = yield* connections
        .update(bot.id, server, (current) => ({
          server,
          tools:
            listed.tools === null
              ? (current?.tools ?? [])
              : mergeListedTools(current?.tools ?? [], listed.tools),
          listError: listed.error,
          updatedAt,
        }))
        .pipe(Effect.mapError(storage));
      yield* reopenIdleSessions(bot);
      return connection;
    });
    const find = (bot: MatterBot, server: string) =>
      connections.list(bot.id).pipe(
        Effect.mapError(storage),
        Effect.map((all) => all.find((entry) => entry.server === server)),
      );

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
      // Adding lists the tools: read-only ones are allowed, the rest ask.
      route("POST", `${base}/:server`, (bot, server) =>
        Effect.gen(function* () {
          const connection = yield* listTools(bot, server);
          return json({ connection }, 201);
        }),
      ),
      route("POST", `${base}/:server/refresh`, (bot, server) =>
        Effect.gen(function* () {
          const previous = yield* find(bot, server);
          if (previous === undefined) return json({ error: "not_found" }, 404);
          return json({ connection: yield* listTools(bot, server) });
        }),
      ),
      route("PATCH", `${base}/:server`, (bot, server) =>
        Effect.gen(function* () {
          const input = yield* readJson(decodeUpdate);
          if (input === null) return INVALID_REQUEST;
          const updatedAt = DateTime.formatIso(yield* DateTime.now);
          const connection = yield* connections
            .update(bot.id, server, (current) =>
              current === undefined
                ? null
                : {
                    ...current,
                    tools: current.tools.map((tool) => ({
                      ...tool,
                      mode: input.tools[tool.name] ?? tool.mode,
                    })),
                    updatedAt,
                  },
            )
            .pipe(Effect.mapError(storage));
          if (connection === null) return json({ error: "not_found" }, 404);
          yield* reopenIdleSessions(bot);
          return json({ connection });
        }),
      ),
      route("DELETE", `${base}/:server`, (bot, server) =>
        connections
          .remove(bot.id, server)
          .pipe(
            Effect.mapError(storage),
            Effect.andThen(reopenIdleSessions(bot)),
            Effect.as(json({ ok: true })),
          ),
      ),
    );
  }),
);
