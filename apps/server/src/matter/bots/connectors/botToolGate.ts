import type { MatterBotConnectionTool } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";

const mutation =
  /(^|[_-])(accept|add|approve|archive|assign|buy|cancel|charge|checkout|close|commit|copy|create|delete|deploy|disable|enable|execute|forward|grant|invite|link|mark|merge|modify|move|patch|pay|post|publish|purchase|put|register|reject|remove|rename|replace|reply|reset|revoke|run|schedule|send|set|share|start|stop|submit|subscribe|trigger|unassign|unlink|unsubscribe|update|upload|upsert|write|and|or|then)([_-]|$)/i;
const safeRead = (name: string, declared: boolean) =>
  declared && !mutation.test(name) && /(^|[_-])(get|list|search|find|read)([_-]|$)/i.test(name);
export function decision(tool: MatterBotConnectionTool | undefined, tainted: boolean) {
  if (!tool || tool.mode === "off") return "deny";
  if (tool.mode === "ask") return "ask";
  if (safeRead(tool.name, tool.readOnly)) return "read";
  return tainted || tool.readOnly ? "ask" : "write";
}

export const makeGate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS matter_bot_effects (key TEXT PRIMARY KEY)`;
  const mark = (key: string) =>
    sql`INSERT OR IGNORE INTO matter_bot_effects(key) VALUES(${key}) RETURNING key`.pipe(
      Effect.map((rows) => rows.length === 1),
    );
  return {
    taint: (run: string) => mark("external:" + run),
    tainted: (run: string) =>
      sql`SELECT 1 FROM matter_bot_effects WHERE key=${"external:" + run}`.pipe(
        Effect.map((rows) => rows.length > 0),
      ),
    claim: (run: string, id: string, args: Record<string, unknown>) =>
      mark(hashToolInput({ run, id, args })),
  };
});
