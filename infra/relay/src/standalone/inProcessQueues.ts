import type * as Cloudflare from "@alchemy.run/cloudflare";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as ApnsDeliveries from "../agentActivity/ApnsDeliveries.ts";
import * as ApnsDeliveryQueue from "../agentActivity/ApnsDeliveryQueue.ts";
import * as FcmDeliveryQueueConsumer from "../agentActivity/FcmDeliveryQueueConsumer.ts";
import * as FcmDeliveryQueueSender from "../agentActivity/FcmDeliveryQueueSender.ts";
import * as ManagedEndpointReleaseQueue from "../environments/ManagedEndpointReleaseQueue.ts";
import * as MatterDnsRecords from "../environments/MatterDnsRecords.ts";
import * as RelayRuntime from "../runtime.ts";

type Message = Cloudflare.Queues.Message<unknown>;
type Job = Pick<Message, "id" | "body" | "timestamp" | "attempts">;

const makeQueue = Effect.fn("StandaloneQueue.make")(function* <E, R>(
  name: string,
  batchSize: number,
  retrySeconds: number,
  process: (messages: Stream.Stream<Message>) => Effect.Effect<unknown, E, R>,
) {
  const queue = yield* Queue.bounded<Job>(1_000);
  let sequence = 0;
  const send = Effect.fn("StandaloneQueue.send")(function* (body: unknown) {
    const timestamp = yield* DateTime.nowAsDate;
    yield* Queue.offer(queue, { id: String(++sequence), timestamp, attempts: 1, body });
  });

  const batch = Effect.gen(function* () {
    const jobs = yield* Queue.takeBetween(queue, 1, batchSize);
    const decisions = new Map<string, number | null>();
    const messages = jobs.map((job): Message => ({
      ...job,
      ack: () => {
        decisions.set(job.id, null);
      },
      retry: (options) => {
        decisions.set(job.id, options?.delaySeconds ?? retrySeconds);
      },
    }));
    const failed = yield* process(Stream.fromIterable(messages)).pipe(
      Effect.as(false),
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.interrupt
          : Effect.logWarning("Relay queue batch failed", { name }).pipe(Effect.as(true)),
      ),
    );
    for (const job of jobs) {
      const delay = decisions.has(job.id) ? decisions.get(job.id) : failed ? retrySeconds : null;
      if (delay == null) continue;
      if (job.attempts >= 6) {
        yield* Effect.logError("Relay job exhausted retries", { name, id: job.id });
        continue;
      }
      yield* Queue.offer(queue, { ...job, attempts: job.attempts + 1 }).pipe(
        Effect.delay(delay * 1000),
        Effect.forkScoped,
      );
    }
  });
  return { send, start: batch.pipe(Effect.forever, Effect.forkScoped) };
});

export const make = Effect.gen(function* () {
  const apns = yield* makeQueue("apns", 10, 30, (messages) =>
    ApnsDeliveries.ApnsDeliveries.use((deliveries) => deliveries.processBatch(messages)),
  );
  const fcm = yield* makeQueue("fcm", 100, 30, FcmDeliveryQueueConsumer.processBatch);
  const release = yield* makeQueue("release", 20, 60, ManagedEndpointReleaseQueue.processBatch);
  const layer = Layer.mergeAll(
    Layer.succeed(ApnsDeliveryQueue.ApnsDeliveryQueueSender, { send: apns.send }),
    Layer.succeed(FcmDeliveryQueueSender.FcmDeliveryQueueSender, { send: fcm.send }),
    Layer.succeed(ManagedEndpointReleaseQueue.ManagedEndpointReleaseQueueSender, {
      sendBatch: Effect.fn("StandaloneQueue.sendBatch")((jobs) =>
        Effect.forEach(jobs, release.send, { discard: true }),
      ),
    }),
  );
  const start = Effect.gen(function* () {
    yield* apns.start;
    yield* fcm.start;
    yield* release.start;
    yield* RelayRuntime.runRelayCronTunnelReaper.pipe(
      Effect.repeat(Schedule.spaced("1 minute")),
      Effect.forkScoped,
    );
    yield* MatterDnsRecords.MatterDnsRecords.use((records) => records.sweep).pipe(
      Effect.tap((freed) =>
        freed.idle + freed.low > 0 ? Effect.logInfo("Freed idle DNS records", freed) : Effect.void,
      ),
      Effect.repeat(Schedule.spaced("1 hour")),
      Effect.forkScoped,
    );
    yield* Effect.all(
      [
        RelayRuntime.runRelayCronPrune,
        RelayRuntime.runRelayCronAccountDeletions,
        RelayRuntime.runRelayCronIdleLiveActivities,
      ],
      { concurrency: 3, discard: true },
    ).pipe(Effect.repeat(Schedule.spaced("5 minutes")), Effect.forkScoped);
  });
  return { layer, start };
});
