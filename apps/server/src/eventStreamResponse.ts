import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

// Cloudflare closes idle streams after about 100 seconds.
const HEARTBEAT = { every: Duration.seconds(20), frame: ": ping\n\n" };

/** Server-sent events with a heartbeat, never cached or buffered on the way. */
export const eventStreamResponse = <A>(
  events: Stream.Stream<A>,
  encode: (event: A) => Effect.Effect<string, Schema.SchemaError>,
  /** A heartbeat the reader can hear. The default is a comment, which an EventSource skips. */
  beat: { readonly every: Duration.Duration; readonly frame: string } = HEARTBEAT,
) => {
  const data = events.pipe(
    Stream.mapEffect((event) =>
      encode(event).pipe(
        Effect.map((json) => [`data: ${json}\n\n`]),
        // The reader misses one update instead of the whole stream.
        Effect.catch(() =>
          Effect.logWarning("Dropped a stream event that failed to encode.").pipe(Effect.as([])),
        ),
      ),
    ),
    Stream.flattenIterable,
  );
  const heartbeat = Stream.tick(beat.every).pipe(Stream.map(() => beat.frame));
  return HttpServerResponse.stream(
    data.pipe(Stream.merge(heartbeat, { haltStrategy: "left" }), Stream.encodeText),
    {
      contentType: "text/event-stream",
      // no-transform keeps the compression middleware from buffering the stream.
      headers: { "cache-control": "no-store, no-transform", "x-accel-buffering": "no" },
    },
  );
};
