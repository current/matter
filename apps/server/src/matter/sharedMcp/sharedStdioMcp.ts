// One stdio MCP server process serving many HTTP MCP sessions. Matter is the server's only
// client: it initializes it once, gives each session's requests ids of its own and routes the
// answers back. Plain Node, behind MatterSharedMcp, so the protocol logic tests without a server.
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers -- A stdio process driven by its own callbacks, at the adapter boundary.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";

const SHARED_MCP_PROTOCOL_VERSION = "2025-06-18";

export interface SharedStdioSpec {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
}

export interface SharedStdioOptions {
  /** Stopped after this long with no request in flight. */
  readonly idleMs: number;
  /** What `roots/list` answers: the project folder, or nothing for a machine-wide server. */
  readonly roots: ReadonlyArray<{ readonly uri: string; readonly name?: string }>;
  /** Longest a request may wait for its answer. */
  readonly requestTimeoutMs?: number;
  readonly onEvent?: (event: SharedStdioEvent) => void;
}

export type SharedStdioEvent =
  | { readonly type: "started"; readonly pid: number | undefined }
  | {
      readonly type: "stopped";
      readonly reason: "idle" | "exit" | "closed";
      readonly stderr: string;
    };

type JsonRpcId = string | number;
interface JsonRpcMessage {
  readonly jsonrpc?: string;
  readonly id?: JsonRpcId | null;
  readonly method?: string;
  readonly params?: Record<string, unknown>;
  readonly result?: unknown;
  readonly error?: unknown;
}

export interface SharedExchangeInput {
  /** The session the client names, absent before `initialize`. */
  readonly sessionId: string | undefined;
  /** Who may use a session: the T3 credential that opened it. */
  readonly owner: string;
  readonly body: unknown;
  /** Tools this caller may neither list nor call. */
  readonly hiddenTools?: ReadonlySet<string>;
  readonly signal?: AbortSignal;
}

export type SharedExchangeResult =
  | { readonly status: 200; readonly body: unknown; readonly sessionId?: string }
  | { readonly status: 202 }
  | { readonly status: 400 | 404 | 502; readonly body: unknown };

interface Pending {
  readonly resolve: (message: JsonRpcMessage) => void;
  readonly reject: (error: Error) => void;
}

const MAX_SESSIONS = 512;
const STDERR_KEPT = 4096;

