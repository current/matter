import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { fetchWithProof } = vi.hoisted(() => ({ fetchWithProof: vi.fn() }));
vi.mock("./matterProofFetch", () => ({ fetchWithProof }));

import { EnvironmentId } from "@t3tools/contracts";
import { matterBotsApi } from "../components/bots/matter/matterBotsApi";
import {
  DEFAULT_MATTER_API_TIMEOUT_MS,
  formatMatterApiError,
  MatterApiError,
  matterApiConfigFor,
  matterApiFetch,
  matterApiRequest,
} from "./matterApi";

const prepared = (
  httpAuthorization: PreparedConnection["httpAuthorization"],
  httpBaseUrl = "https://mac.example.test/",
) => ({ httpBaseUrl, httpAuthorization }) as PreparedConnection;

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  fetchMock.mockReset();
  fetchWithProof.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("Matter API requests", () => {
  it("send a Bearer token as it is", async () => {
    fetchMock.mockResolvedValue(Response.json({ calls: [] }));
    const config = matterApiConfigFor(prepared({ _tag: "Bearer", token: "local-token" }));
    await expect(matterApiRequest(config, "/api/mattr/phone/calls")).resolves.toEqual({
      calls: [],
    });
    expect(fetchWithProof).not.toHaveBeenCalled();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://mac.example.test/api/mattr/phone/calls");
    expect(init).toMatchObject({
      method: "GET",
      headers: { authorization: "Bearer local-token" },
      credentials: "omit",
    });
  });

  it("send a cookie session with credentials", async () => {
    fetchMock.mockResolvedValue(Response.json({ ok: true }));
    const config = matterApiConfigFor(prepared(null, "https://cookie.example.test"));
    await matterApiRequest(config, "/api/mattr/addons");
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ headers: {}, credentials: "include" });
  });

  it("sign a proof-bound token per request instead of sending it as a Bearer", async () => {
    fetchWithProof.mockImplementation(async () => Response.json({ call: { id: "call-1" } }));
    const connection = prepared(
      { _tag: "Dpop", accessToken: "bound-token", expiresAtEpochMs: 0 },
      "https://relay.example.test",
    );
    const config = matterApiConfigFor(connection);
    // Nor does the config carry it for a caller that fetches on its own.
    expect(config.headers).toEqual({});
    await expect(
      matterApiRequest(config, "/api/mattr/phone/calls/call-1/hangup", {
        method: "POST",
        body: {},
      }),
    ).resolves.toEqual({ call: { id: "call-1" } });
    // The server refuses the token as a Bearer: nothing goes out that way.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(fetchWithProof).toHaveBeenCalledWith(
      connection,
      "/api/mattr/phone/calls/call-1/hangup",
      {
        method: "POST",
        answerWithinMs: DEFAULT_MATTER_API_TIMEOUT_MS,
        headers: { "content-type": "application/json" },
        body: "{}",
      },
    );
    // A stream or a file takes the same path, with its own headers.
    fetchWithProof.mockImplementation(async () => new Response("data: {}\n\n"));
    await matterApiFetch(config, "/api/mattr/phone/events", {
      headers: { accept: "text/event-stream" },
    });
    expect(fetchWithProof).toHaveBeenLastCalledWith(connection, "/api/mattr/phone/events", {
      headers: { accept: "text/event-stream" },
    });
  });

  it("forwards Blob and Uint8Array bodies on both plain and proof-bound requests", async () => {
    const wavBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "audio/wav" });
    const pcmBytes = new Uint8Array([5, 6, 7, 8]);

    fetchMock.mockResolvedValue(Response.json({ text: "hello" }));
    const bearerConfig = matterApiConfigFor(prepared({ _tag: "Bearer", token: "local-token" }));
    await matterApiFetch(bearerConfig, "/api/mattr/voice-assistant/transcribe", {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: wavBlob,
    });
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      headers: { authorization: "Bearer local-token", "Content-Type": "audio/wav" },
      credentials: "omit",
      body: wavBlob,
    });

    await matterApiFetch(bearerConfig, "/api/mattr/voice-assistant/transcribe", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: pcmBytes,
    });
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(pcmBytes);

    fetchWithProof.mockResolvedValue(Response.json({ text: "remote" }));
    const dpopConnection = prepared(
      { _tag: "Dpop", accessToken: "bound-token", expiresAtEpochMs: 0 },
      "https://relay.example.test",
    );
    const dpopConfig = matterApiConfigFor(dpopConnection);
    await matterApiFetch(dpopConfig, "/api/mattr/voice-assistant/transcribe", {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body: wavBlob,
    });
    expect(fetchWithProof).toHaveBeenLastCalledWith(
      dpopConnection,
      "/api/mattr/voice-assistant/transcribe",
      {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: wavBlob,
      },
    );
  });

  it("keeps a remote primary bot change on its own connection when an origin is reused", async () => {
    const remote = {
      ...prepared({ _tag: "Dpop", accessToken: "remote", expiresAtEpochMs: 0 }),
      environmentId: EnvironmentId.make("remote"),
    };
    const config = matterApiConfigFor(remote);
    matterApiConfigFor({ ...remote, environmentId: EnvironmentId.make("other") });
    const botId = "80420f26-54b8-48e7-a604-d7f6944033b9";
    for (const primaryBotId of [botId, null]) {
      fetchWithProof.mockResolvedValueOnce(Response.json({ primaryBotId }));
      await expect(matterBotsApi.setPrimary(config, primaryBotId)).resolves.toBe(primaryBotId);
      expect(fetchWithProof).toHaveBeenLastCalledWith(
        remote,
        "/api/mattr/native-bots/host/primary",
        {
          method: "PUT",
          answerWithinMs: DEFAULT_MATTER_API_TIMEOUT_MS,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ botId: primaryBotId }),
        },
      );
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("report a refused request with the server's reason, on either path", async () => {
    fetchWithProof.mockImplementation(async () =>
      Response.json({ error: "not_live", detail: "That call has already ended." }, { status: 409 }),
    );
    const config = matterApiConfigFor(
      prepared(
        { _tag: "Dpop", accessToken: "bound-token", expiresAtEpochMs: 0 },
        "https://relay.example.test",
      ),
    );
    await expect(
      matterApiRequest(config, "/api/mattr/phone/calls/call-1/hangup", { method: "POST" }),
    ).rejects.toMatchObject({ status: 409, code: "not_live" });
  });

  it("give up on a server that doesn't answer in the time allowed, and leave a body alone", async () => {
    vi.useFakeTimers();
    try {
      const config = matterApiConfigFor(prepared({ _tag: "Bearer", token: "local-token" }));
      fetchMock.mockImplementation(
        (_input, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () => reject(new Error("gave up"))),
          ),
      );
      const stalled = matterApiFetch(config, "/api/mattr/phone/events", { answerWithinMs: 20_000 });
      const refused = expect(stalled).rejects.toThrow("gave up");
      await vi.advanceTimersByTimeAsync(20_000);
      await refused;
      // Answered in time: the deadline is over, however long the body is read for.
      let signal: AbortSignal | null | undefined;
      fetchMock.mockImplementation(async (_input, init) => {
        signal = init?.signal;
        return new Response("data: {}\n\n");
      });
      await matterApiFetch(config, "/api/mattr/phone/events", { answerWithinMs: 20_000 });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(signal?.aborted).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("go back to a plain request once the same server is reached with a Bearer token", async () => {
    fetchMock.mockResolvedValue(Response.json({}));
    matterApiConfigFor(
      prepared({ _tag: "Dpop", accessToken: "token", expiresAtEpochMs: 0 }, "https://one.test"),
    );
    const config = matterApiConfigFor(
      prepared({ _tag: "Bearer", token: "token" }, "https://one.test"),
    );
    await matterApiRequest(config, "/api/mattr/addons");
    expect(fetchWithProof).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("times out stalled matterApiRequest calls by default and formats common errors", async () => {
    vi.useFakeTimers();
    try {
      const config = matterApiConfigFor(prepared({ _tag: "Bearer", token: "local-token" }));
      fetchMock.mockImplementation(
        (_input, init) =>
          new Promise((_resolve, reject) =>
            init?.signal?.addEventListener("abort", () =>
              reject(init.signal?.reason ?? new DOMException("Timed out", "TimeoutError")),
            ),
          ),
      );
      const stalled = matterApiRequest(config, "/api/mattr/tasks");
      const caught = stalled.catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(DEFAULT_MATTER_API_TIMEOUT_MS);
      const error = await caught;
      expect(formatMatterApiError(error)).toContain("asleep or offline");
    } finally {
      vi.useRealTimers();
    }

    expect(
      formatMatterApiError(
        new MatterApiError({
          status: 404,
          code: "http_404",
          detail: undefined,
          message: "http_404",
        }),
      ),
    ).toContain("Update Matter");
    expect(
      formatMatterApiError(
        new MatterApiError({
          status: 403,
          code: "forbidden",
          detail: undefined,
          message: "forbidden",
        }),
      ),
    ).toContain("permission");
    expect(formatMatterApiError(new TypeError("Failed to fetch"))).toContain("asleep or offline");
    expect(formatMatterApiError(new Error("ENOSPC: no space left on device"))).toContain(
      "disk space",
    );
  });
});
