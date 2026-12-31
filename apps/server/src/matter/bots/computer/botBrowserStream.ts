import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type { BotBrowser, BotPointer } from "./BotBrowser.ts";

const decode = new TextDecoder("utf-8", { fatal: true });
const encodeReply = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const maxMessageBytes = 32_768;

function message(chunk: Uint8Array | string): Record<string, unknown> | undefined {
  if (chunk.length > maxMessageBytes) return;
  if (
    typeof chunk === "string" &&
    chunk.length * 3 > maxMessageBytes &&
    Buffer.byteLength(chunk) > maxMessageBytes
  )
    return;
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
  phoneText = false,
) {
  const incoming = NodeHttpServerRequest.toIncomingMessage(request);
  delete incoming.headers["sec-websocket-extensions"];
  const socket = yield* request.upgrade;
  const reader = yield* socket.reader;
  const writer = yield* socket.writer;
  const changes = yield* Queue.sliding<void>(1);
  const connected = () =>
    !incoming.socket.destroyed && !incoming.socket.writableEnded && !incoming.socket.readableEnded;
  const controls = control ? surface.controls(connected) : null;
  const phone =
    controls && phoneText ? { lock: Semaphore.makeUnsafe(1), ids: new Set<string>() } : null;
  if (controls) yield* Effect.addFinalizer(() => Effect.promise(controls.release));
  // Each watch stream keeps only the newest point. Nothing carries over to the next viewer.
  let pendingPoint: BotPointer | undefined;
  const changed = (point?: BotPointer) => {
    if (!control && point) pendingPoint = point;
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
  const congested = () => incoming.socket.writableLength > 4 * 1024 * 1024;
  const flush = Effect.gen(function* () {
    const { header, frame, closed } = surface.snapshot();
    const point = pendingPoint;
    pendingPoint = undefined;
    if (closed || congested()) return yield* Effect.interrupt;
    if (problem) {
      problem = false;
      yield* writer.write('{"type":"problem"}');
    }
    if (lastHeader !== header) {
      lastHeader = header;
      yield* writer.write(header);
    }
    if (point) yield* writer.write(encodeReply({ type: "pointer", ...point }));
    // One unacknowledged image per device. Slower viewers skip intermediates without stalling others.
    if (!inFlight && frame && lastFrame !== frame) {
      lastFrame = frame;
      inFlight = true;
      yield* writer.write(frame);
    }
  });
  const writeTimeout = Effect.timeoutOrElse({
    duration: "2 seconds",
    orElse: () => Effect.interrupt,
  });
  const send = Queue.take(changes).pipe(
    Effect.andThen(phone ? phone.lock.withPermit(flush).pipe(writeTimeout) : flush),
  );
  const receive = Effect.fnUntraced(function* (chunk: Uint8Array | string) {
    const event = message(chunk);
    if (!event) return;
    if (event.type === "ack") {
      inFlight = false;
      changed();
      return;
    }
    if (!controls) return;
    const { type } = event;
    if (type === "phoneSelection" || type === "phoneInsert") {
      const { id, revision, value } = event;
      if (
        !phone ||
        typeof id !== "string" ||
        !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id) ||
        typeof revision !== "number" ||
        !Number.isSafeInteger(revision) ||
        revision <= 0 ||
        phone.ids.has(id)
      )
        return;
      // Never evict a used id while its socket can still replay the request.
      if (!connected() || congested() || phone.ids.size >= 1024) return yield* Effect.interrupt;
      phone.ids.add(id);
      const transfer = Effect.tryPromise({
        try: (signal) => controls.phoneText(type, revision, value, signal),
        catch: () => "transfer-failed" as const,
      }).pipe(
        Effect.interruptible,
        Effect.timeout("2 seconds"),
        Effect.orElseSucceed(() => false),
      );
      // As with ordinary typing, drain a dispatched insertion before handing control back.
      const result = yield* type === "phoneInsert" ? Effect.uninterruptible(transfer) : transfer;
      yield* Effect.gen(function* () {
        if (!connected() || congested()) return yield* Effect.interrupt;
        const ok = result !== false && !!controls.phoneTarget(revision);
        yield* writer.write(
          encodeReply({
            type: "phoneResult",
            id,
            revision,
            ok,
            value: ok && typeof result === "string" ? result : undefined,
          }),
        );
      }).pipe(phone.lock.withPermit, writeTimeout);
      return;
    }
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
