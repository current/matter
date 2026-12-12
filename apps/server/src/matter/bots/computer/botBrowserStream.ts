import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { HttpServerResponse, type HttpServerRequest } from "effect/http";
import type { BotBrowser } from "./BotBrowser.ts";

const decode = new TextDecoder();

function message(chunk: Uint8Array | string): Record<string, unknown> | undefined {
  if (chunk.length > 32_768) return;
  try {
    const value: unknown = JSON.parse(typeof chunk === "string" ? chunk : decode.decode(chunk));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export const streamBotBrowser = Effect.fn("BotComputer.streamBrowser")(function* (
  request: HttpServerRequest.HttpServerRequest,
  surface: BotBrowser,
  control: boolean,
) {
  const incoming = NodeHttpServerRequest.toIncomingMessage(request);
  delete incoming.headers["sec-websocket-extensions"];
  const socket = yield* request.upgrade;
  const reader = yield* socket.reader;
  const writer = yield* socket.writer;
  const changes = yield* Queue.sliding<void>(1);
  const controls = control ? surface.controls() : null;
  if (controls) yield* Effect.addFinalizer(() => Effect.promise(controls.release));
  const changed = () => {
    Queue.offerUnsafe(changes, undefined);
  };
  yield* Effect.acquireRelease(
    Effect.sync(() => surface.subscribe(changed)),
    (off) => Effect.sync(off),
  );
  let lastHeader: string | undefined;
  let lastFrame: Uint8Array | undefined;
  let inFlight = false;
  let problem = false;
  const send = Effect.gen(function* () {
    yield* Queue.take(changes);
    const { header, frame, closed } = surface.snapshot();
    if (closed || incoming.socket.writableLength > 4 * 1024 * 1024) return yield* Effect.interrupt;
    if (problem) {
      problem = false;
      yield* writer.write('{"type":"problem"}');
    }
    if (lastHeader !== header) {
      lastHeader = header;
      yield* writer.write(header);
    }
    // One unacknowledged image per device. Slower viewers skip intermediates without stalling others.
    if (!inFlight && frame && lastFrame !== frame) {
      lastFrame = frame;
      inFlight = true;
      yield* writer.write(frame);
    }
  });
  const receive = Effect.fnUntraced(function* (chunk: Uint8Array | string) {
    const event = message(chunk);
    if (!event) return;
    if (event.type === "ack") {
      inFlight = false;
      changed();
      return;
    }
    if (!controls) return;
    // Drain a dispatched key or click before the lease can pass back to the bot.
    yield* Effect.tryPromise({
      try: () => controls.input(event),
      catch: () => "input-failed" as const,
    }).pipe(
      Effect.catch(() =>
        Effect.sync(() => {
          problem = true;
          changed();
        }),
      ),
      Effect.uninterruptible,
    );
  });
  const read = reader.pull.pipe(
    Effect.flatMap((chunks) => Effect.forEach(chunks, receive, { discard: true })),
  );
  return yield* Effect.raceFirst(Effect.forever(send), Effect.forever(read)).pipe(
    Effect.onInterrupt(() => Effect.sync(() => incoming.socket.destroy())),
    Effect.as(HttpServerResponse.empty()),
  );
});
