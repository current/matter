import {
  MatterBotConnectionListFailure,
  MatterBotConnectionTool,
  type MatterBotConnection,
  type ThreadId,
} from "@t3tools/contracts";
import type { McpProviderSessionTools } from "@t3tools/provider-core/server/mcpSession";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { agentTools } from "../../../mcp/resolveAgentTools.ts";
import { botIdForThread, restrictBotServers, supportsPerToolModes } from "./botConnectionPolicy.ts";
import { makeBotSessionStamps } from "./botSessionRules.ts";

const Tools = Schema.fromJsonString(Schema.Array(MatterBotConnectionTool));
const decodeTools = Schema.decodeUnknownSync(Tools);
const encodeTools = Schema.encodeSync(Tools);
const isListFailure = Schema.is(MatterBotConnectionListFailure);

interface Row {
  readonly server: string;
  readonly tools_json: string;
  readonly list_error: string | null;
  readonly list_error_kind: string | null;
  readonly updated_at: string;
}

const toConnection = (row: Row): MatterBotConnection => {
  let tools: MatterBotConnection["tools"];
  try {
    tools = decodeTools(row.tools_json);
  } catch {
    // An unreadable list keeps the grant; every tool then asks first.
    tools = [];
  }
  return {
    server: row.server,
    tools,
    listError: row.list_error,
    // A failure stored before kinds were kept reads as the general one.
    ...(row.list_error === null
      ? {}
      : { listErrorKind: isListFailure(row.list_error_kind) ? row.list_error_kind : "failed" }),
    updatedAt: row.updated_at,
  };
};

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // Fork state outside upstream's migrations, created idempotently.
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_connections (bot_id TEXT NOT NULL, server TEXT NOT NULL, tools_json TEXT NOT NULL, list_error TEXT, updated_at TEXT NOT NULL, PRIMARY KEY(bot_id,server))`;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(matter_bot_connections)`;
  if (!columns.some((column) => column.name === "list_error_kind"))
    yield* sql`ALTER TABLE matter_bot_connections ADD COLUMN list_error_kind TEXT`;

  const sessionRules = makeBotSessionStamps();

  const list = Effect.fn("MatterBotConnections.list")(function* (botId: string) {
    const rows = yield* sql<Row>`SELECT server, tools_json, list_error, list_error_kind, updated_at
      FROM matter_bot_connections WHERE bot_id=${botId} ORDER BY server`;
    return rows.map(toConnection);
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
    yield* sql`DELETE FROM matter_bot_connections WHERE bot_id=${botId} AND server=${server}`;
  });

  /**
   * A bot thread family's sessions get only the servers its bot was granted,
   * with per-tool rules; any other thread keeps its tools. Fails closed: a
   * read error leaves a bot's sessions with no user servers.
   */
  const restrict = Effect.fn("MatterBotConnections.restrict")(function* (input: {
    readonly threadId: ThreadId;
    readonly rootThreadId: ThreadId | undefined;
    readonly driver: string | undefined;
    readonly tools: McpProviderSessionTools;
  }) {
    const botId = botIdForThread(input.threadId, input.rootThreadId);
    if (botId === null) return input.tools;
    const perTool = supportsPerToolModes(input.driver);
    const connections = yield* list(botId).pipe(
      Effect.tapError((cause) =>
        Effect.logWarning("Could not read a bot's connections; withholding its MCP servers.", {
          botId,
          cause,
        }),
      ),
      Effect.orElseSucceed(() => []),
    );
    // Only the servers that reach the session: one that is off in Settings gives it nothing,
    // whatever its rules say.
    sessionRules.reading(
      botId,
      input.threadId,
      connections.filter((connection) =>
        input.tools.servers.some((server) => server.name === connection.server),
      ),
      perTool,
    );
    return agentTools(
      restrictBotServers(input.tools.servers, connections, perTool),
      input.tools.disabledSkills,
    );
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
        const next = change(rows[0] === undefined ? undefined : toConnection(rows[0]));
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

  return { list, save, update, remove, restrict, sessionRules };
});

export class MatterBotConnections extends Context.Service<
  MatterBotConnections,
  Effect.Success<typeof make>
>()("t3/matter/bots/connections/MatterBotConnections") {}

export const layer = Layer.effect(MatterBotConnections, make);
