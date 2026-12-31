// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-fetch, effecttsgo/global-timers -- A short-lived promise-based MCP client: spawn a stdio server or POST to an HTTP one.
import * as NodeChildProcess from "node:child_process";
import {
  mcpServerVariableRecord,
  type McpServerTransport,
  type ResolvedMcpServer,
} from "@t3tools/contracts/agentTools";
import {
  MatterBotConnectionListFailure,
  MatterBotConnectionTool,
} from "@t3tools/contracts/matterBotConnections";
import { connectorMessage } from "../connectors/connectorFailure.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { responsePayloads } from "@t3tools/shared/mcpResponsePayloads";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as McpClientOAuth from "../../../mcp/McpClientOAuth.ts";
import {
  environmentReferenceNames,
  expandEnvironmentReferences,
} from "../../../mcp/mcpEnvironmentReferences.ts";
import { parseCredentialDestination } from "../../../mcp/mcpUpstreamDestination.ts";
import { readLoginShellVariables } from "../../../os-jank.ts";

export type ListedTool = Omit<MatterBotConnectionTool, "mode">;

/** A connection failure with the kind that tells the user what to fix. */
export class McpProbeError extends Schema.TaggedError<McpProbeError>()("McpProbeError", {
  kind: MatterBotConnectionListFailure,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
export const isMcpProbeError = Schema.is(McpProbeError);
const isToolName = Schema.is(MatterBotConnectionTool.fields.name);
const needsSignIn = () =>
  new McpProbeError({
    kind: "sign_in",
    message: "The server needs sign-in, so its tools could not be listed.",
  });

const TIMEOUT_MS = 20_000;
const MAX_PAGES = 20;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const CLIENT = { name: "matter-bot-connections", version: "1" };
const PROTOCOL = "2025-06-18";

interface Client {
  send(message: {
    jsonrpc: "2.0";
    id?: number;
    method: string;
    params?: unknown;
  }): Promise<unknown>;
  close(): void | Promise<void>;
}
type Rpc = (method: string, params?: unknown) => Promise<unknown>;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

function toListed(name: string, tool: Record<string, unknown>): ListedTool {
  const annotations = record(tool.annotations);
  const title =
    typeof tool.title === "string"
      ? tool.title
      : typeof annotations.title === "string"
        ? annotations.title
        : undefined;
  return {
    name,
    ...(title === undefined ? {} : { title }),
    ...(typeof tool.description === "string"
      ? { description: tool.description.slice(0, 600) }
      : {}),
    readOnly: annotations.readOnlyHint === true,
    ...(tool.inputSchema ? { inputSchema: record(tool.inputSchema) } : {}),
  };
}

async function listAll<T>(rpc: Rpc, select: (name: string, tool: Record<string, unknown>) => T) {
  const tools = new Map<string, T>();
  const incomplete = () =>
    new McpProbeError({ kind: "failed", message: "The server sent an incomplete tool list." });
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = record(await rpc("tools/list", cursor === undefined ? {} : { cursor }));
    if (!Array.isArray(result.tools)) throw incomplete();
    for (const raw of result.tools) {
      const tool = record(raw);
      const name = tool.name;
      if (!isToolName(name)) throw incomplete();
      if (!tools.has(name)) tools.set(name, select(name, tool));
    }
    if (result.nextCursor == null) return [...tools.values()];
    if (typeof result.nextCursor !== "string" || result.nextCursor === cursor) throw incomplete();
    cursor = result.nextCursor;
  }
  // A partial success would silently drop rules for every tool on the remaining pages.
  throw incomplete();
}

function isReply(message: Record<string, unknown>, id: number) {
  return message.id === id && ("result" in message || "error" in message);
}

function tooLarge() {
  return new McpProbeError({ kind: "failed", message: "The server response was too large." });
}

function openStdio(
  transport: Extract<McpServerTransport, { type: "stdio" }>,
  signal: AbortSignal,
): Client {
  const child = NodeChildProcess.spawn(transport.command, [...transport.args], {
    env: { ...process.env, ...mcpServerVariableRecord(transport.env) },
    stdio: ["pipe", "pipe", "ignore"],
    signal,
  });
  let pending: { id: number; resolve: (response: unknown) => void } | undefined;
  let bytes = 0;
  let buffer = "";
  const stopped = Promise.withResolvers<never>();
  child.once("error", (cause) =>
    stopped.reject(
      new McpProbeError({
        kind: "stopped",
        message: "Its command could not start.",
        cause,
      }),
    ),
  );
  child.once("exit", (code) =>
    stopped.reject(
      new McpProbeError({ kind: "stopped", message: `The server exited (${code ?? "signal"}).` }),
    ),
  );
  const pipeError = (cause: Error) =>
    stopped.reject(
      new McpProbeError({ kind: "stopped", message: "The server disconnected.", cause }),
    );
  child.stdin.on("error", pipeError);
  child.stdout.on("error", pipeError);
  stopped.promise.catch(() => undefined);
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    bytes += Buffer.byteLength(chunk);
    if (bytes > MAX_RESPONSE_BYTES) {
      child.stdout.pause();
      stopped.reject(tooLarge());
      return;
    }
    const start = buffer.length;
    buffer += chunk;
    let newline = buffer.indexOf("\n", start);
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (line === "") continue;
      try {
        const message = record(JSON.parse(line));
        if (pending && isReply(message, pending.id)) pending.resolve(message);
      } catch {
        // Servers may log to stdout; only JSON-RPC lines matter.
      }
    }
  });
  return {
    async send(message) {
      signal.throwIfAborted();
      child.stdin.write(`${JSON.stringify(message)}\n`);
      if (message.id === undefined) return;
      const answer = Promise.withResolvers<unknown>();
      pending = { id: message.id, resolve: answer.resolve };
      try {
        return await Promise.race([answer.promise, stopped.promise]);
      } finally {
        pending = undefined;
      }
    },
    async close() {
      child.stdin.destroy();
      child.stdout.destroy();
      if (child.kill()) {
        const force = setTimeout(() => child.kill("SIGKILL"), 500);
        await new Promise<void>((resolve) => child.once("close", () => resolve()));
        clearTimeout(force);
      }
    },
  };
}

