import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { PeerLinkRequestReport } from "@t3tools/contracts/orchestratorMcp";
import { PEER_LINK_REQUESTS_STREAM_ROUTE } from "@t3tools/contracts/peerLink";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { eventStreamResponse } from "../eventStreamResponse.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import { admitLink, refusal, withLinkExpiry } from "./linkThreadHttp.ts";
import { RemoteDelegation } from "./RemoteDelegation.ts";
import { requestNudges } from "./requestNudges.ts";
import { taskRequestWaiting } from "./taskRequestWaiting.ts";

/**
 * The report goes out again this often, changed or not: the linking environment trusts a report
 * only while they keep coming, and this bounds how stale a missed change (or a further machine
 * read rather than reported) can be.
 */
const REPORT_INTERVAL = Duration.seconds(5);
/** Changes that land together are reported once. */
const REPORT_SETTLE = Duration.millis(50);

const encodeReport = Schema.encodeEffect(
  Schema.fromJsonString(Schema.toCodecJson(PeerLinkRequestReport)),
);

/**
 * What an environment reports of the tasks delegated to it, to the environments that sent them.
 * What a task delegated here waits on the user for, pushed to the environment that delegated it:
 * once on connect, again as requests here (or on a further machine) are raised or answered, and
 * every few seconds besides. Only a task's thread is served, as `t3_thread_read` names its wait.
 */
export const layer = Layer.unwrap(
  Effect.gen(function* () {
    // Taken as the routes are built: RemoteDelegation is no service of the HTTP server itself.
    const remoteDelegation = yield* RemoteDelegation;
    const events = yield* EventSink.EventSinkV2;
    return HttpRouter.add(
      "GET",
      PEER_LINK_REQUESTS_STREAM_ROUTE,
      Effect.gen(function* () {
        const admitted = yield* admitLink;
        if (HttpServerResponse.isHttpServerResponse(admitted)) return admitted;
        const threads = yield* ThreadManagement.ThreadManagementService;
        const shell = yield* threads.getThreadShell(admitted.threadId).pipe(Effect.option);
        if (shell._tag === "None") return refusal(500, "thread_read_failed");
        if (shell.value?.delegatedFrom == null) return refusal(404, "thread_not_found");
        const taskThreadId = admitted.threadId;
        let owned: ReadonlySet<ThreadId> = new Set([taskThreadId]);
        const report = taskRequestWaiting(threads, remoteDelegation, taskThreadId).pipe(
          Effect.map((read) => {
            owned = read.owned;
            return { requestWaiting: read.requestWaiting } satisfies PeerLinkRequestReport;
          }),
          // A read that fails says nothing is known to be clear.
          Effect.orElseSucceed((): PeerLinkRequestReport => ({
            requestWaiting: { kind: "unknown", requestId: null, threadId: taskThreadId },
          })),
        );
        // Subscribed before the first report, so no change after it is missed.
        const nudges = Stream.unwrap(
          requestNudges({
            events,
            reportChanges: remoteDelegation.reportChanges,
            affects: ({ type, threadId }) =>
              type === "runtime-request.updated" ||
              ((type === "run.updated" || type === "subagent.updated") && owned.has(threadId)),
            recheck: REPORT_INTERVAL,
          }).pipe(
            Effect.map((nudged) =>
              Stream.concat(Stream.make(undefined), Stream.fromQueue(nudged)).pipe(
                Stream.mapEffect((_, index) =>
                  index === 0 ? report : Effect.sleep(REPORT_SETTLE).pipe(Effect.andThen(report)),
                ),
              ),
            ),
          ),
        );
        return withLinkExpiry(
          eventStreamResponse(nudges.pipe(Stream.interruptWhen(admitted.revoked)), encodeReport),
          admitted.linkExpiresAt,
        );
      }),
    );
  }),
);
