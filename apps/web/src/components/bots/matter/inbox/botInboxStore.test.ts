import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { getBotInboxHosts, retainBotInbox, retryBotInbox } from "./botInboxStore";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([
  [404, '{"error":"disabled"}', "disabled", "focus"],
  [404, "<html>missing</html>", "outdated", "online"],
  [404, "", "outdated", "retry"],
  [500, '{"error":"storage"}', "unreachable", "retry"],
])(
  "recovers from %i %s on retry without waiting for backoff",
  async (status, body, failure, trigger) => {
    vi.useFakeTimers();
    vi.stubGlobal("window", new EventTarget());
    const id = EnvironmentId.make("office");
    let streams = 0;
    let recovered = false;
    vi.stubGlobal("fetch", async (path: string) => {
      if (path.endsWith("/events")) {
        streams++;
        return new Response(null, { status: 503 });
      }
      return recovered
        ? Response.json({ cards: [], snoozes: [], notifications: {}, replies: [] })
        : new Response(body, { status });
    });
    const release = retainBotInbox(id, { baseUrl: "", headers: {} });
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(getBotInboxHosts().get(id)?.failure).toBe(failure);
      recovered = true;
      if (trigger === "retry") retryBotInbox();
      else window.dispatchEvent(new Event(trigger));
      await vi.advanceTimersByTimeAsync(0);
      expect(getBotInboxHosts().get(id)).toMatchObject({ status: "ready", failure: null });
      expect(streams).toBe(2);
    } finally {
      release();
    }
    expect(vi.getTimerCount()).toBe(0);
  },
);
