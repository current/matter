import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { fetchWithProof } = vi.hoisted(() => ({ fetchWithProof: vi.fn() }));
vi.mock("./matterProofFetch", () => ({ fetchWithProof }));

import { matterApiConfigFor, matterApiFetch, matterApiRequest } from "./matterApi";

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
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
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
});
