// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalRandom:off globalJsonInEffect:off globalTimers:off -- Test servers use unique arbitrary ids and node:http only.
import * as NodeHttp from "node:http";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";

export interface FakeTelegramPost {
  readonly chat_id: unknown;
  readonly text: string;
  readonly reply_parameters?: unknown;
  readonly message_thread_id?: unknown;
}
export interface FakeTelegram {
  readonly apiUrl: string;
  readonly token: string;
  readonly posts: Queue.Queue<FakeTelegramPost>;
  readonly queueUpdate: (update: Record<string, unknown>) => void;
  readonly close: Effect.Effect<void>;
}

/** Telegram Bot API for tests: identity, webhook calls and sendMessage; no real network or token. */
export const make = Effect.fn("FakeTelegram.make")(function* (
  input: {
    failFirstPosts?: number;
  } = {},
): Effect.fn.Return<FakeTelegram, never, Scope.Scope> {
  const token = "telegram-test-token";
  const posts = yield* Queue.unbounded<FakeTelegramPost>();
  let postFailures = input.failFirstPosts ?? 0;
  const updates: Array<Record<string, unknown>> = [];
  const server = NodeHttp.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const send = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      const match = req.url?.match(/^\/bot([^/]+)\/(\w+)$/);
      if (!match) return send(404, { ok: false, error_code: 404, description: "not found" });
      const [, auth, method] = match;
      if (auth !== token)
        return send(200, { ok: false, error_code: 401, description: "Unauthorized" });
      const json = body ? JSON.parse(body) : {};
      if (method === "getMe")
        return send(200, {
          ok: true,
          result: { id: 9001, username: "matter_bot", first_name: "Matter" },
        });
      if (method === "getUpdates") {
        const offset = typeof json.offset === "number" ? json.offset : 0;
        const fresh = updates.filter(
          (update) => typeof update.update_id === "number" && update.update_id >= offset,
        );
        // Empty polls wait briefly, like Telegram's long poll, so tests never spin the client.
        if (!fresh.length) return setTimeout(() => send(200, { ok: true, result: [] }), 25);
        return send(200, { ok: true, result: fresh });
      }
      if (method === "deleteWebhook" || method === "setWebhook")
        return send(200, { ok: true, result: true });
      if (method === "getWebhookInfo") return send(200, { ok: true, result: { url: "" } });
      if (method === "sendMessage") {
        if (postFailures-- > 0)
          return send(200, { ok: false, error_code: 500, description: "temporary failure" });
        Queue.offerUnsafe(posts, json as FakeTelegramPost);
        return send(200, {
          ok: true,
          result: { message_id: 5000 + Math.floor(Math.random() * 100000) },
        });
      }
      send(200, { ok: false, error_code: 400, description: `unknown method ${method}` });
    });
  });
  yield* Effect.promise(
    () => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)),
  ).pipe(Effect.orDie);
  const address = server.address();
  if (typeof address !== "object" || address === null)
    return yield* Effect.die("No fake Telegram address");
  return {
    apiUrl: `http://127.0.0.1:${address.port}`,
    token,
    posts,
    queueUpdate: (update) => {
      updates.push(update);
    },
    close: Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))).pipe(
      Effect.orDie,
    ),
  };
});
