// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off -- A short-lived promise-based MCP client: spawn a stdio server or POST to an HTTP one.
import * as NodeChildProcess from "node:child_process";
import {
  MatterBotConnectionListFailure,
  mcpServerVariableRecord,
  type MatterBotConnectionTool,
  type McpServerTransport,
} from "@t3tools/contracts";
import { responsePayloads } from "@t3tools/shared/mcpResponsePayloads";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

export type ListedTool = Omit<MatterBotConnectionTool, "mode">;

/** A connection failure with the kind that tells the user what to fix. */
export class McpProbeError extends Schema.TaggedError<McpProbeError>()("McpProbeError", {
  kind: MatterBotConnectionListFailure,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
export const isMcpProbeError = Schema.is(McpProbeError);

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
  };
}

async function listAll<T>(rpc: Rpc, select: (name: string, tool: Record<string, unknown>) => T) {
  const tools = new Map<string, T>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = record(await rpc("tools/list", cursor === undefined ? {} : { cursor }));
    for (const raw of Array.isArray(result.tools) ? result.tools : []) {
      const tool = record(raw);
      const name = tool.name;
      if (typeof name === "string" && name.trim() !== "" && !tools.has(name)) {
        tools.set(name, select(name, tool));
      }
    }
    cursor = typeof result.nextCursor === "string" ? result.nextCursor : undefined;
    if (cursor === undefined) break;
  }
  return [...tools.values()];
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
        message: `Its command could not start (${cause.message}).`,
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
    if (response.status === 401)
      throw new McpProbeError({
        kind: "sign_in",
        message: "The server needs sign-in, so its tools could not be listed.",
      });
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
      message: error instanceof Error ? error.message : "Listing failed.",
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
): Promise<ListedTool[]> {
  return withClient(transport, (rpc) => listAll(rpc, toListed), undefined, timeoutMs);
}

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
