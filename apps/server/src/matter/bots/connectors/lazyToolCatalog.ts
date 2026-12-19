import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";
import type { MatterBotConnectionTool } from "@t3tools/contracts";

type Args = Record<string, unknown>;
export type Entry = MatterBotConnectionTool & { server: string; id: string };
export const prefix = "matter_bot_connector_";
const search = prefix + "search_tools",
  load = prefix + "load_tool",
  execute = prefix + "execute_tool";
export function scopeTool(server: string, tool: MatterBotConnectionTool): Entry {
  const suffix = hashToolInput({ server, name: tool.name }).slice(0, 16);
  return {
    ...tool,
    server,
    id: prefix + tool.name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 25) + "__" + suffix,
  };
}
const schema = (properties: Record<string, Args>, required: string[] = []) => ({
  type: "object" as const,
  properties,
  required,
  additionalProperties: false,
});
const describe = (e: Entry) => ({
  name: e.id,
  description: e.server + ": " + (e.description ?? e.name),
  inputSchema: { ...e.inputSchema, type: "object" as const },
});
export function catalog(entries: Entry[]) {
  const lazy = entries.length > 20;
  const groups = Object.groupBy(entries, (e) => e.server);
  const index = Object.entries(groups)
    .map(([server, tools]) => server + ": " + tools?.map((e) => e.name).join(", "))
    .join("\n");
  const text = { type: "string" };
  const tools = lazy
    ? [
        {
          name: search,
          description:
            "Search connected tools. Omit query to list sources." +
            (Buffer.byteLength(index) <= 2048 ? "\n" + index : ""),
          inputSchema: schema({
            query: text,
            group: text,
            limit: { type: "integer", minimum: 1, maximum: 10 },
          }),
        },
        {
          name: load,
          description: "Load the schema for a tool id returned by search.",
          inputSchema: schema({ id: text }, ["id"]),
        },
        {
          name: execute,
          description: "Run a loaded tool by id with its arguments.",
          inputSchema: schema({ id: text, arguments: { type: "object" } }, ["id", "arguments"]),
        },
      ]
    : entries.map(describe);
  function resolve(
    name: string,
    args: Args,
  ): { entry: Entry; args: Args } | { result: unknown } | undefined {
    if (lazy && name === search) {
      const query = String(args.query ?? "")
        .trim()
        .toLowerCase()
        .slice(0, 200);
      if (!query && !args.group)
        return {
          result: Object.entries(groups).map(([group, list]) => ({ group, count: list?.length })),
        };
      const words = query.split(/\s+/);
      const hits = entries.filter(
        (e) =>
          (!args.group || args.group === e.server) &&
          words.every((w) => [e.server, e.name, e.description].join(" ").toLowerCase().includes(w)),
      );
      return {
        result: hits
          .slice(0, query ? Math.min(10, Math.max(1, Number(args.limit) || 10)) : undefined)
          .map(({ id, name, server, description }) => ({
            id,
            name,
            group: server,
            description: description?.slice(0, 500),
          })),
      };
    }
    const entry = entries.find((e) => e.id === (lazy ? args.id : name));
    if (!entry) return;
    if (!lazy) return { entry, args };
    if (name === load) return { result: describe(entry) };
    const input = args.arguments;
    if (name === execute && input && typeof input === "object" && !Array.isArray(input))
      return { entry, args: input as Args };
  }
  return { tools, resolve };
}
