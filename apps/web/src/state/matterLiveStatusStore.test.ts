import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_LIVE_STATUS_EVENTS_PATH,
  MATTER_LIVE_STATUS_PATH,
  type MatterLiveStatusEntry,
  type MatterLiveStatusEvent,
} from "@t3tools/contracts/matterLiveStatus";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import * as matterApi from "../addons/matterApi";
import { lookupIslandLiveStatus } from "../island/islandThreadActivity";
import {
  getMatterLiveStatusPendingTouchCount,
  getMatterLiveStatusSnapshot,
  reconcileLiveStatusSnapshot,
  retainMatterLiveStatus,
  type LiveStatusStreamTouch,
} from "./matterLiveStatusStore";

const envId = EnvironmentId.make("env-local");
const t1 = ThreadId.make("thread:1");
const t2 = ThreadId.make("thread:2");
const t3 = ThreadId.make("thread:3");
const t4 = ThreadId.make("thread:4");
const run1 = RunId.make("run:1");
const run2 = RunId.make("run:2");

const makeEntry = (
  threadId: ThreadId,
  runId: RunId,
  phrase: string,
  updatedAt: string,
): MatterLiveStatusEntry => ({
  threadId,
  runId,
  phrase,
  updatedAt,
});

const encodeSse = (event: MatterLiveStatusEvent) =>
  new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);

describe("matterLiveStatusStore", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reconciles delayed snapshots without overwriting newer SSE upserts or resurrecting clears", () => {
    const snapshotEntries: MatterLiveStatusEntry[] = [
      makeEntry(t1, run1, "Older snapshot phrase", "2026-12-18T12:00:01.000Z"),
      makeEntry(t2, run1, "Should stay cleared", "2026-12-18T12:00:02.000Z"),
    ];
    const touched = new Map<ThreadId, LiveStatusStreamTouch>([
      [
        t1,
        {
          kind: "upsert",
          entry: makeEntry(t1, run2, "Newer SSE phrase", "2026-12-18T12:00:05.000Z"),
        },
      ],
      [t2, { kind: "clear" }],
      [
        t3,
        {
          kind: "upsert",
          entry: makeEntry(t3, run1, "Brand new SSE thread", "2026-12-18T12:00:06.000Z"),
        },
      ],
    ]);

    const reconciled = reconcileLiveStatusSnapshot(snapshotEntries, touched);
    expect(reconciled.get(t1)?.phrase).toBe("Newer SSE phrase");
    expect(reconciled.get(t1)?.runId).toBe(run2);
    expect(reconciled.has(t2)).toBe(false);
    expect(reconciled.get(t3)?.phrase).toBe("Brand new SSE thread");
  });

  it("stores entries under canonical scopedThreadKey and survives delayed snapshot vs SSE upsert/clear", async () => {
    const snapshotGate = Promise.withResolvers<Response>();
    const sseRef: { current: ReadableStreamDefaultController<Uint8Array> | null } = {
      current: null,
    };
    const sseReady = Promise.withResolvers<void>();

    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        sseRef.current = controller;
        sseReady.resolve();
      },
    });

    vi.spyOn(matterApi, "matterApiFetch").mockImplementation((_config, path) => {
      if (path === MATTER_LIVE_STATUS_EVENTS_PATH) {
        return Promise.resolve(
          new Response(sseBody, {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          }),
        );
      }
      if (path === MATTER_LIVE_STATUS_PATH) {
        return snapshotGate.promise;
      }
      throw new Error(`unexpected path: ${path}`);
    });

    const config: matterApi.MatterApiConfig = { baseUrl: "http://localhost:3773", headers: {} };
    const release = retainMatterLiveStatus(envId, config);
    try {
      await sseReady.promise;
      // Deliver SSE upsert for t1, SSE clear for t2, and SSE upsert for t3 BEFORE initial snapshot resolves.
      sseRef.current!.enqueue(
        encodeSse({
          type: "upsert",
          entry: makeEntry(t1, run2, "Checking live contract", "2026-12-18T12:00:05.000Z"),
        }),
      );
      sseRef.current!.enqueue(encodeSse({ type: "clear", threadId: t2 }));
      sseRef.current!.enqueue(
        encodeSse({
          type: "upsert",
          entry: makeEntry(t3, run1, "Tracing island SSE", "2026-12-18T12:00:06.000Z"),
        }),
      );

      await vi.waitFor(() => {
        expect(
          getMatterLiveStatusSnapshot().get(scopedThreadKey({ environmentId: envId, threadId: t3 }))
            ?.phrase,
        ).toBe("Tracing island SSE");
      });
      // While the initial snapshot is still in flight, SSE touches are recorded for reconciliation.
      expect(getMatterLiveStatusPendingTouchCount(envId)).toBe(3);

      // Now resolve the delayed initial snapshot containing stale t1, already-cleared t2,
      // an existing untouched t4, and missing t3.
      snapshotGate.resolve(
        new Response(
          JSON.stringify({
            entries: [
              makeEntry(t1, run1, "Stale snapshot phrase", "2026-12-18T12:00:01.000Z"),
              makeEntry(t2, run1, "Stale cleared thread", "2026-12-18T12:00:02.000Z"),
              makeEntry(t4, run1, "Hydrated from snapshot", "2026-12-18T12:00:03.000Z"),
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      await vi.waitFor(() => {
        expect(
          lookupIslandLiveStatus(getMatterLiveStatusSnapshot(), {
            environmentId: envId,
            threadId: t4,
          })?.phrase,
        ).toBe("Hydrated from snapshot");
      });
      // Once reconciled, pending touches are cleared and do not grow on subsequent SSE events.
      expect(getMatterLiveStatusPendingTouchCount(envId)).toBe(0);

      const snap = getMatterLiveStatusSnapshot();
      expect(lookupIslandLiveStatus(snap, { environmentId: envId, threadId: t1 })?.phrase).toBe(
        "Checking live contract",
      );
      expect(lookupIslandLiveStatus(snap, { environmentId: envId, threadId: t2 })).toBeNull();
      expect(lookupIslandLiveStatus(snap, { environmentId: envId, threadId: t3 })?.phrase).toBe(
        "Tracing island SSE",
      );

      const t5 = ThreadId.make("thread:5");
      sseRef.current!.enqueue(
        encodeSse({
          type: "upsert",
          entry: makeEntry(t5, run1, "Post-reconciliation update", "2026-12-18T12:00:10.000Z"),
        }),
      );
      sseRef.current!.enqueue(encodeSse({ type: "clear", threadId: t1 }));
      await vi.waitFor(() => {
        expect(
          lookupIslandLiveStatus(getMatterLiveStatusSnapshot(), {
            environmentId: envId,
            threadId: t5,
          })?.phrase,
        ).toBe("Post-reconciliation update");
      });
      expect(
        lookupIslandLiveStatus(getMatterLiveStatusSnapshot(), {
          environmentId: envId,
          threadId: t1,
        }),
      ).toBeNull();
      expect(getMatterLiveStatusPendingTouchCount(envId)).toBe(0);
    } finally {
      sseRef.current?.close();
      release();
    }
    expect(getMatterLiveStatusSnapshot().size).toBe(0);
  });
});
