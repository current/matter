// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-random, effecttsgo/global-json-in-effect -- Test servers use unique arbitrary ids, node:http and the platform socket server only.
import * as NodeHttp from "node:http";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";

export interface FakeDiscordPost {
  readonly channelId: string;
  readonly content: string;
  readonly message_reference?: { message_id?: string; channel_id?: string };
}
export interface FakeDiscord {
  readonly apiUrl: string;
  readonly token: string;
  readonly posts: Queue.Queue<FakeDiscordPost>;
  readonly connections: Queue.Queue<number>;
  readonly identifies: Queue.Queue<Record<string, unknown>>;
  readonly resumes: Queue.Queue<Record<string, unknown>>;
  readonly heartbeats: Queue.Queue<unknown>;
  /** Sends MESSAGE_CREATE over the open gateway socket; false before one connects. */
  readonly sendMessageCreate: (payload: Record<string, unknown>) => Effect.Effect<boolean>;
  readonly requestReconnect: Effect.Effect<boolean>;
  readonly close: Effect.Effect<void>;
}

/** Discord REST and Gateway for tests: identity, resume metadata, heartbeats, messages and posts. */
export const make = Effect.fn("FakeDiscord.make")(function* (
  input: {
    failFirstPosts?: number;
  } = {},
): Effect.fn.Return<FakeDiscord, never, Scope.Scope> {
  const token = "discord-test-token";
  const posts = yield* Queue.unbounded<FakeDiscordPost>();
  const connections = yield* Queue.unbounded<number>();
  const identifies = yield* Queue.unbounded<Record<string, unknown>>();
  const resumes = yield* Queue.unbounded<Record<string, unknown>>();
  const heartbeats = yield* Queue.unbounded<unknown>();
  let postFailures = input.failFirstPosts ?? 0;
  let socket: { write: (frame: string) => Effect.Effect<void, Socket.SocketError> } | null = null;
  let opened = 0;
  let sequence = 0;

  const ws = yield* NodeSocketServer.makeWebSocket({
    host: "127.0.0.1",
    port: 0,
    path: "/gateway",
  }).pipe(Effect.orDie);
  const wsAddress = ws.address;
  if (wsAddress._tag !== "InetAddressV4")
    return yield* Effect.die("Unexpected fake Discord gateway address.");
  const gatewayUrl = `ws://127.0.0.1:${wsAddress.port}/gateway`;
  yield* ws
    .run((conn) =>
      Effect.gen(function* () {
        const writer = yield* conn.writer;
        const reader = yield* conn.reader;
        socket = { write: (frame) => writer.write(frame) };
        yield* writer.write(JSON.stringify({ op: 10, d: { heartbeat_interval: 100 } }));
        yield* Queue.offer(connections, ++opened);
        const decoder = new TextDecoder();
        while (true)
          for (const frame of yield* reader.pull) {
            const text = typeof frame === "string" ? frame : decoder.decode(frame);
            const parsed = JSON.parse(text) as { op?: number; d?: Record<string, unknown> };
            if (parsed.op === 1) {
              yield* Queue.offer(heartbeats, parsed.d);
              continue;
            }
            if (parsed.op === 2) {
              yield* Queue.offer(identifies, parsed.d ?? {});
              yield* writer.write(
                JSON.stringify({
                  op: 0,
                  t: "READY",
                  s: ++sequence,
                  d: {
                    session_id: "fake-session",
                    resume_gateway_url: gatewayUrl,
                    user: { id: "9001", username: "matterbot", global_name: "Matter" },
                  },
                }),
              );
              continue;
            }
            if (parsed.op === 6) {
              yield* Queue.offer(resumes, parsed.d ?? {});
              yield* writer.write(JSON.stringify({ op: 0, t: "RESUMED", s: ++sequence, d: {} }));
            }
          }
      }).pipe(Effect.scoped, Effect.ignore),
    )
    .pipe(Effect.forkScoped);

  const server = NodeHttp.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const send = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.headers.authorization !== `Bot ${token}`)
        return send(401, { message: "401: Unauthorized" });
      if (req.url === "/users/@me")
        return send(200, { id: "9001", username: "matterbot", global_name: "Matter" });
      if (req.url === "/gateway/bot") return send(200, { url: gatewayUrl });
      const match = req.url?.match(/^\/channels\/([^/]+)\/messages$/);
      if (match) {
        if (postFailures-- > 0) return send(500, { message: "temporary failure" });
        const json = body ? JSON.parse(body) : {};
        const post = { ...json, channelId: decodeURIComponent(match[1]!) } as FakeDiscordPost;
        Queue.offerUnsafe(posts, post);
        return send(200, {
          id: `m${Date.now()}${Math.floor(Math.random() * 100000)}`,
          channel_id: post.channelId,
        });
      }
      send(404, { message: "not found" });
    });
  });
  yield* Effect.promise(
    () => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)),
  ).pipe(Effect.orDie);
  const address = server.address();
  if (typeof address !== "object" || address === null)
    return yield* Effect.die("No fake Discord address");
  return {
    apiUrl: `http://127.0.0.1:${address.port}`,
    token,
    posts,
    connections,
    identifies,
    resumes,
    heartbeats,
    sendMessageCreate: (payload) =>
      Effect.suspend(() => {
        if (!socket) return Effect.succeed(false);
        return socket
          .write(JSON.stringify({ op: 0, t: "MESSAGE_CREATE", s: ++sequence, d: payload }))
          .pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
      }),
    requestReconnect: Effect.suspend(() => {
      if (!socket) return Effect.succeed(false);
      return socket.write(JSON.stringify({ op: 7, d: null })).pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );
    }),
    close: Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))).pipe(
      Effect.orDie,
    ),
  };
});
