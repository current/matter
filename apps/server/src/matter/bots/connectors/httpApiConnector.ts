// oxlint-disable effecttsgo/node-builtin-import -- Pin HTTPS to the address checked by the connector host.
import * as NodeDnsPromises from "node:dns/promises";
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import { parseDocument } from "yaml";
import type { MatterBotApiInstall, MatterBotConnectionTool } from "@t3tools/contracts";
import { hashToolInput } from "@t3tools/provider-core/server/McpProviderSessions";

export const apiPrefix = "API/";
const invalid = () => new Error("Unsupported connector request");
const sensitive = /(auth|token|cookie|secret|password|key|signature|credential)/i;
const allowed = (address: string) =>
  NodeNet.isIPv4(address) &&
  !/^(?:0|10|127|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.(?:0|88|168)|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.(?:18|19|51)|203\.0|22[4-9]|23\d|24\d|25\d)\./.test(
    address,
  );
type Fields = Record<string, unknown>;
const obj = (value: unknown): Fields => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Fields;
};
export function apiInstall(config: MatterBotApiInstall) {
  const url = new URL(config.url);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.port ||
    url.hostname.startsWith("[") ||
    (NodeNet.isIPv4(url.hostname) && !allowed(url.hostname))
  )
    throw invalid();
  if (config.auth !== "none" && (!config.credential || /[\r\n]/.test(config.credential)))
    throw invalid();
  if (config.auth === "header" || config.auth === "query") {
    if (
      !config.name ||
      !/^[-a-zA-Z0-9_]+$/.test(config.name) ||
      /^(host|connection|content-.*|transfer-encoding|upgrade|proxy-.*|forwarded|expect|te|trailer)$/i.test(
        config.name,
      )
    )
      throw invalid();
  }
  const operations = new Map<string, { method: string; path: string }>();
  function add(name: string, method: string, path: string) {
    if (
      !/^[\w.-]{1,150}$/.test(name) ||
      operations.has(name) ||
      operations.size >= 100 ||
      !/^\/[a-zA-Z0-9_.\-/{}]*$/.test(path) ||
      path.includes("..")
    )
      throw invalid();
    operations.set(name, { method, path });
  }
  if (config.format === "openapi") {
    const doc = parseDocument(config.document ?? "", { schema: "core", strict: true });
    if (doc.errors.length) throw invalid();
    const spec = obj(doc.toJS({ maxAliasCount: 0 }));
    for (const [path, item] of Object.entries(obj(spec.paths))) {
      for (const [method, operation] of Object.entries(obj(item))) {
        if (!["get", "put", "patch", "post", "delete"].includes(method)) continue;
        const id = obj(operation).operationId;
        add(
          typeof id === "string" ? id : method + "_" + path.replace(/\W/g, "_"),
          method.toUpperCase(),
          path,
        );
      }
    }
  } else if (config.format === "graphql") add("graphql", "POST", "/");
  else
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"])
      add("secret_request_" + method.toLowerCase(), method, "/");
  if (!operations.size) throw invalid();
  const tools: MatterBotConnectionTool[] = Array.from(operations, ([name, op]) => ({
    name,
    description: op.method + " " + op.path,
    readOnly: op.method === "GET",
    mode: "ask",
    inputSchema: {
      type: "object",
      properties: { path: { type: "object" }, query: { type: "object" }, body: { type: "object" } },
      additionalProperties: false,
    },
  }));
  const server =
    apiPrefix +
    url.hostname +
    "/" +
    hashToolInput({
      url: url.href,
      operations: [...operations],
      auth: config.auth,
      name: config.name,
    }).slice(0, 16);
  return { tools, server, operations };
}
export async function callApi(
  config: MatterBotApiInstall,
  name: string,
  args: Fields,
  signal: AbortSignal,
) {
  const operation = apiInstall(config).operations.get(name);
  if (!operation || Object.keys(args).some((k) => !["path", "query", "body"].includes(k)))
    throw invalid();
  const url = new URL(config.url);
  const { method, path } = operation;
  if (config.format === "openapi")
    url.pathname =
      url.pathname.replace(/\/$/, "") +
      path.replace(/\{([^}]+)\}/g, (_, k: string) => {
        const value = obj(args.path)[k];
        if (typeof value !== "string" || !/^[-\w]+$/.test(value)) throw invalid();
        return value;
      });
  for (const [key, value] of Object.entries(obj(args.query ?? {}))) {
    if (sensitive.test(key) || key === config.name || typeof value !== "string") throw invalid();
    url.searchParams.set(key, value);
  }
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const secret = config.credential;
  if (secret) {
    if (config.auth === "bearer") headers.Authorization = "Bearer " + secret;
    if (config.auth === "header") headers[config.name!] = secret;
    if (config.auth === "query") url.searchParams.set(config.name!, secret);
  }
  const { address } = await NodeDnsPromises.lookup(url.hostname, { family: 4 });
  if (!allowed(address)) throw invalid();
  return new Promise<string>((resolve, reject) => {
    const req = NodeHttps.request(
      url,
      {
        headers,
        agent: false,
        method,
        family: 4,
        lookup: (_hostname, _opts, cb) => cb(null, address, 4),
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      },
      (response) => {
        if (!response.statusCode || response.statusCode >= 300) {
          response.destroy();
          reject(invalid());
          return;
        }
        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on("error", reject);
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > 256000) response.destroy(invalid());
          else chunks.push(chunk);
        });
        response.on("end", () => {
          let text = Buffer.concat(chunks).toString();
          if (secret)
            for (const value of [
              secret,
              encodeURIComponent(secret),
              Buffer.from(secret).toString("base64"),
            ])
              text = text.replaceAll(value, "[redacted]");
          resolve(text);
        });
      },
    );
    req.on("error", reject);
    req.end(method === "GET" ? undefined : JSON.stringify(args.body ?? {}));
  });
}
