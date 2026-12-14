import { describe, expect, it } from "vite-plus/test";

import {
  type SharedExchangeResult,
  type SharedStdioEvent,
  SharedStdioMcpServer,
} from "./sharedStdioMcp.ts";

// A stdio MCP server that counts its initializes, answers out of order and asks for roots.
const FAKE_SERVER = String.raw`
const readline = require("node:readline");
let inits = 0;
let nextAsk = 1000;
const asks = new Map();
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined && m.method === undefined) return asks.get(m.id)?.(m.result);
  if (m.method === "initialize") {
    inits++;
    return send({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } });
  }
  if (m.method === "tools/list") return send({ jsonrpc: "2.0", id: m.id, result: { tools: [{ name: "echo" }, { name: "secret" }, { name: "roots" }] } });
  if (m.method === "tools/call") {
    const reply = (text) => send({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text }] } });
    if (m.params.name === "roots") {
      const ask = nextAsk++;
      asks.set(ask, (result) => reply(JSON.stringify(result.roots)));
      return send({ jsonrpc: "2.0", id: ask, method: "roots/list" });
    }
    const { text, order } = m.params.arguments;
    // Answers wait for the call that must finish first, so they come back out of order.
    const answer = () => reply(text + ":" + process.pid + ":" + inits);
    if (order === undefined) return answer();
    pendingByOrder.set(order, answer);
    while (pendingByOrder.has(released)) pendingByOrder.get(released++)();
  }
});
const pendingByOrder = new Map();
let released = 0;
`;

interface RpcAnswer {
  readonly id?: number;
  readonly result?: {
    readonly content?: ReadonlyArray<{ readonly text: string }>;
    readonly tools?: ReadonlyArray<{ readonly name: string }>;
  };
  readonly error?: { readonly message: string };
}

const rpc = (answer: SharedExchangeResult): RpcAnswer => {
  if (answer.status !== 200) throw new Error(`status ${answer.status}`);
  return answer.body as RpcAnswer;
};
const text = (answer: SharedExchangeResult) => rpc(answer).result?.content?.[0]?.text ?? "";

const make = (idleMs = 60_000, onEvent?: (event: SharedStdioEvent) => void) =>
  new SharedStdioMcpServer(
    { command: process.execPath, args: ["-e", FAKE_SERVER], env: {}, cwd: process.cwd() },
    {
      idleMs,
      roots: [{ uri: "file:///project", name: "project" }],
      ...(onEvent === undefined ? {} : { onEvent }),
    },
  );

const open = async (server: SharedStdioMcpServer, owner: string) => {
  const opened = await server.exchange({
    sessionId: undefined,
    owner,
    body: { jsonrpc: "2.0", id: 0, method: "initialize", params: {} },
  });
  if (opened.status !== 200 || opened.sessionId === undefined) throw new Error("no session");
  return opened.sessionId;
};

const call = (
  server: SharedStdioMcpServer,
  sessionId: string,
  owner: string,
  id: number,
  params: Record<string, unknown>,
  hiddenTools?: ReadonlySet<string>,
) =>
  server.exchange({
    sessionId,
    owner,
    body: { jsonrpc: "2.0", id, method: "tools/call", params },
    ...(hiddenTools === undefined ? {} : { hiddenTools }),
  });

describe("SharedStdioMcpServer", () => {
  it("serves many sessions from one process, each answer reaching the request that asked", async () => {
    const server = make();
    try {
      const owners = ["a", "b", "c", "d", "e"];
      const sessions = await Promise.all(owners.map((owner) => open(server, owner)));
      // The same client-side id in every session, answered last session first.
      const answers = await Promise.all(
        sessions.map((sessionId, index) =>
          call(server, sessionId, owners[index]!, 7, {
            name: "echo",
            arguments: { text: owners[index], order: owners.length - 1 - index },
          }),
        ),
      );
      const parts = answers.map((answer) => text(answer).split(":"));
      expect(parts.map(([word]) => word)).toEqual(owners);
      expect(answers.every((answer) => rpc(answer).id === 7)).toBe(true);
      expect(new Set(parts.map(([, pid]) => pid)).size).toBe(1);
      expect(parts.every(([, , inits]) => inits === "1")).toBe(true);
    } finally {
      server.close();
    }
  });

  it("keeps a session to its owner and hides tools a caller may not use", async () => {
    const server = make();
    try {
      const sessionId = await open(server, "bot");
      const stranger = await call(server, sessionId, "other", 1, { name: "echo", arguments: {} });
      expect(stranger.status).toBe(404);
      const hidden = new Set(["secret"]);
      const listed = await server.exchange({
        sessionId,
        owner: "bot",
        body: { jsonrpc: "2.0", id: 2, method: "tools/list" },
        hiddenTools: hidden,
      });
      expect(rpc(listed).result?.tools?.map((tool) => tool.name)).toEqual(["echo", "roots"]);
      const refused = await call(
        server,
        sessionId,
        "bot",
        3,
        { name: "secret", arguments: {} },
        hidden,
      );
      expect(rpc(refused).error?.message).toContain("not available");
    } finally {
      server.close();
    }
  });

  it("answers roots/list itself and starts a fresh copy after stopping idle", async () => {
    let stoppedIdle: () => void = () => undefined;
    const stopped = new Promise<void>((resolve) => (stoppedIdle = resolve));
    const server = make(1, (event) => {
      if (event.type === "stopped" && event.reason === "idle") stoppedIdle();
    });
    try {
      const sessionId = await open(server, "a");
      const roots = await call(server, sessionId, "a", 1, { name: "roots", arguments: {} });
      expect(JSON.parse(text(roots))).toEqual([{ uri: "file:///project", name: "project" }]);
      const firstPid = String(server.pid);
      await stopped;
      expect(server.running).toBe(false);
      // The session outlives the stop: its next call initializes a new copy.
      const again = await call(server, sessionId, "a", 2, {
        name: "echo",
        arguments: { text: "x" },
      });
      expect(text(again).split(":")[1]).not.toBe(firstPid);
    } finally {
      server.close();
    }
  });
});
