// oxlint-disable effecttsgo/node-builtin-import -- creates isolated temp SQLite fixtures to verify home resolution.
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { afterEach, describe, expect, it } from "vite-plus/test";

import { isExistingMatterHome, resolveMatterDefaultBaseDir } from "./matterBaseDir.ts";

const tempDirs: Array<string> = [];

async function makeTempHome(): Promise<string> {
  const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "matter-home-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

describe("resolveMatterDefaultBaseDir", () => {
  it("uses ~/.matter for a brand-new install", async () => {
    const home = await makeTempHome();
    expect(resolveMatterDefaultBaseDir(home)).toBe(NodePath.join(home, ".matter"));
  });

  it("uses ~/.matter and leaves a vanilla T3 Code ~/.t3 untouched without creating sidecar files", async () => {
    const home = await makeTempHome();
    const t3Userdata = NodePath.join(home, ".t3", "userdata");
    await NodeFSP.mkdir(t3Userdata, { recursive: true });
    const dbPath = NodePath.join(t3Userdata, "statev2.sqlite");
    const db = new NodeSqlite.DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY, name TEXT);");
    db.close();

    expect(NodeFS.readdirSync(t3Userdata)).toEqual(["statev2.sqlite"]);
    expect(isExistingMatterHome(NodePath.join(home, ".t3"))).toBe(false);
    expect(resolveMatterDefaultBaseDir(home)).toBe(NodePath.join(home, ".matter"));
    expect(NodeFS.readdirSync(t3Userdata)).toEqual(["statev2.sqlite"]);
  });

  it("keeps an existing Linux Matter server on ~/.t3 when statev2.sqlite has Matter tables", async () => {
    const home = await makeTempHome();
    const t3Userdata = NodePath.join(home, ".t3", "userdata");
    await NodeFSP.mkdir(t3Userdata, { recursive: true });
    const dbPath = NodePath.join(t3Userdata, "statev2.sqlite");
    const db = new NodeSqlite.DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("CREATE TABLE matter_chat_artifacts (id TEXT PRIMARY KEY);");
    db.close();

    expect(resolveMatterDefaultBaseDir(home)).toBe(NodePath.join(home, ".t3"));
  });

  it("keeps an existing Linux Matter server on ~/.t3 even with an uncheckpointed live WAL", async () => {
    const home = await makeTempHome();
    const t3Userdata = NodePath.join(home, ".t3", "userdata");
    await NodeFSP.mkdir(t3Userdata, { recursive: true });
    const dbPath = NodePath.join(t3Userdata, "statev2.sqlite");
    const db = new NodeSqlite.DatabaseSync(dbPath);
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("CREATE TABLE effect_sql_migrations (migration_id INTEGER PRIMARY KEY, name TEXT);");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    db.exec("CREATE TABLE matter_orchestrator_threads (thread_id TEXT PRIMARY KEY);");
    try {
      expect(resolveMatterDefaultBaseDir(home)).toBe(NodePath.join(home, ".t3"));
    } finally {
      db.close();
    }
  });

  it("keeps an existing Linux Matter server on ~/.t3 when a Matter marker file exists", async () => {
    const home = await makeTempHome();
    const t3Userdata = NodePath.join(home, ".t3", "userdata");
    await NodeFSP.mkdir(t3Userdata, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(t3Userdata, "mattr-addons.json"), "{}");

    expect(resolveMatterDefaultBaseDir(home)).toBe(NodePath.join(home, ".t3"));
  });

  it("ignores non-server ~/.antimatter files like evals.env so a live ~/.t3 Matter server stays on ~/.t3", async () => {
    const home = await makeTempHome();
    await NodeFSP.mkdir(NodePath.join(home, ".antimatter"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(home, ".antimatter", "evals.env"), "");
    await NodeFSP.writeFile(NodePath.join(home, ".antimatter", "friction-log.jsonl"), "");

    const t3Userdata = NodePath.join(home, ".t3", "userdata");
    await NodeFSP.mkdir(t3Userdata, { recursive: true });
    await NodeFSP.writeFile(NodePath.join(t3Userdata, "mattr-tasks.json"), "[]");

    expect(resolveMatterDefaultBaseDir(home)).toBe(NodePath.join(home, ".t3"));
  });

  it("uses existing ~/.antimatter/userdata on desktop installs", async () => {
    const home = await makeTempHome();
    await NodeFSP.mkdir(NodePath.join(home, ".antimatter", "userdata"), { recursive: true });
    expect(resolveMatterDefaultBaseDir(home)).toBe(NodePath.join(home, ".antimatter"));
  });

  it("prefers existing ~/.matter/userdata over ~/.antimatter and ~/.t3", async () => {
    const home = await makeTempHome();
    await NodeFSP.mkdir(NodePath.join(home, ".matter", "userdata"), { recursive: true });
    await NodeFSP.mkdir(NodePath.join(home, ".antimatter", "userdata"), { recursive: true });
    expect(resolveMatterDefaultBaseDir(home)).toBe(NodePath.join(home, ".matter"));
  });
});
