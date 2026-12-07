// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off -- A short-lived promise-based MCP client: spawn a stdio server or POST to an HTTP one.
import * as NodeChildProcess from "node:child_process";
import {
  MatterBotConnectionListFailure,
  mcpServerVariableRecord,
  type MatterBotConnectionTool,
  type McpServerTransport,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export type ListedTool = Omit<MatterBotConnectionTool, "mode">;

/** A listing that failed, with the kind that tells the user what to fix. */
export class McpProbeError extends Schema.TaggedError<McpProbeError>()("McpProbeError", {
  kind: MatterBotConnectionListFailure,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}
export const isMcpProbeError = Schema.is(McpProbeError);

const TIMEOUT_MS = 20_000;
const MAX_PAGES = 20;
const CLIENT = { name: "matter-bot-connections", version: "1" };
const PROTOCOL = "2025-06-18";

interface RpcResponse {
  readonly id?: unknown;
  readonly result?: unknown;
  readonly error?: { readonly message?: unknown };
}
type Rpc = (method: string, params?: unknown) => Promise<unknown>;
type Notify = (method: string) => Promise<void>;

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

function toListed(raw: unknown): ListedTool | null {
  const tool = record(raw);
  if (typeof tool.name !== "string" || tool.name.trim() === "") return null;
  const annotations = record(tool.annotations);
  const title =
    typeof tool.title === "string"
      ? tool.title
      : typeof annotations.title === "string"
        ? annotations.title
        : undefined;
  return {
    name: tool.name,
    ...(title === undefined ? {} : { title }),
    ...(typeof tool.description === "string"
      ? { description: tool.description.slice(0, 600) }
      : {}),
    readOnly: annotations.readOnlyHint === true,
  };
}

async function listAll(rpc: Rpc, notify: Notify): Promise<ListedTool[]> {
  await rpc("initialize", { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: CLIENT });
  await notify("notifications/initialized");
  const tools: ListedTool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = record(await rpc("tools/list", cursor === undefined ? {} : { cursor }));
    for (const raw of Array.isArray(result.tools) ? result.tools : []) {
      const tool = toListed(raw);
      if (tool !== null && !tools.some((entry) => entry.name === tool.name)) tools.push(tool);
    }
    cursor = typeof result.nextCursor === "string" ? result.nextCursor : undefined;
    if (cursor === undefined) break;
  }
  return tools;
}

const failure = (response: RpcResponse) =>
  new Error(
    typeof response.error?.message === "string" ? response.error.message : "The server refused.",
  );

async function listStdio(
  transport: Extract<McpServerTransport, { type: "stdio" }>,
  signal: AbortSignal,
) {
  const child = NodeChildProcess.spawn(transport.command, [...transport.args], {
    env: { ...process.env, ...mcpServerVariableRecord(transport.env) },
    stdio: ["pipe", "pipe", "ignore"],
    signal,
  });
  const pending = new Map<number, (response: RpcResponse) => void>();
  let buffer = "";
  let nextId = 1;
  const exited = new Promise<never>((_, reject) => {
    child.once("error", (cause) =>
      reject(
        new McpProbeError({
          kind: "stopped",
          message: `Its command could not start (${cause.message}).`,
          cause,
        }),
      ),
    );
    child.once("exit", (code) =>
      reject(
        new McpProbeError({ kind: "stopped", message: `The server exited (${code ?? "signal"}).` }),
      ),
    );
  });
  exited.catch(() => undefined);
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let newline: number;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line === "") continue;
      try {
        const message = JSON.parse(line) as RpcResponse;
        if (typeof message.id === "number") pending.get(message.id)?.(message);
      } catch {
        // Servers may log to stdout; only JSON-RPC lines matter.
      }
    }
  });
  const send = (message: object) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const rpc: Rpc = async (method, params) => {
    const id = nextId++;
    const answered = new Promise<RpcResponse>((resolve) => pending.set(id, resolve));
    send({ jsonrpc: "2.0", id, method, params });
    const response = await Promise.race([answered, exited]);
    pending.delete(id);
    if (response.error !== undefined) throw failure(response);
    return response.result;
  };
  try {
    return await listAll(rpc, async (method) => {
      send({ jsonrpc: "2.0", method });
    });
  } finally {
    child.kill();
  }
}

/** Streamable HTTP: each reply is JSON, or an SSE stream whose message answers the request. */
async function listHttp(
  transport: Extract<McpServerTransport, { type: "http" }>,
  signal: AbortSignal,
) {
  let session: string | null = null;
  let nextId = 1;
  const post = async (body: object) => {
    const response = await fetch(transport.url, {
      method: "POST",
      signal,
      headers: {
        ...mcpServerVariableRecord(transport.headers),
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": PROTOCOL,
        ...(session === null ? {} : { "mcp-session-id": session }),
      },
      body: JSON.stringify(body),
    }).catch((cause: unknown) => {
      throw new McpProbeError({
        kind: "unreachable",
        message: "The server could not be reached.",
        cause,
      });
    });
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
  const rpc: Rpc = async (method, params) => {
    const id = nextId++;
    const response = await post({ jsonrpc: "2.0", id, method, params });
    const text = await response.text();
    const messages = (response.headers.get("content-type") ?? "").includes("text/event-stream")
      ? text
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trim())
      : [text];
    for (const raw of messages) {
      try {
        const message = JSON.parse(raw) as RpcResponse;
        if (message.id !== id) continue;
        if (message.error !== undefined) throw failure(message);
        return message.result;
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
    }
    throw new Error("The server sent no answer.");
  };
  return listAll(rpc, async (method) => {
    await post({ jsonrpc: "2.0", method });
  });
}

/**
 * The server's tools, from a short-lived connection that is closed afterwards. Rejects with a
 * `McpProbeError`.
 */
export async function probeMcpTools(
  transport: McpServerTransport,
  timeoutMs = TIMEOUT_MS,
): Promise<ListedTool[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return transport.type === "stdio"
      ? await listStdio(transport, controller.signal)
      : await listHttp(transport, controller.signal);
  } catch (error) {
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
    clearTimeout(timer);
  }
}