/** Streamable HTTP: each reply is JSON, or an SSE stream whose message answers the request. */
function openHttp(
  transport: Extract<McpServerTransport, { type: "http" }>,
  signal: AbortSignal,
): Client {
  let session: string | null = null;
  let bytes = 0;
  const headers = () => ({
    ...mcpServerVariableRecord(transport.headers),
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": PROTOCOL,
    ...(session === null ? {} : { "mcp-session-id": session }),
  });
  const post = async (message: { method: string }) => {
    signal.throwIfAborted();
    const body = JSON.stringify(message);
    // Fetch can replay even a POST after HTTP 421. A tool call needs a one-shot body.
    const call = message.method === "tools/call";
    const response = await fetch(transport.url, {
      method: "POST",
      redirect: "error",
      signal,
      headers: { ...headers(), "content-length": String(Buffer.byteLength(body)) },
      body: call ? new Blob([body]).stream() : body,
      duplex: "half",
    }).catch((cause: unknown) => {
      throw new McpProbeError({
        kind: "unreachable",
        message: "The server could not be reached.",
        cause,
      });
    });
    if (!response.ok) await response.body?.cancel().catch(() => undefined);
    if (response.status === 401) throw needsSignIn();
    // Signed in or not, the server refuses this: signing in again would change nothing.
    if (response.status === 403)
      throw new McpProbeError({
        kind: "failed",
        message: "The server refused access (HTTP 403).",
      });
    if (!response.ok)
      throw new McpProbeError({
        kind: "unreachable",
        message: `The server answered ${response.status}.`,
      });
    session = response.headers.get("mcp-session-id") ?? session;
    return response;
  };
  return {
    async send(message) {
      const { id } = message;
      const response = await post(message);
      if (id === undefined) {
        await response.body?.cancel().catch(() => undefined);
        return;
      }
      const bounded = response.body?.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            bytes += chunk.byteLength;
            if (bytes > MAX_RESPONSE_BYTES) throw tooLarge();
            controller.enqueue(chunk);
          },
        }),
        { signal },
      );
      const answer = await Effect.runPromise(
        responsePayloads(new Response(bounded, response), (cause) =>
          isMcpProbeError(cause)
            ? cause
            : new McpProbeError({ kind: "failed", message: "The server sent no answer.", cause }),
        ).pipe(
          Stream.map(record),
          Stream.filter((reply) => isReply(reply, id)),
          Stream.runHead,
        ),
        { signal },
      );
      if (answer._tag === "None") throw new Error("The server sent no answer.");
      return answer.value;
    },
    async close() {
      if (session === null) return;
      // Ending an optional HTTP session must never turn a completed write into a failure.
      await fetch(transport.url, {
        method: "DELETE",
        redirect: "error",
        headers: headers(),
        signal: AbortSignal.any([signal, AbortSignal.timeout(1_000)]),
      })
        .then((response) => response.body?.cancel())
        .catch(() => undefined);
    },
  };
}

