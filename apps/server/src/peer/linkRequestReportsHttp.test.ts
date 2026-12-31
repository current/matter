import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2DomainEvent } from "@t3tools/contracts/orchestrationV2";
import type { PeerLinkRequestReport } from "@t3tools/contracts/orchestratorMcp";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import type { PendingRequest } from "../matter/requestWaiting.ts";
import * as OrchestrationEventStore from "../persistence/OrchestrationEventStore.ts";
import * as LinkRequestReportsHttp from "./linkRequestReportsHttp.ts";
import * as PeerLinks from "./PeerLinks.ts";
import { descriptorOf, layerLinkingEnvironment, linkTo, servePeer } from "./PeerLinks.testkit.ts";
import * as PeerThreadRelay from "./PeerThreadRelay.ts";
import { type LinkedRequests, RemoteDelegation } from "./RemoteDelegation.ts";

const laptop = descriptorOf("environment-laptop", "Laptop");
const taskThread = ThreadId.make("thread:task");
const plainThread = ThreadId.make("thread:plain");
const third = EnvironmentId.make("environment:third");

const taskShell = {
  ...liveThreadShell(taskThread),
  delegatedFrom: {
    environmentId: laptop.environmentId,
    threadId: ThreadId.make("thread:parent"),
    title: "Parent",
  },
};
const plainShell = liveThreadShell(plainThread);
const clear: LinkedRequests = {
  clearedTaskIds: [],
  waiting: null,
  verified: true,
  unreachable: null,
};

/** The box: one task thread delegated to it, whose requests and further tasks the test sets. */
const box = EnvironmentId.make("environment-box");
const oldBox = EnvironmentId.make("environment-old-box");

const serveBox = (environmentId: EnvironmentId, reports: boolean) =>
  Effect.gen(function* () {
    const pending = yield* Ref.make<ReadonlyArray<PendingRequest>>([]);
    const beyond = yield* Ref.make(clear);
    const domain = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const beyondChanged = yield* Queue.unbounded<void>();
    const threads = Layer.mock(ThreadManagement.ThreadManagementService)({
      getThreadShell: (threadId) =>
        Effect.succeed(
          threadId === taskThread ? taskShell : threadId === plainThread ? plainShell : null,
        ),
      readShellSnapshot: () => Effect.succeed(Effect.succeed({ threads: [taskShell] } as never)),
      readPendingRequests: () => Ref.get(pending),
    });
    const remote = Layer.mock(RemoteDelegation)({
      requestsWaiting: () => Ref.get(beyond),
      reportChanges: Effect.succeed(Stream.fromQueue(beyondChanged)),
    });
    const peer = yield* servePeer(
      descriptorOf(environmentId, reports ? "Box" : "Old box", {
        linkThreadStream: true,
        ...(reports ? { linkRequestReports: true } : {}),
      }),
      Layer.empty,
      LinkRequestReportsHttp.layer,
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          threads,
          remote,
          Layer.mock(OrchestrationEventStore.OrchestrationEventStore)({
            eventLogId: "event-log",
            holdsCursor: () => true,
          }),
          Layer.mock(EventSink.EventSinkV2)({
            latestSequence: () => Effect.succeed(0),
            stream: () =>
              Stream.fromQueue(domain).pipe(Stream.map((event) => ({ event }) as never)),
          }),
        ),
      ),
    );
    return { ...peer, pending, beyond, domain, beyondChanged };
  });

const makeLaptop = Effect.gen(function* () {
  const linking = yield* layerLinkingEnvironment(laptop).pipe(Layer.build);
  const relay = yield* PeerThreadRelay.layer.pipe(
    Layer.provide(Layer.succeedContext(linking)),
    Layer.provide(FetchHttpClient.layer),
    Layer.build,
  );
  return {
    links: Context.get(linking, PeerLinks.PeerLinks),
    relay: Context.get(relay, PeerThreadRelay.PeerThreadRelay),
  };
});

it.live("reports what a delegated task waits on as it changes, here or a machine further", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox(box, true);
      const a = yield* makeLaptop;
      yield* linkTo(a.links, b);
      const heard = yield* Queue.unbounded<PeerLinkRequestReport>();
      yield* a.relay.subscribeRequests({ environmentId: box, threadId: taskThread }).pipe(
        Stream.runForEach((report) => Queue.offer(heard, report)),
        Effect.forkScoped,
      );
      // Once on connect.
      expect(yield* Queue.take(heard)).toEqual({ requestWaiting: null });

      // A request raised in the task's chat is reported as it is raised, not at the next tick.
      yield* Ref.set(b.pending, [
        { id: "request:here", kind: "command_approval", threadId: taskThread, runLive: true },
      ] as never);
      yield* Queue.offer(b.domain, {
        type: "runtime-request.updated",
        threadId: taskThread,
      } as never);
      expect(yield* Queue.take(heard).pipe(Effect.timeout("2 seconds"))).toEqual({
        requestWaiting: {
          kind: "approval",
          requestId: RuntimeRequestId.make("request:here"),
          threadId: taskThread,
        },
      });

      // Answered here; a task of its own asks on a third machine, as that machine reports.
      yield* Ref.set(b.pending, []);
      yield* Ref.set(b.beyond, {
        ...clear,
        waiting: {
          environmentId: third,
          threadId: ThreadId.make("thread:third"),
          label: "Third",
          kind: "question",
          requestId: "request:third",
          askingThreadId: ThreadId.make("thread:third-sub"),
        },
      });
      yield* Queue.offer(b.beyondChanged, undefined);
      expect(yield* Queue.take(heard).pipe(Effect.timeout("2 seconds"))).toEqual({
        requestWaiting: {
          kind: "question",
          requestId: RuntimeRequestId.make("request:third"),
          threadId: ThreadId.make("thread:third-sub"),
          environmentId: third,
          label: "Third",
        },
      });

      // A further machine that cannot be read is not taken for clear.
      yield* Ref.set(b.beyond, { ...clear, verified: false });
      yield* Queue.offer(b.beyondChanged, undefined);
      expect(yield* Queue.take(heard).pipe(Effect.timeout("2 seconds"))).toEqual({
        requestWaiting: { kind: "unknown", requestId: null, threadId: taskThread },
      });
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live("serves only a delegated task's thread", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const b = yield* serveBox(box, true);
      const a = yield* makeLaptop;
      yield* linkTo(a.links, b);
      const plain = yield* a.relay
        .subscribeRequests({ environmentId: box, threadId: plainThread })
        .pipe(Stream.runDrain, Effect.flip);
      expect(plain).toMatchObject({ reason: "thread_not_found" });
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.live("a box too old to report reports nothing, so its tasks are read as before", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const old = yield* serveBox(oldBox, false);
      const a = yield* makeLaptop;
      yield* linkTo(a.links, old);
      const nothing = yield* a.relay
        .subscribeRequests({ environmentId: oldBox, threadId: taskThread })
        .pipe(Stream.runCollect, Effect.forkScoped);
      expect(yield* Fiber.join(nothing)).toEqual([]);
    }),
  ).pipe(Effect.provide(NodeHttpServer.layerTest)),
);
