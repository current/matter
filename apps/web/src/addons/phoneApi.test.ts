import type { PhoneCall, ThreadId } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { getPhoneCallsState, resetPhoneCallsForTests, syncPhoneCalls } from "./phoneApi";

const config = { baseUrl: "http://server.test", headers: {} };

const call = (patch: Partial<PhoneCall> = {}): PhoneCall => ({
  id: "call-1",
  threadId: "thread-1" as ThreadId,
  botId: null,
  to: "+16085550142",
  recipientName: "Lakeside Dental",
  objective: "Move the cleaning to next week",
  callerId: "+16085550100",
  engine: "gemini",
  status: "completed",
  createdAt: "2026-12-06T15:00:00.000Z",
  answeredAt: "2026-12-06T15:00:10.000Z",
  endedAt: "2026-12-06T15:02:00.000Z",
  transcript: [],
  pendingQuestion: null,
  summary: "Moved to Tuesday.",
  outcome: "success",
  hasRecording: false,
  error: null,
  updatedAt: "2026-12-06T15:02:01.000Z",
  ...patch,
});

/** A server whose `/events` and `/calls` answer as the test says; counts what was asked. */
function server(routes: { events: () => Response; calls: () => Response }) {
  const asked = { events: 0, calls: 0 };
  vi.stubGlobal("fetch", async (input: string) => {
    if (input.endsWith("/events")) {
      asked.events += 1;
      return routes.events();
    }
    asked.calls += 1;
    return routes.calls();
  });
  return asked;
}

let controller: AbortController;
beforeEach(() => {
  vi.useFakeTimers();
  resetPhoneCallsForTests();
  controller = new AbortController();
});
afterEach(() => {
  controller.abort();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("phone call sync", () => {
  it("reads call history without the event stream, and keeps trying the stream", async () => {
    const asked = server({
      // A proxy that won't hold the stream open.
      events: () => new Response(null, { status: 502 }),
      calls: () => Response.json({ calls: [call()] }),
    });
    void syncPhoneCalls(config, controller.signal);
    await vi.waitFor(() => expect(getPhoneCallsState().load).toBe("ready"));
    expect(getPhoneCallsState().calls.get("call-1")?.outcome).toBe("success");
    expect(asked).toEqual({ events: 1, calls: 1 });
    // The stream is tried again, and the list read again when it still can't open.
    await vi.advanceTimersByTimeAsync(2_000);
    expect(asked).toEqual({ events: 2, calls: 2 });
  });

  it("follows a call on the line by asking again every couple of seconds", async () => {
    let status: PhoneCall["status"] = "in-progress";
    server({
      events: () => new Response(null, { status: 502 }),
      calls: () =>
        Response.json({
          calls: [
            status === "in-progress"
              ? call({ status, endedAt: null, outcome: null, summary: null })
              : call({ updatedAt: "2026-12-06T15:02:05.000Z" }),
          ],
        }),
    });
    void syncPhoneCalls(config, controller.signal);
    await vi.waitFor(() => expect(getPhoneCallsState().calls.get("call-1")?.status).toBe(status));
    status = "completed";
    await vi.advanceTimersByTimeAsync(2_000);
    expect(getPhoneCallsState().calls.get("call-1")).toMatchObject({
      status: "completed",
      outcome: "success",
    });
  });

  it("says the server can't be reached only when the list can't be read either", async () => {
    server({
      events: () => new Response(null, { status: 502 }),
      calls: () => Response.json({ error: "unavailable" }, { status: 503 }),
    });
    void syncPhoneCalls(config, controller.signal);
    await vi.waitFor(() => expect(getPhoneCallsState().load).toBe("error"));
  });

  it("opens the stream before the list and applies its updates", async () => {
    const asked = server({
      events: () =>
        new Response(
          `data: ${JSON.stringify({
            type: "call",
            call: call({
              summary: "Moved to Tuesday at 3.",
              updatedAt: "2026-12-06T15:02:09.000Z",
            }),
          })}\n\n`,
        ),
      calls: () => Response.json({ calls: [call()] }),
    });
    void syncPhoneCalls(config, controller.signal);
    await vi.waitFor(() =>
      expect(getPhoneCallsState().calls.get("call-1")?.summary).toBe("Moved to Tuesday at 3."),
    );
    expect(asked.events).toBe(1);
    expect(getPhoneCallsState().load).toBe("ready");
  });
});
