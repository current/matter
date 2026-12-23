// oxlint-disable effecttsgo/node-builtin-import -- Tests of plain Node Live UI helper, outside Effect.
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  configureMatterLiveUi,
  getMatterLiveUiState,
  isMatterLiveUiSupported,
  parseMatterLiveUiOrigin,
  resetMatterLiveUiState,
  resolveMatterLiveUiOrigin,
  setMatterLiveUiEnabled,
} from "./liveUi.ts";

async function startServer(
  handler: NodeHttp.RequestListener,
): Promise<{ readonly url: string; readonly close: () => Promise<void> }> {
  const server = NodeHttp.createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Expected TCP server address");
  }
  return {
    url: `http://127.0.0.1:${address.port}/`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}

function makeTempDir(): string {
  return NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-live-ui-test-"));
}

describe("matter/liveUi", () => {
  afterEach(() => {
    resetMatterLiveUiState();
  });

  it("supports nightly and dev builds, and disables stable builds completely", async () => {
    expect(isMatterLiveUiSupported({ isDevelopment: false, updateChannel: "latest" })).toBe(false);
    expect(isMatterLiveUiSupported({ isDevelopment: false, updateChannel: "nightly" })).toBe(true);
    expect(isMatterLiveUiSupported({ isDevelopment: true, updateChannel: "latest" })).toBe(true);

    let probed = false;
    const server = await startServer((_req, res) => {
      probed = true;
      res.writeHead(200).end();
    });
    const tmp = makeTempDir();
    try {
      const filePath = NodePath.join(tmp, "live-ui.json");
      const stateDir = NodePath.join(tmp, "state");
      NodeFS.writeFileSync(filePath, JSON.stringify({ url: server.url }));

      expect(
        configureMatterLiveUi({
          isDevelopment: false,
          updateChannel: "latest",
          stateDir,
          filePath,
        }),
      ).toEqual({ supported: false, enabled: false, active: false });

      expect(setMatterLiveUiEnabled(true)).toEqual({
        supported: false,
        enabled: false,
        active: false,
      });

      const origin = await resolveMatterLiveUiOrigin(
        new Request("t3code://app/", { headers: { accept: "text/html" } }),
      );
      expect(origin).toBeUndefined();
      expect(probed).toBe(false);
      expect(NodeFS.existsSync(NodePath.join(stateDir, "matter-live-ui.json"))).toBe(false);
    } finally {
      await server.close();
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("defaults off on a fresh nightly install and respects the switch", async () => {
    let probed = false;
    const server = await startServer((req, res) => {
      probed = true;
      res.writeHead(req.url === "/@vite/client" ? 200 : 404).end();
    });
    const tmp = makeTempDir();
    try {
      const filePath = NodePath.join(tmp, "live-ui.json");
      const stateDir = NodePath.join(tmp, "state");

      expect(
        configureMatterLiveUi({
          isDevelopment: false,
          updateChannel: "nightly",
          stateDir,
          filePath,
        }),
      ).toEqual({ supported: true, enabled: false, active: false });

      // Creating live-ui.json later must not turn Live UI on until the user flips the switch.
      NodeFS.writeFileSync(filePath, JSON.stringify({ url: server.url }));
      expect(
        configureMatterLiveUi({
          isDevelopment: false,
          updateChannel: "nightly",
          stateDir,
          filePath,
        }),
      ).toEqual({ supported: true, enabled: false, active: false });

      const doc = new Request("t3code://app/", { headers: { accept: "text/html" } });
      const asset = new Request("t3code://app/assets/index.js");
      expect(await resolveMatterLiveUiOrigin(doc)).toBeUndefined();
      expect(probed).toBe(false);

      expect(setMatterLiveUiEnabled(true)).toEqual({
        supported: true,
        enabled: true,
        active: false,
      });

      const activeOrigin = await resolveMatterLiveUiOrigin(doc);
      expect(activeOrigin?.origin).toBe(new URL(server.url).origin);
      expect(getMatterLiveUiState()).toEqual({ supported: true, enabled: true, active: true });
      expect((await resolveMatterLiveUiOrigin(asset))?.origin).toBe(new URL(server.url).origin);

      expect(setMatterLiveUiEnabled(false)).toEqual({
        supported: true,
        enabled: false,
        active: true,
      });
      // The page on screen keeps loading its own files until it reloads.
      expect((await resolveMatterLiveUiOrigin(asset))?.origin).toBe(new URL(server.url).origin);
      expect(await resolveMatterLiveUiOrigin(doc)).toBeUndefined();
      expect(await resolveMatterLiveUiOrigin(asset)).toBeUndefined();
      expect(getMatterLiveUiState()).toEqual({ supported: true, enabled: false, active: false });
    } finally {
      await server.close();
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("starts enabled when live-ui.json already exists on first run and persists across restarts", async () => {
    const server = await startServer((req, res) => {
      res.writeHead(req.url === "/@vite/client" ? 200 : 404).end();
    });
    const tmp = makeTempDir();
    try {
      const filePath = NodePath.join(tmp, "live-ui.json");
      const stateDir = NodePath.join(tmp, "state");
      NodeFS.writeFileSync(filePath, JSON.stringify({ url: server.url }));

      expect(
        configureMatterLiveUi({
          isDevelopment: false,
          updateChannel: "nightly",
          stateDir,
          filePath,
        }),
      ).toEqual({ supported: true, enabled: true, active: false });

      const origin = await resolveMatterLiveUiOrigin(
        new Request("t3code://app/", { headers: { accept: "text/html" } }),
      );
      expect(origin?.origin).toBe(new URL(server.url).origin);
      expect(getMatterLiveUiState()).toEqual({ supported: true, enabled: true, active: true });

      setMatterLiveUiEnabled(false);
      expect(
        configureMatterLiveUi({
          isDevelopment: false,
          updateChannel: "nightly",
          stateDir,
          filePath,
        }),
      ).toEqual({ supported: true, enabled: false, active: false });
    } finally {
      await server.close();
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("starts enabled where live-main runs, even while it has taken live-ui.json away", () => {
    const tmp = makeTempDir();
    try {
      NodeFS.mkdirSync(NodePath.join(tmp, "live-main"));
      NodeFS.writeFileSync(NodePath.join(tmp, "live-main", "state.json"), "{}");
      expect(
        configureMatterLiveUi({
          isDevelopment: false,
          updateChannel: "nightly",
          stateDir: NodePath.join(tmp, "state"),
          filePath: NodePath.join(tmp, "live-ui.json"),
        }).enabled,
      ).toBe(true);
    } finally {
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("accepts only plain http on 127.0.0.1 or localhost and rejects probe redirects", async () => {
    expect(parseMatterLiveUiOrigin("http://127.0.0.1:5799/")?.origin).toBe("http://127.0.0.1:5799");
    expect(parseMatterLiveUiOrigin("http://localhost:5798/ignored?x=1")?.href).toBe(
      "http://localhost:5798/",
    );
    for (const bad of [
      "https://127.0.0.1:5799/",
      "https://localhost:5799/",
      "file://localhost/etc/passwd",
      "ftp://127.0.0.1:5799/",
      "http://user:pass@127.0.0.1:5799/",
      "http://127.0.0.1:0/",
      "http://127.0.0.2:5799/",
      "http://[::1]:5799/",
      "http://0.0.0.0:5799/",
      "http://192.168.1.2:5799/",
      "http://example.com:5799/",
      "https://example.com/",
    ]) {
      expect(parseMatterLiveUiOrigin(bad), bad).toBeUndefined();
    }

    const server = await startServer((_req, res) => {
      res.writeHead(302, { Location: "/elsewhere" }).end();
    });
    const tmp = makeTempDir();
    try {
      const filePath = NodePath.join(tmp, "live-ui.json");
      NodeFS.writeFileSync(filePath, JSON.stringify({ url: server.url }));

      expect(
        configureMatterLiveUi({
          isDevelopment: false,
          updateChannel: "nightly",
          stateDir: NodePath.join(tmp, "state"),
          filePath,
        }).enabled,
      ).toBe(true);
      const origin = await resolveMatterLiveUiOrigin(
        new Request("t3code://app/", { headers: { accept: "text/html" } }),
      );
      expect(origin).toBeUndefined();
    } finally {
      await server.close();
      NodeFS.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
