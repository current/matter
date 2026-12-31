import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { managedCapabilityDenial } from "@t3tools/contracts/managedPolicy";
import {
  MatterBotConnectionListFailure,
  MatterBotConnectionTool,
  type MatterBotConnection,
  type MatterBotConnectionPreview,
} from "@t3tools/contracts/matterBotConnections";
import {
  MATTER_BOT_MCP_PRESETS,
  type MatterBotPresetInstall,
} from "@t3tools/contracts/matterBotMcpPresets";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import { MATTER_GOOGLE_GUIDE_URL } from "@t3tools/shared/matterLinks";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { agentTools } from "../../../mcp/resolveAgentTools.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import { MatterBotError, MatterBotStore, layer as storeLayer } from "../MatterBotStore.ts";
import { botIdForThread, mergeListedTools } from "./botConnectionPolicy.ts";
import { makeBotSessionStamps } from "./botSessionRules.ts";
import { GoogleConnector } from "../connectors/googleOAuthConnector.ts";
import { vault } from "../connectors/connectorVault.ts";
import { McpClientOAuth, publicMcpDestination } from "../../../mcp/McpClientOAuth.ts";
import { presetServer, presetTransport } from "./presetServer.ts";
import { discoverConnectionTools, probe } from "./probeMcpTools.ts";

const Tools = Schema.fromJsonString(Schema.Array(MatterBotConnectionTool));
const decodeTools = Schema.decodeUnknownEffect(Tools);
const encodeTools = Schema.encodeSync(Tools);
const isListFailure = Schema.is(MatterBotConnectionListFailure);

interface Row {
  readonly server: string;
  readonly tools_json: string;
  readonly list_error: string | null;
  readonly list_error_kind: string | null;
  readonly updated_at: string;
}

