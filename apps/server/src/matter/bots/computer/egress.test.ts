// oxlint-disable effecttsgo/node-builtin-import -- Checks raw HTTP and WebSocket authentication boundaries.
import { expect, it } from "@effect/vitest";
import * as NodeEvents from "node:events";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import { WebSocketServer } from "@effect/platform-node/NodeWS";
import { openEgressProxy } from "./egress.ts";

it("isolates browser proxy credentials from the link and the public HTTP destination", async () => {
  const remote = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await NodeEvents.EventEmitter.once(remote, "listening");
  const { port } = remote.address() as NodeNet.AddressInfo;
  const requests: string[] = [];
  const links: Array<{ path: string | undefined; authorization: string | undefined }> = [];
  remote.on("connection", (ws, req) => {
    links.push({ path: req.url, authorization: req.headers.authorization });
    ws.once("message", (data) => {
      requests.push(data.toString());
      ws.send("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
    });
  });
  const proxy = await openEgressProxy({ url: "http://127.0.0.1:" + port, token: "test-peer" });
  const request = (authorize: boolean) =>
    new Promise<number | undefined>((resolve, reject) => {
      const auth = Buffer.from(proxy.options.username + ":" + proxy.options.password).toString(
        "base64",
      );
      NodeHttp.get(
        proxy.options.server,
        {
          path: "http://example.org/feed?a=1",
          headers: authorize ? { "proxy-authorization": "Basic " + auth } : {},
        },
        (response) => {
          response.resume();
          response.once("end", () => resolve(response.statusCode));
        },
      ).on("error", reject);
    });
  try {
    expect(await request(false)).toBe(407);
    expect(links).toHaveLength(0);
    expect(await request(true)).toBe(200);
    expect(links).toEqual([
      {
        path: "/api/mattr/bot-computer-egress?host=example.org&port=80",
        authorization: "Bearer test-peer",
      },
    ]);
    expect(requests[0]).toContain("GET /feed?a=1 HTTP/1.1");
    expect(requests[0]).not.toMatch(/proxy-authorization|test-peer/i);
  } finally {
    proxy.close();
    await new Promise<void>((resolve) => remote.close(() => resolve()));
  }
});