async function withClient<T>(
  transport: McpServerTransport,
  run: (rpc: Rpc) => Promise<T>,
  caller?: AbortSignal,
  timeoutMs = TIMEOUT_MS,
): Promise<T> {
  caller?.throwIfAborted();
  const controller = new AbortController();
  const signal = caller ? AbortSignal.any([caller, controller.signal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let client: Client | undefined;
  try {
    client =
      transport.type === "stdio" ? openStdio(transport, signal) : openHttp(transport, signal);
    const { send } = client;
    let nextId = 1;
    const rpc: Rpc = async (method, params) => {
      const response = record(await send({ jsonrpc: "2.0", id: nextId++, method, params }));
      if (response.error !== undefined) {
        const { message } = record(response.error);
        if (method === "tools/call")
          throw new McpProbeError({
            kind: "failed",
            message: connectorMessage(message),
            cause: response.error,
          });
        throw new Error(typeof message === "string" ? message : "The server refused.");
      }
      return response.result;
    };
    await rpc("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT });
    await send({ jsonrpc: "2.0", method: "notifications/initialized" });
    return await run(rpc);
  } catch (error) {
    caller?.throwIfAborted();
    if (controller.signal.aborted) {
      throw new McpProbeError({
        kind: "timeout",
        message: "The server did not answer in time.",
        cause: error,
      });
    }
    if (isMcpProbeError(error)) throw error;
    throw new McpProbeError({
      kind: "failed",
      message: "The MCP request failed.",
      cause: error,
    });
  } finally {
    await client?.close();
    clearTimeout(timer);
  }
}

/** The connection settings projection stays separate from the connector's input schemas. */
export function probeMcpTools(
  transport: McpServerTransport,
  timeoutMs = TIMEOUT_MS,
  signal?: AbortSignal,
): Promise<ListedTool[]> {
  return withClient(transport, (rpc) => listAll(rpc, toListed), signal, timeoutMs);
}

export const probe = (transport: McpServerTransport) =>
  Effect.tryPromise({
    try: (signal) => probeMcpTools(transport, TIMEOUT_MS, signal),
    catch: (cause) =>
      isMcpProbeError(cause)
        ? cause
        : new McpProbeError({ kind: "failed", message: "Listing failed.", cause }),
  });

/** Explicit discovery has no provider session. Use the same expanded address and sign-in as its gateway route. */
export const resolveTransport = Effect.fn("MatterBotConnections.resolveTransport")(function* (
  configured: ResolvedMcpServer,
) {
  const environment = yield* HostProcess.Environment;
  const unset = environmentReferenceNames([configured]).filter(
    (name) => environment[name] === undefined,
  );
  const spawner = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  const shell: Partial<Record<string, string>> =
    unset.length === 0 || Option.isNone(spawner)
      ? {}
      : yield* readLoginShellVariables(unset).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner.value),
        );
  const [server] = expandEnvironmentReferences(
    [configured],
    (name) => environment[name] ?? shell[name],
  ).servers;
  if (!server)
    return yield* new McpProbeError({
      kind: "failed",
      message: "A required environment variable is missing.",
    });
  const { transport } = server;
  return transport;
});
export const discoverConnectionTools = Effect.fn("MatterBotConnections.discoverTools")(function* (
  configured: ResolvedMcpServer,
  gatewayEnabled: boolean,
) {
  const transport = yield* resolveTransport(configured);
  const server = { name: configured.name, transport };
  if (!gatewayEnabled || transport.type !== "http" || !parseCredentialDestination(transport.url))
    return yield* probe(transport);
  const oauth = yield* McpClientOAuth.McpClientOAuth;
  if (!(yield* oauth.holdsToken(server))) return yield* probe(transport);

  const headers = transport.headers.filter(
    (header) => header.name.toLowerCase() !== "authorization",
  );
  const list = (token: string) =>
    probe({
      ...transport,
      headers: [...headers, { name: "Authorization", value: `Bearer ${token}`, sensitive: true }],
    });
  // Finish saving any rotated grant even if the client closes the settings page.
  const token = yield* oauth.accessToken(server).pipe(Effect.uninterruptible);
  if (!token) return yield* needsSignIn();
  const listed = yield* list(token).pipe(Effect.result);
  if (listed._tag === "Success") return listed.success;
  if (listed.failure.kind !== "sign_in") return yield* listed.failure;
  // Only discovery can restart after a 401. Never retry a connector action.
  const next = yield* oauth.accessToken(server, token).pipe(Effect.uninterruptible);
  if (!next || next === token) return yield* listed.failure;
  return yield* list(next);
});

interface ConnectorSession {
  readonly listTools: () => Promise<
    ReadonlyArray<{ name: string; inputSchema: unknown; annotations?: unknown }>
  >;
  readonly callTool: (name: string, args: Record<string, unknown>) => Promise<unknown>;
}

// Keep discovery, account verification and the action on a single short-lived client.
// A lost response may follow a successful write, so never reconnect and replay.
export function withConnectorSession<A>(
  transport: McpServerTransport,
  run: (session: ConnectorSession) => Promise<A>,
  signal?: AbortSignal,
): Promise<A> {
  return withClient(
    transport,
    (rpc) =>
      run({
        listTools: () =>
          listAll(rpc, (name, tool) => ({
            name,
            inputSchema: tool.inputSchema,
            ...(tool.annotations === undefined ? {} : { annotations: tool.annotations }),
          })),
        callTool: (name, args) => rpc("tools/call", { name, arguments: args }),
      }),
    signal,
  );
}
