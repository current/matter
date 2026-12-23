// oxlint-disable effecttsgo/node-builtin-import -- builds real homes with real databases for a synchronous probe.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";

import { type HomeState, resolveMatterHome } from "./matterHome.ts";

let home: string;
beforeEach(() => {
  home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-home-"));
});
afterEach(() => NodeFS.rmSync(home, { recursive: true, force: true }));

const T3_TABLE = "CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY)";
const MATTER_TABLE = "CREATE TABLE matter_chat_artifacts (id TEXT PRIMARY KEY)";

function openState(dir: string, sql: string, state: HomeState = "userdata") {
  const stateDir = NodePath.join(home, dir, state);
  NodeFS.mkdirSync(stateDir, { recursive: true });
  const database = new NodeSqlite.DatabaseSync(NodePath.join(stateDir, "statev2.sqlite"));
  database.exec("PRAGMA journal_mode = WAL");
  database.exec(sql);
  return database;
}
const writeState = (...args: Parameters<typeof openState>) => openState(...args).close();
/** Every file under the home with its bytes, to prove a probe changed nothing. */
const contents = () =>
  NodeFS.readdirSync(home, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => NodePath.join(entry.parentPath, entry.name))
    .sort()
    .map((file) => [file, NodeFS.readFileSync(file).toString("base64")]);

const resolve = (
  options: Partial<Parameters<typeof resolveMatterHome>[0]> = {},
  platform: NodeJS.Platform = "linux",
) => NodePath.relative(home, resolveMatterHome({ homeDirectory: home, platform, ...options }));

describe("resolveMatterHome", () => {
  it("starts new installs in Matter's own folder", () => {
    expect(resolve()).toBe(".matter");
    expect(resolve({ app: "desktop" })).toBe(".matter");
    expect(resolve({}, "darwin")).toBe(".antimatter");
    expect(resolve({ app: "desktop" }, "darwin")).toBe(".antimatter");
  });

  it("stays out of a T3 Code home and changes nothing in it, even while T3 Code runs", () => {
    // SQLite shares a database's -shm within one process, so the probe reads a copy of the files a
    // running T3 Code holds, as another process would see them.
    const live = openState("running", T3_TABLE);
    NodeFS.cpSync(NodePath.join(home, "running"), NodePath.join(home, ".t3"), { recursive: true });
    live.close();
    const pending = contents();
    expect(pending.filter(([file]) => file!.includes(".t3"))).toHaveLength(3);
    expect(resolve()).toBe(".matter");
    expect(contents()).toEqual(pending);

    NodeFS.rmSync(NodePath.join(home, ".t3"), { recursive: true });
    writeState(".t3", T3_TABLE);
    const before = contents();
    expect(before.filter(([file]) => file!.includes(".t3"))).toHaveLength(1);
    expect(resolve()).toBe(".matter");
    expect(contents()).toEqual(before);
  });

  it("keeps an install that already runs from ~/.t3, by its tables or its files", () => {
    writeState(".t3", MATTER_TABLE);
    expect(resolve()).toBe(".t3");
    expect(resolve({}, "darwin")).toBe(".t3");
    NodeFS.rmSync(NodePath.join(home, ".t3"), { recursive: true });

    writeState(".t3", T3_TABLE);
    NodeFS.writeFileSync(NodePath.join(home, ".t3/userdata/mattr-addons.json"), "{}");
    expect(resolve()).toBe(".t3");
  });

  it("sees Matter tables that only a running server's log holds", () => {
    const live = openState(".t3", `${T3_TABLE}; PRAGMA wal_checkpoint(TRUNCATE); ${MATTER_TABLE}`);
    try {
      expect(resolve()).toBe(".t3");
    } finally {
      live.close();
    }
  });

  it("keeps an install that already runs from ~/.antimatter", () => {
    NodeFS.mkdirSync(NodePath.join(home, ".antimatter"));
    expect(resolve()).toBe(".matter");
    writeState(".antimatter", MATTER_TABLE);
    expect(resolve()).toBe(".antimatter");
    // A server and a desktop app that ran side by side each keep their own.
    writeState(".t3", MATTER_TABLE);
    expect(resolve()).toBe(".t3");
    expect(resolve({ app: "desktop" })).toBe(".antimatter");
  });

  it("judges dev data by itself, so a dev server never lands on T3 Code's live data", () => {
    writeState(".t3", T3_TABLE);
    writeState(".t3", MATTER_TABLE, "dev");
    expect(resolve({ state: "dev" })).toBe(".t3");
    expect(resolve()).toBe(".matter");
  });

  it("refuses to guess about a home it cannot read", () => {
    NodeFS.mkdirSync(NodePath.join(home, ".t3/userdata"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(home, ".t3/userdata/statev2.sqlite"), "x".repeat(4096));
    expect(() => resolve()).toThrow(/--base-dir .*\.t3 .*\.matter/s);
    writeState(".matter", MATTER_TABLE);
    expect(resolve()).toBe(".matter");
  });
});
