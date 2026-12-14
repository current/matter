// oxlint-disable effecttsgo/node-builtin-import -- Chromium authenticates to a per-profile HTTP proxy on loopback.
import { createWebSocketStream, WebSocket } from "@effect/platform-node/NodeWS";
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import * as NodeEvents from "node:events";
import type * as NodeNet from "node:net";

export const BOT_EGRESS_PATH = "/api/mattr/bot-computer-egress";

export async function openEgressProxy(peer: { url: string; token: string }) {
  const password = NodeCrypto.randomBytes(32).toString("hex");
  const credential = "Basic " + Buffer.from("matter:" + password).toString("base64");
  const sockets = new Set<NodeNet.Socket>();
  const tunnels = new Set<WebSocket>();
  const connect = async (host: string, port: number) => {
    const url = new URL(BOT_EGRESS_PATH, peer.url);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("host", host);
    url.searchParams.set("port", String(port));
    const ws = new WebSocket(url, {
      headers: { authorization: "Bearer " + peer.token },
      followRedirects: false,
      handshakeTimeout: 8000,
      perMessageDeflate: false,
    });
    tunnels.add(ws);
    ws.once("close", () => tunnels.delete(ws));
    ws.on("error", () => ws.terminate());
    await NodeEvents.EventEmitter.once(ws, "open");
    const stream = createWebSocketStream(ws);
    stream.on("error", () => stream.destroy());
    return stream;
  };
  const server = NodeHttp.createServer(async (req, res) => {
    if (req.headers["proxy-authorization"] !== credential) {
      res.writeHead(407, { "proxy-authenticate": 'Basic realm="Matter computer"' }).end();
      return;
    }
    const url = URL.parse(req.url ?? "");
    if (
      !url ||
      url.protocol !== "http:" ||
      (url.port && url.port !== "80") ||
      url.username ||
      url.password
    ) {
      res.writeHead(403).end();
      return;
    }
    try {
      const tunnel = await connect(url.hostname, 80);
      const headers: NodeHttp.OutgoingHttpHeaders = {
        ...req.headers,
        host: url.host,
        connection: "close",
      };
      delete headers["proxy-authorization"];
      delete headers["proxy-connection"];
      const target = NodeHttp.request(
        {
          method: req.method,
          host: url.hostname,
          path: url.pathname + url.search,
          headers,
          createConnection: () => tunnel,
        },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.pipe(res);
        },
      );
      target.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      res.on("close", () => {
        target.destroy();
        tunnel.destroy();
      });
      req.pipe(target);
    } catch {
      res.writeHead(502).end();
    }
  });
  server.on("connect", async (req, client, head) => {
    if (req.headers["proxy-authorization"] !== credential) {
      client.end(
        'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="Matter computer"\r\nContent-Length: 0\r\n\r\n',
      );
      return;
    }
    const target = URL.parse("https://" + (req.url ?? ""));
    if (
      !target ||
      target.port ||
      target.username ||
      target.password ||
      target.pathname !== "/" ||
      target.search ||
      target.hash
    ) {
      client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    try {
      const stream = await connect(target.hostname, 443);
      if (client.destroyed) {
        stream.destroy();
        return;
      }
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) stream.write(head);
      stream.pipe(client);
      client.pipe(stream);
      client.on("close", () => stream.destroy());
      stream.on("close", () => client.destroy());
    } catch {
      client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n");
    }
  });
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("error", () => s.destroy());
    s.once("close", () => sockets.delete(s));
  });
  server.listen(0, "127.0.0.1");
  await NodeEvents.EventEmitter.once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("The browser proxy did not bind.");
  return {
    options: {
      server: "http://127.0.0.1:" + address.port,
      username: "matter",
      password,
      bypass: "<-loopback>",
    },
    close: () => {
      for (const ws of tunnels) ws.terminate();
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
