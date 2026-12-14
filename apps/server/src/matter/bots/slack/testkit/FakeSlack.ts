// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-json-in-effect -- A local stand-in for slack.com: node:http for the Web API.
import * as NodeHttp from "node:http";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import type { SlackMessageEvent } from "../matterBotSlackRouting.ts";

export interface FakePost {
  readonly channel: string;
  readonly markdown_text: string;
  readonly thread_ts?: string;
  readonly username?: string;
}
export interface FakeSlackOptions {
  readonly botToken?: string;
  readonly appToken?: string;
  readonly users?: Readonly<Record<string, string>>;
  /** A DM's other person, by channel id, as conversations.info reports it. */
  readonly dmUsers?: Readonly<Record<string, string>>;
  readonly channels?: ReadonlyArray<{ id: string; name: string; is_private?: boolean }>;
  /** The app the socket says hello from; set it apart from the bot token's app (A1) to mismatch. */
  readonly socketAppId?: string;
  /** bots.info fails, so the bot token's app can't be known. */
  readonly botsInfoFails?: boolean | "missing_scope";
}

/**
 * Slack for tests and dev checks: the Web API methods Bot Slack calls, and a Socket Mode
 * WebSocket that says hello, sends events_api envelopes, takes acks and can ask to reconnect.
 */
export const make = Effect.fn("FakeSlack.make")(function* (
  options: FakeSlackOptions = {},
): Effect.fn.Return<FakeSlack, never, Scope.Scope> {
  const botToken = options.botToken ?? "xoxb-fake";
  const appToken = options.appToken ?? "xapp-fake";
  const channels = options.channels ?? [{ id: "C1", name: "general" }];
  const acks = yield* Queue.unbounded<string>();
  const posts = yield* Queue.unbounded<FakePost>();
  const connections = yield* Queue.unbounded<number>();
  let socket: { write: (frame: string) => Effect.Effect<void, Socket.SocketError> } | null = null;
  let opened = 0;
  let envelopes = 0;
  let ts = 1_700_000_000;

  const ws = yield* NodeSocketServer.makeWebSocket({
    host: "127.0.0.1",
    port: 0,
    path: "/link",
  }).pipe(Effect.orDie);
  const wsAddress = ws.address;
  if (wsAddress._tag !== "InetAddressV4")
    return yield* Effect.die("Unexpected fake Slack address.");
  yield* ws
    .run((conn) =>
      Effect.gen(function* () {
        const writer = yield* conn.writer;
        const reader = yield* conn.reader;
        socket = { write: (frame) => writer.write(frame) };
        yield* writer.write(
          JSON.stringify({
            type: "hello",
            num_connections: 1,
            connection_info: { app_id: options.socketAppId ?? "A1" },
          }),
        );
        yield* Queue.offer(connections, ++opened);
        const decoder = new TextDecoder();
        while (true)
          for (const frame of yield* reader.pull) {
            const text = typeof frame === "string" ? frame : decoder.decode(frame);
            const parsed = JSON.parse(text) as { envelope_id?: string };
            if (parsed.envelope_id) yield* Queue.offer(acks, parsed.envelope_id);
          }
      }).pipe(Effect.scoped, Effect.ignore),
    )
    .pipe(Effect.forkScoped);

  const answer = (method: string, auth: string, params: URLSearchParams): unknown => {
    const token = auth.replace(/^Bearer /, "");
    if (method === "apps.connections.open")
      return token === appToken
        ? { ok: true, url: `ws://127.0.0.1:${wsAddress.port}/link` }
        : { ok: false, error: "invalid_auth" };
    if (token !== botToken) return { ok: false, error: "invalid_auth" };
    switch (method) {
      case "auth.test":
        return {
          ok: true,
          team: "Acme",
          team_id: "T1",
          user: "matter",
          user_id: "UAPP",
          bot_id: "B1",
        };
      case "bots.info":
        return options.botsInfoFails
          ? {
              ok: false,
              error: options.botsInfoFails === true ? "ratelimited" : options.botsInfoFails,
            }
          : { ok: true, bot: { id: params.get("bot"), app_id: "A1" } };
      case "chat.postMessage": {
        const post: FakePost = {
          channel: params.get("channel") ?? "",
          markdown_text: params.get("markdown_text") ?? "",
          ...(params.get("thread_ts") ? { thread_ts: params.get("thread_ts")! } : {}),
          ...(params.get("username") ? { username: params.get("username")! } : {}),
        };
        Queue.offerUnsafe(posts, post);
        return { ok: true, channel: post.channel, ts: `${++ts}.000100` };
      }
      case "users.info": {
        const id = params.get("user") ?? "";
        return { ok: true, user: { id, profile: { display_name: options.users?.[id] ?? id } } };
      }
      case "conversations.info": {
        const id = params.get("channel") ?? "";
        const known = channels.find((c) => c.id === id);
        return {
          ok: true,
          channel: {
            id,
            name: known?.name,
            is_im: id.startsWith("D"),
            ...(id.startsWith("D") && options.dmUsers?.[id] ? { user: options.dmUsers[id] } : {}),
            is_mpim: id.startsWith("G") && !known,
          },
        };
      }
      case "conversations.list":
        return {
          ok: true,
          channels: channels.map((c) => ({ ...c, is_member: true })),
          response_metadata: { next_cursor: "" },
        };
      default:
        return { ok: false, error: "unknown_method" };
    }
  };
  const http = yield* Effect.acquireRelease(
    Effect.callback<NodeHttp.Server>((resume) => {
      const server = NodeHttp.createServer((req, res) => {
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          const method = (req.url ?? "").replace(/^\/api\//, "").split("?")[0]!;
          const reply = answer(method, req.headers.authorization ?? "", new URLSearchParams(body));
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(reply));
        });
      });
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.callback<void>((resume) => void server.close(() => resume(Effect.void))),
  );
  const port = (http.address() as { port: number }).port;

  const write = (frame: unknown) =>
    socket
      ? socket.write(JSON.stringify(frame)).pipe(Effect.orDie)
      : Effect.die("No Bot Slack connection.");
  return {
    apiUrl: `http://127.0.0.1:${port}/api`,
    botToken,
    appToken,
    acks,
    posts,
    connections,
    /** Sends one event as an events_api envelope and returns the envelope id to await. */
    send: (eventId: string, event: SlackMessageEvent, retryAttempt = 0) =>
      Effect.gen(function* () {
        const envelopeId = `env-${++envelopes}`;
        yield* write({
          envelope_id: envelopeId,
          type: "events_api",
          accepts_response_payload: false,
          retry_attempt: retryAttempt,
          payload: { type: "event_callback", team_id: "T1", event_id: eventId, event },
        });
        return envelopeId;
      }),
    disconnect: (reason: "refresh_requested" | "warning" | "link_disabled") =>
      write({ type: "disconnect", reason }),
  };
});
export interface FakeSlack {
  readonly apiUrl: string;
  readonly botToken: string;
  readonly appToken: string;
  readonly acks: Queue.Queue<string>;
  readonly posts: Queue.Queue<FakePost>;
  readonly connections: Queue.Queue<number>;
  readonly send: (
    eventId: string,
    event: SlackMessageEvent,
    retryAttempt?: number,
  ) => Effect.Effect<string>;
  readonly disconnect: (
    reason: "refresh_requested" | "warning" | "link_disabled",
  ) => Effect.Effect<void>;
}
