// oxlint-disable effecttsgo/node-builtin-import -- Drives electron-updater's promise API on real files.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { MacUpdater } from "electron-updater";
import { expect, it, vi } from "vite-plus/test";

// electron-updater requires Electron natively, outside vi.mock's reach.
vi.hoisted(() => {
  const NodeModule = process.getBuiltinModule("node:module");
  const NodeEvents = process.getBuiltinModule("node:events");
  const require = NodeModule.createRequire(import.meta.url);
  const electronPath = NodeModule.createRequire(require.resolve("electron-updater")).resolve(
    "electron",
  );
  const electronModule = new NodeModule.Module(electronPath);
  electronModule.filename = electronPath;
  electronModule.loaded = true;
  electronModule.exports = {
    autoUpdater: Object.assign(new NodeEvents.EventEmitter(), { setFeedURL: () => undefined }),
  };
  require.cache[electronPath] = electronModule;
});

import { keepOneUpdateFile } from "./singleUpdateFile.ts";

type Download = (url: URL, destination: string) => Promise<void>;

it("writes a Mac update once and keeps the last one whole until the next has arrived", async () => {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "single-update-"));
  const cache = NodePath.join(root, "updates");
  const config = NodePath.join(root, "app-update.yml");
  NodeFS.writeFileSync(config, "updaterCacheDirName: updates\n");
  const updater = new MacUpdater(undefined, {
    version: "1.0.0",
    name: "Matter",
    isPackaged: true,
    appUpdateConfigPath: config,
    userDataPath: root,
    baseCachePath: root,
    whenReady: () => Promise.resolve(),
    relaunch: () => undefined,
    quit: () => undefined,
    onQuit: () => undefined,
  });
  updater.logger = null;
  updater.autoInstallOnAppQuit = false;
  const internals = updater as unknown as {
    httpExecutor: { download: Download };
    differentialDownloadInstaller: () => Promise<boolean>;
    doDownloadUpdate: (options: object) => Promise<Array<string>>;
    closeServerIfExists: () => void;
  };
  const comparedWith: Array<string> = [];
  internals.differentialDownloadInstaller = () => {
    comparedWith.push(NodeFS.readFileSync(NodePath.join(cache, "update.zip"), "utf8"));
    return Promise.resolve(true);
  };
  const download = (version: string, write: Download) => {
    internals.httpExecutor = { download: write };
    keepOneUpdateFile(updater);
    const url = new URL(`https://updates.example.test/Matter-${version}.zip`);
    return internals.doDownloadUpdate({
      updateInfoAndProvider: {
        info: { version },
        provider: { resolveFiles: () => [{ url, info: { url: url.pathname, sha512: version } }] },
      },
    });
  };
  const writes =
    (content: string): Download =>
    async (_url, destination) =>
      NodeFS.writeFileSync(destination, content);
  // Different files, so a second copy of the update counts and a second name for it does not.
  const zips = () => {
    const paths = NodeFS.readdirSync(cache, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".zip"))
      .map((name) => NodePath.join(cache, name));
    return new Map(
      paths.map((path) => [NodeFS.statSync(path).ino, NodeFS.readFileSync(path, "utf8")]),
    );
  };
  try {
    await download("1.0.1", writes("first"));
    expect([...zips().values()]).toEqual(["first"]);

    await expect(
      download("1.0.2", async (_url, destination) => {
        NodeFS.writeFileSync(destination, "sec");
        throw new Error("Connection lost");
      }),
    ).rejects.toThrow("Connection lost");
    expect([...zips().values()]).toEqual(["first"]);

    const [file] = await download("1.0.2", writes("second"));
    expect(NodeFS.readFileSync(file!, "utf8")).toBe("second");
    expect([...zips().values()]).toEqual(["second"]);
    expect(comparedWith).toEqual(["first", "first"]);
  } finally {
    internals.closeServerIfExists();
    NodeFS.rmSync(root, { recursive: true, force: true });
  }
});
