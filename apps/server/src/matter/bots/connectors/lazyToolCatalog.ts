import { Ajv } from "ajv";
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
const fits = (entry: Entry) =>
  entry.name.length <= 200 && Buffer.byteLength(JSON.stringify(entry.inputSchema ?? {})) <= 100_000;
const words = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

export function prepareArgs(inputSchema: Args | undefined, args: unknown): Args | undefined {
  if (!args || typeof args !== "object" || Array.isArray(args)) return;
  if (!inputSchema) return args as Args;
  try {
    if (Buffer.byteLength(JSON.stringify(inputSchema)) > 100_000 || inputSchema.$async) return;
    const validate = new Ajv({
      strict: false,
      ownProperties: true,
      validateFormats: false,
      useDefaults: true,
      logger: false,
    }).compile(inputSchema);
    const prepared = structuredClone(args);
    if (validate(prepared) === true) return prepared as Args;
  } catch {
    return;
  }
}
const describe = (e: Entry) => ({
  name: e.id,
  description: e.server + ": " + (e.description?.slice(0, 20000) ?? e.name),
  inputSchema: { ...e.inputSchema, type: "object" as const },
});
export function catalog(all: Entry[]) {
  const entries = all.filter(fits);
  const lazy = all.length > 20;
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
      const terms = words(query);
      const hits = entries
        .flatMap((entry) => {
          if (args.group && args.group !== entry.server) return [];
          const name = words(entry.name),
            source = words(entry.server);
          const description = words(entry.description?.slice(0, 2000) ?? "");
          let score = entry.name.toLowerCase() === query ? 100 : 0;
          for (const term of terms) {
            const points = name.includes(term)
              ? 12
              : source.includes(term)
                ? 9
                : name.some((w) => w.startsWith(term))
                  ? 6
                  : source.some((w) => w.includes(term))
                    ? 4
                    : description.some((w) => w.includes(term))
                      ? 1
                      : 0;
            if (!points) return [];
            score += points;
          }
          return [{ entry, score }];
        })
        .sort(
          (a, b) =>
            b.score - a.score ||
            a.entry.server.localeCompare(b.entry.server) ||
            a.entry.name.localeCompare(b.entry.name),
        );
      return {
        result: hits
          .slice(0, query ? Math.min(10, Math.max(1, Number(args.limit) || 10)) : 100)
          .map(({ entry }) => entry)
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
    if (lazy && name === load) return { result: describe(entry) };
    if (lazy && name !== execute) return;
    const prepared = prepareArgs(entry.inputSchema, lazy ? args.arguments : args);
    if (prepared) return { entry, args: prepared };
  }
  return { tools, resolve };
}