const rpcError = (id: JsonRpcId | null | undefined, code: number, message: string) => ({
  jsonrpc: "2.0",
  id: id ?? null,
  error: { code, message },
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class SharedStdioMcpServer {
  private child: NodeChildProcess.ChildProcessWithoutNullStreams | undefined;
  private initialized: Promise<JsonRpcMessage["result"]> | undefined;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private inFlight = 0;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private stderr = "";
  private closed = false;
  /** Session id → owner; insertion order is least recently opened first. */
  private readonly sessions = new Map<string, string>();

  private readonly spec: SharedStdioSpec;
  private readonly options: SharedStdioOptions;

  constructor(spec: SharedStdioSpec, options: SharedStdioOptions) {
    this.spec = spec;
    this.options = options;
  }

  get running(): boolean {
    return this.child !== undefined;
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  /** Answers one HTTP POST body (a message or, from older clients, a batch). */
  async exchange(input: SharedExchangeInput): Promise<SharedExchangeResult> {
    if (this.closed) return { status: 404, body: rpcError(null, -32000, "Server closed") };
    const messages = Array.isArray(input.body) ? input.body : [input.body];
    if (messages.length === 0 || !messages.every(isRecord)) {
      return { status: 400, body: rpcError(null, -32600, "Invalid request") };
    }
    const typed = messages as ReadonlyArray<JsonRpcMessage>;
    const opening = typed.some((message) => message.method === "initialize");
    let sessionId = input.sessionId;
    if (opening) {
      sessionId = NodeCrypto.randomUUID();
    } else if (sessionId === undefined || this.sessions.get(sessionId) !== input.owner) {
      // Unknown or someone else's: the client starts a session of its own.
      return { status: 404, body: rpcError(null, -32001, "Session not found") };
    }
    const answers = (await Promise.all(typed.map((message) => this.one(message, input)))).filter(
      (answer) => answer !== undefined,
    );
    if (opening && sessionId !== undefined) {
      this.sessions.set(sessionId, input.owner);
      while (this.sessions.size > MAX_SESSIONS) {
        this.sessions.delete(this.sessions.keys().next().value!);
      }
    }
    if (answers.length === 0) return { status: 202 };
    return {
      status: 200,
      body: Array.isArray(input.body) ? answers : answers[0],
      ...(opening && sessionId !== undefined ? { sessionId } : {}),
    };
  }

  /** Ends a session (HTTP DELETE); the process stays for others. */
  endSession(sessionId: string, owner: string): boolean {
    if (this.sessions.get(sessionId) !== owner) return false;
    this.sessions.delete(sessionId);
    return true;
  }

  close(): void {
    this.closed = true;
    this.stop("closed");
  }

  private async one(message: JsonRpcMessage, input: SharedExchangeInput) {
    const { method, id } = message;
    if (method === undefined) return undefined; // A client's answer: Matter asked it nothing.
    const isRequest = id !== undefined && id !== null;
    if (!isRequest) {
      // initialized was sent once, by Matter; progress and roots changes have no one to reach.
      return undefined;
    }
    if (method === "initialize") {
      try {
        const result = await this.ensureStarted();
        return { jsonrpc: "2.0", id, result };
      } catch (error) {
        return rpcError(id, -32603, `Couldn't start the MCP server: ${String(error)}`);
      }
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    const hidden = input.hiddenTools;
    if (method === "tools/call" && hidden !== undefined) {
      const name = message.params?.name;
      if (typeof name === "string" && hidden.has(name)) {
        return rpcError(id, -32602, `Tool ${name} is not available to this chat.`);
      }
    }
    let answer: JsonRpcMessage;
    try {
      answer = await this.forward(message, input.signal);
    } catch (error) {
      return rpcError(id, -32603, String(error instanceof Error ? error.message : error));
    }
    if (
      method === "tools/list" &&
      hidden !== undefined &&
      hidden.size > 0 &&
      isRecord(answer.result) &&
      Array.isArray(answer.result.tools)
    ) {
      const tools = answer.result.tools.filter(
        (tool) => !(isRecord(tool) && typeof tool.name === "string" && hidden.has(tool.name)),
      );
      return { jsonrpc: "2.0", id, result: { ...answer.result, tools } };
    }
    return { ...answer, jsonrpc: "2.0", id };
  }

  private async forward(message: JsonRpcMessage, signal: AbortSignal | undefined) {
    await this.ensureStarted();
    const ownId = this.nextId++;
    // Progress notifications have no stream back to the caller here.
    const params = isRecord(message.params?._meta)
      ? (() => {
          const { progressToken: _token, ...meta } = message.params!._meta as Record<
            string,
            unknown
          >;
          return { ...message.params, _meta: meta };
        })()
      : message.params;
    return this.request(ownId, message.method!, params, signal);
  }

  private request(
    ownId: number,
    method: string,
    params: Record<string, unknown> | undefined,
    signal?: AbortSignal,
  ): Promise<JsonRpcMessage> {
    return new Promise<JsonRpcMessage>((resolve, reject) => {
      this.busy();
      let settled = false;
      const timeoutMs = this.options.requestTimeoutMs ?? 65 * 60 * 1000;
      const finish = () => {
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        this.pending.delete(ownId);
        this.idle();
      };
      const timer = setTimeout(() => {
        if (settled) return;
        finish();
        this.send({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: ownId },
        });
        reject(new Error("The MCP server didn't answer in time."));
      }, timeoutMs);
      const onAbort = () => {
        if (settled) return;
        finish();
        this.send({
          jsonrpc: "2.0",
          method: "notifications/cancelled",
          params: { requestId: ownId, reason: "The client hung up." },
        });
        reject(new Error("Cancelled"));
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pending.set(ownId, {
        resolve: (answer) => {
          if (settled) return;
          finish();
          resolve(answer);
        },
        reject: (error) => {
          if (settled) return;
          finish();
          reject(error);
        },
      });
      this.send({
        jsonrpc: "2.0",
        id: ownId,
        method,
        ...(params === undefined ? {} : { params }),
      });
    });
  }

  private ensureStarted(): Promise<JsonRpcMessage["result"]> {
    if (this.initialized !== undefined) return this.initialized;
    const started = this.start();
    this.initialized = started;
    started.catch(() => {
      if (this.initialized === started) this.initialized = undefined;
    });
    return started;
  }

  private async start(): Promise<JsonRpcMessage["result"]> {
    const child = NodeChildProcess.spawn(this.spec.command, [...this.spec.args], {
      cwd: this.spec.cwd,
      env: { ...process.env, ...this.spec.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    this.stderr = "";
    let buffered = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffered += chunk;
      let newline = buffered.indexOf("\n");
      while (newline !== -1) {
        const line = buffered.slice(0, newline).trim();
        buffered = buffered.slice(newline + 1);
        if (line.length > 0) this.receive(line);
        newline = buffered.indexOf("\n");
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_KEPT);
    });
    const exited = new Promise<never>((_, reject) => {
      const onGone = (cause: unknown) => {
        if (this.child === child) this.gone("exit");
        reject(new Error(`exited before it answered (${String(cause)}) ${this.stderr.trim()}`));
      };
      child.once("error", onGone);
      child.once("exit", (code, signal) => onGone(signal ?? code));
    });
    exited.catch(() => undefined);
    this.options.onEvent?.({ type: "started", pid: child.pid });
    const answer = await Promise.race([
      this.request(this.nextId++, "initialize", {
        protocolVersion: SHARED_MCP_PROTOCOL_VERSION,
        capabilities: { roots: { listChanged: false } },
        clientInfo: { name: "matter-shared-mcp", version: "1" },
      }),
      exited,
    ]);
    if (answer.error !== undefined || !isRecord(answer.result)) {
      this.stop("exit");
      throw new Error(`initialize failed: ${JSON.stringify(answer.error)}`);
    }
    this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    return answer.result;
  }

  private receive(line: string) {
    let message: JsonRpcMessage;
    try {
      message = JSON.parse(line) as JsonRpcMessage;
    } catch {
      return; // A server logging to stdout; nothing to route.
    }
    if (!isRecord(message)) return;
    const id = message.id as JsonRpcId | null | undefined;
    const method = message.method;
    if (method !== undefined) {
      if (id === undefined || id === null) return; // Notifications have no stream back.
      if (method === "ping") return this.send({ jsonrpc: "2.0", id, result: {} });
      if (method === "roots/list") {
        return this.send({ jsonrpc: "2.0", id, result: { roots: this.options.roots } });
      }
      // Sampling and elicitation need one client to ask; a shared copy has many.
      return this.send(rpcError(id, -32601, `${method} is not available on a shared server`));
    }
    if (typeof id !== "number") return;
    this.pending.get(id)?.resolve(message);
  }

  private send(message: unknown) {
    const child = this.child;
    if (child === undefined || !child.stdin.writable) return;
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  private busy() {
    this.inFlight += 1;
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer);
      this.idleTimer = undefined;
    }
  }

  private idle() {
    this.inFlight -= 1;
    if (this.inFlight > 0 || this.child === undefined) return;
    this.idleTimer = setTimeout(() => this.stop("idle"), this.options.idleMs);
    this.idleTimer.unref?.();
  }

  private gone(reason: "idle" | "exit" | "closed") {
    const child = this.child;
    if (child === undefined) return;
    this.child = undefined;
    this.initialized = undefined;
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer);
    this.idleTimer = undefined;
    for (const pending of this.pending.values()) {
      pending.reject(new Error(`The MCP server stopped. ${this.stderr.trim()}`.trim()));
    }
    this.options.onEvent?.({ type: "stopped", reason, stderr: this.stderr });
  }

  private stop(reason: "idle" | "exit" | "closed") {
    const child = this.child;
    if (child === undefined) return;
    this.gone(reason);
    child.stdin.end();
    child.kill("SIGTERM");
    const force = setTimeout(() => child.kill("SIGKILL"), 3000);
    force.unref?.();
    child.once("exit", () => clearTimeout(force));
  }
}
