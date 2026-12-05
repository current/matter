import { describe, expect, it } from "vite-plus/test";

import { matterRecapErrorProblem, parseMatterRecapResponse } from "./matterRecapResponse";

const ok = { status: 200, ok: true };
const recap = {
  threadId: "thread-1",
  lastItemId: "item-9",
  generatedAt: "2026-12-01T10:00:00.000Z",
  goal: "Ship it.",
  done: ["Built it"],
  state: "In review.",
  next: null,
};

function problemOf(response: { status: number; ok: boolean }, text: string) {
  try {
    parseMatterRecapResponse(response, text);
  } catch (error) {
    return matterRecapErrorProblem(error);
  }
  return null;
}

describe("parseMatterRecapResponse", () => {
  it("decodes the route's answer", () => {
    expect(parseMatterRecapResponse(ok, JSON.stringify({ recap, current: true }))).toEqual({
      recap,
      current: true,
    });
    expect(parseMatterRecapResponse(ok, '{"recap":null,"current":false}')).toEqual({
      recap: null,
      current: false,
    });
  });

  it("keeps the server's reason", () => {
    expect(problemOf({ status: 422, ok: false }, '{"error":"nothing_to_recap"}')).toBe(
      "nothing_to_recap",
    );
    expect(problemOf({ status: 503, ok: false }, '{"error":"no_account"}')).toBe("no_account");
    expect(problemOf({ status: 404, ok: false }, '{"error":"not_found"}')).toBe("not_found");
  });

  it("reads a server without the route as unsupported", () => {
    expect(problemOf({ status: 404, ok: false }, "Not Found")).toBe("unsupported");
    expect(problemOf(ok, "<!doctype html><html></html>")).toBe("unsupported");
  });

  it("calls a malformed answer a failure", () => {
    expect(problemOf(ok, '{"recap":{"goal":1},"current":true}')).toBe("failed");
    expect(problemOf({ status: 500, ok: false }, "oops")).toBe("failed");
  });

  it("reads anything that never reached the route as offline", () => {
    expect(matterRecapErrorProblem(new TypeError("Network request failed"))).toBe("offline");
  });
});