const toConnection = Effect.fnUntraced(function* (row: Row) {
  return {
    server: row.server,
    // An unreadable rule could be Off. Never turn it into an unrestricted server.
    tools: yield* decodeTools(row.tools_json),
    listError: row.list_error,
    // A failure stored before kinds were kept reads as the general one.
    ...(row.list_error === null
      ? {}
      : { listErrorKind: isListFailure(row.list_error_kind) ? row.list_error_kind : "failed" }),
    updatedAt: row.updated_at,
  } satisfies MatterBotConnection;
});

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const store = yield* MatterBotStore;
  // Fork state outside upstream's migrations, created idempotently.
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_connections (bot_id TEXT NOT NULL, server TEXT NOT NULL, tools_json TEXT NOT NULL, list_error TEXT, updated_at TEXT NOT NULL, PRIMARY KEY(bot_id,server))`;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(matter_bot_connections)`;
  if (!columns.some((column) => column.name === "list_error_kind"))
    yield* sql`ALTER TABLE matter_bot_connections ADD COLUMN list_error_kind TEXT`;

  const sessionRules = makeBotSessionStamps();
  const listings = new Map<string, symbol>();

  const list = Effect.fn("MatterBotConnections.list")(function* (botId: string) {
    const rows = yield* sql<Row>`SELECT server, tools_json, list_error, list_error_kind, updated_at
      FROM matter_bot_connections WHERE bot_id=${botId} ORDER BY server`;
    return yield* Effect.forEach(rows, toConnection);
  });
  const save = Effect.fn("MatterBotConnections.save")(function* (
    botId: string,
    connection: MatterBotConnection,
  ) {
    const kind = connection.listError === null ? null : (connection.listErrorKind ?? "failed");
    yield* sql`INSERT INTO matter_bot_connections(bot_id,server,tools_json,list_error,list_error_kind,updated_at)
      VALUES(${botId},${connection.server},${encodeTools(connection.tools)},${connection.listError},${kind},${connection.updatedAt})
      ON CONFLICT(bot_id,server) DO UPDATE SET tools_json=excluded.tools_json,
        list_error=excluded.list_error, list_error_kind=excluded.list_error_kind,
        updated_at=excluded.updated_at`;
  });
  const remove = Effect.fn("MatterBotConnections.remove")(function* (
    botId: string,
    server: string,
  ) {
    listings.delete(`${botId}/${server}`);
    yield* sql`DELETE FROM matter_bot_connections WHERE bot_id=${botId} AND server=${server}`;
  });

  // A bot's upstream tools run only through the host gate. Stamps invalidate cached tool lists.
  const restrict = Effect.fn("MatterBotConnections.restrict")(function* (input: {
    readonly threadId: ThreadId;
    readonly rootThreadId: ThreadId | undefined;
    readonly driver: string | undefined;
    readonly tools: McpProviderSessionTools;
  }) {
    const botId = botIdForThread(input.threadId, input.rootThreadId);
    if (botId === null) return input.tools;

    // Sessions open before turn context checks whether the bot can run.
    const bot = yield* store.get(botId).pipe(Effect.orElseSucceed(() => null));
    const connections = !bot?.enabled
      ? []
      : yield* list(botId).pipe(
          Effect.tapError(() =>
            Effect.logWarning("Could not read a bot's connections; withholding its MCP servers.", {
              botId,
            }),
          ),
          Effect.orElseSucceed(() => []),
        );
    sessionRules.reading(
      botId,
      input.threadId,
      connections,
      input.tools.servers.map((server) => server.name),
    );
    return agentTools([], input.tools.disabledSkills, input.tools.disabledAgentMcpServers);
  });

  /**
   * Reads, changes and writes one connection in a transaction, so a slow tool listing and a
   * rule change made meanwhile both survive. `change` returning null leaves it as it was.
   */
  const update = Effect.fn("MatterBotConnections.update")(function* (
    botId: string,
    server: string,
    change: (current: MatterBotConnection | undefined) => MatterBotConnection | null,
  ) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const rows =
          yield* sql<Row>`SELECT server, tools_json, list_error, list_error_kind, updated_at
          FROM matter_bot_connections WHERE bot_id=${botId} AND server=${server}`;
        const next = change(rows[0] === undefined ? undefined : yield* toConnection(rows[0]));
        if (next === null) return null;
        // Later writes carry later times, so a client can tell which answer is the newer one.
        const previous = rows[0]?.updated_at;
        const stored =
          previous !== undefined && previous >= next.updatedAt
            ? {
                ...next,
                updatedAt: DateTime.formatIso(
                  DateTime.add(DateTime.makeUnsafe(previous), { milliseconds: 1 }),
                ),
              }
            : next;
        yield* save(botId, stored);
        return stored;
      }),
    );
  });

  const storage = (cause: unknown) => new MatterBotError({ reason: "storage", cause });
  type Target = Pick<MatterBot, "id" | "projectId">;
  const requestTools = Effect.fn("MatterBotConnections.requestTools")(function* (
    bot: Target,
    server: string,
    operation: "add" | "refresh" | "preview",
  ) {
    const validate = Effect.gen(function* () {
      const current = yield* store.get(bot.id);
      if (!current.enabled || current.projectId !== bot.projectId)
        return yield* new MatterBotError({ reason: "conflict" });
    });
    yield* validate;
    const settings = yield* ServerSettings.ServerSettingsService;
    const initial = yield* settings.getSettings.pipe(Effect.mapError(storage));
    const config = resolveProjectSettings(initial, bot.projectId).settings.mcpServers[server];
    if (!config) return yield* new MatterBotError({ reason: "not_found" });
    if (!config.enabled) return yield* new MatterBotError({ reason: "conflict" });
    if (operation !== "add") {
      const saved = yield* list(bot.id).pipe(Effect.mapError(storage));
      const attached = saved.some((entry) => entry.server === server);
      if (operation === "preview" && attached)
        return yield* new MatterBotError({ reason: "conflict" });
      if (operation === "refresh" && !attached)
        return yield* new MatterBotError({ reason: "not_found" });
    }
    const listed = yield* discoverConnectionTools(
      { name: server, transport: config.transport },
      managedCapabilityDenial(settings.managedPolicy, "mcpGateway") === undefined,
    ).pipe(Effect.result);
    yield* validate;
    const matches = (current: typeof initial) =>
      Equal.equals(
        config,
        resolveProjectSettings(current, bot.projectId).settings.mcpServers[server],
      );
    return { settings, matches, listed };
  });
  // A preview must never enter the saved-rule path or supersede a pending grant.
  const preview = Effect.fn("MatterBotConnections.preview")(function* (
    bot: Target,
    server: string,
  ) {
    const { settings, matches, listed } = yield* requestTools(bot, server, "preview");
    if (
      !matches(yield* settings.getSettings.pipe(Effect.mapError(storage))) ||
      (yield* list(bot.id).pipe(Effect.mapError(storage))).some((entry) => entry.server === server)
    )
      return yield* new MatterBotError({ reason: "conflict" });
    const tools = listed._tag === "Success" ? listed.success : [];
    return {
      botId: bot.id,
      server,
      total: tools.length,
      tools: tools.slice(0, 512).map(({ name, readOnly }) => ({ name, readOnly })),
      listErrorKind: listed._tag === "Failure" ? listed.failure.kind : null,
    } satisfies MatterBotConnectionPreview;
  }, Effect.scoped);

  const discover = Effect.fn("MatterBotConnections.discover")(function* (
    bot: Target,
    server: string,
    operation: "add" | "refresh",
  ) {
    const key = `${bot.id}/${server}`;
    const request = Symbol();
    listings.set(key, request);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (listings.get(key) === request) listings.delete(key);
      }),
    );
    const { settings, matches, listed } = yield* requestTools(bot, server, operation);
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    let before: MatterBotConnection | undefined;
    const connection = yield* settings
      .withSettingsSnapshot((current) => {
        if (!matches(current)) return Effect.succeed(null);
        return update(bot.id, server, (saved) => {
          // Removal or a newer listing supersedes this request. A concurrent rule edit survives.
          if (listings.get(key) !== request || (!saved && operation === "refresh")) return null;
          before = saved;
          const previous = saved?.tools ?? [];
          return listed._tag === "Failure"
            ? {
                server,
                tools: previous,
                listError: listed.failure.message,
                listErrorKind: listed.failure.kind,
                updatedAt,
              }
            : {
                server,
                tools: mergeListedTools(previous, listed.success),
                listError: null,
                updatedAt,
              };
        });
      })
      .pipe(Effect.mapError(storage));
    if (connection === null) return yield* new MatterBotError({ reason: "conflict" });
    return { connection, before };
  }, Effect.scoped);

  const installPreset = Effect.fn("MatterBotConnections.installPreset")(function* (
    bot: Target,
    input: MatterBotPresetInstall,
    origin?: string,
    refresh = false,
  ) {
    const preset = MATTER_BOT_MCP_PRESETS.find((item) => item.id === input.presetId);
    if (
      !preset ||
      !publicMcpDestination(preset.url) ||
      (input.token !== undefined && preset.auth !== "bearer") ||
      (input.callbackUrl !== undefined && preset.auth !== "oauth")
    )
      return yield* new MatterBotError({ reason: "invalid_request" });
    const validate = Effect.gen(function* () {
      const current = yield* store.get(bot.id);
      if (!current.enabled || current.archivedAt || current.projectId !== bot.projectId)
        return yield* new MatterBotError({ reason: "conflict" });
    });
    yield* validate;
    const server = "MCP/" + preset.id;
    const key = bot.id + "/" + server;
    const request = Symbol();
    listings.set(key, request);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        if (listings.get(key) === request) listings.delete(key);
      }),
    );
    const previous = (yield* list(bot.id).pipe(Effect.mapError(storage))).find(
      (c) => c.server === server,
    );
    if (refresh && !previous) return yield* new MatterBotError({ reason: "not_found" });
    if (preset.auth === "bearer" && !input.token && !refresh)
      return yield* new MatterBotError({ reason: "invalid_request" });
    const settings = yield* ServerSettings.ServerSettingsService;
    const initial = yield* settings.getSettings.pipe(Effect.mapError(storage));
    const servers = resolveProjectSettings(initial, bot.projectId).settings.mcpServers;
    const oauth = yield* McpClientOAuth;
    const target = presetServer(bot.id, preset, servers);
    const start = Effect.gen(function* () {
      const registered = target.transport.type === "http" && target.transport.oauth?.clientId;
      if (!registered && (preset.id === "gmail" || preset.id === "google-calendar"))
        return {
          problem: `${preset.name} needs your own Google key on this machine. Follow ${MATTER_GOOGLE_GUIDE_URL}`,
        };
      const result = yield* oauth.start(target, { publicOnly: true }).pipe(Effect.result);
      if (result._tag === "Failure")
        return { problem: result.failure.detail.replaceAll(target.name, preset.name) };
      if (!publicMcpDestination(result.success.authorizationUrl))
        return yield* new MatterBotError({ reason: "invalid_request" });
      return { ...result.success, google: false };
    });
    if (preset.auth === "oauth" && !refresh) {
      const google = yield* GoogleConnector;
      if (
        !previous &&
        !input.callbackUrl &&
        google.configured &&
        (preset.id === "gmail" || preset.id === "google-calendar")
      ) {
        const service = preset.id === "gmail" ? "gmail" : "calendar";
        const authorizationUrl = yield* google
          .start(bot.id, { service, access: "read" }, origin)
          .pipe(
            Effect.mapError((cause) => new MatterBotError({ reason: "invalid_request", cause })),
          );
        return { authorizationUrl, google: true };
      }
      if (input.callbackUrl) {
        const completed = yield* oauth.complete(target, input.callbackUrl).pipe(Effect.result);
        if (completed._tag === "Failure")
          return { problem: completed.failure.detail.replaceAll(target.name, preset.name) };
      } else if (!(yield* oauth.holdsToken(target))) return yield* start;
    }
    const listed = yield* presetTransport(bot.id, preset, servers, input.token).pipe(
      Effect.flatMap(probe),
      Effect.result,
    );
    yield* validate;
    if (listings.get(key) !== request) return yield* new MatterBotError({ reason: "conflict" });
    if (listed._tag === "Failure" && !refresh) {
      if (preset.auth === "oauth" && !input.callbackUrl && listed.failure.kind === "sign_in")
        return yield* start;
      return { problem: listed.failure.message };
    }
    if (input.token) {
      const secrets = yield* vault;
      yield* secrets.save(secrets.file(bot.id, server), input.token).pipe(Effect.mapError(storage));
    }
    const updatedAt = DateTime.formatIso(yield* DateTime.now);
    let before: MatterBotConnection | undefined;
    const connection = yield* update(bot.id, server, (current) => {
      if (listings.get(key) !== request || (refresh && !current)) return null;
      before = current;
      const tools = current?.tools ?? [];
      return listed._tag === "Failure"
        ? {
            server,
            tools,
            updatedAt,
            listError: listed.failure.message,
            listErrorKind: listed.failure.kind,
          }
        : { server, tools: mergeListedTools(tools, listed.success), updatedAt, listError: null };
    }).pipe(Effect.mapError(storage));
    if (!connection) return yield* new MatterBotError({ reason: "conflict" });
    return { connection, before, preset };
  }, Effect.scoped);

  return { list, save, update, remove, restrict, preview, discover, installPreset, sessionRules };
});

export class MatterBotConnections extends Context.Service<
  MatterBotConnections,
  Effect.Success<typeof make>
>()("t3/matter/bots/connections/MatterBotConnections") {}

export const layerWithStore = Layer.effect(MatterBotConnections, make);
export const layer = layerWithStore.pipe(Layer.provide(storeLayer));
