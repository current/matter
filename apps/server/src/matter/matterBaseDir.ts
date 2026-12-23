// oxlint-disable effecttsgo/node-builtin-import -- synchronous read-only probes for home resolution before server layers start.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

export const MATTER_DEFAULT_HOME_DIR_NAME = ".matter";
export const MATTER_LEGACY_DESKTOP_HOME_DIR_NAME = ".antimatter";
export const UPSTREAM_T3_HOME_DIR_NAME = ".t3";

const MATTER_USERDATA_MARKERS: ReadonlyArray<string> = [
  "mattr-addons.json",
  "mattr-tasks.json",
  "mattr-voice-config.json",
  "mattr-voice-secrets.json",
  "claude-cloud-sessions.json",
  "matter-bots",
  "matter-design",
  "matter-thread-recaps.json",
  "matter-voice-transcripts.json",
  "matter-phone-calls.json",
  "matter-phone-secrets.json",
  "matter-email-secrets.json",
  "matter-slack-secrets.json",
  "matter-discord-secrets.json",
  "matter-telegram-secrets.json",
  "matter-google-oauth.json",
  "matter-bot-card-files",
  "matter-bot-frames",
];

const HAS_MATTER_TABLE_SQL =
  "SELECT 1 FROM sqlite_master WHERE type = 'table' AND (name LIKE 'matter\\_%' ESCAPE '\\' OR name LIKE 'mattr\\_%' ESCAPE '\\') LIMIT 1";

function queryHasMatterTable(location: string, options: NodeSqlite.DatabaseSyncOptions): boolean {
  let db: NodeSqlite.DatabaseSync | undefined;
  try {
    db = new NodeSqlite.DatabaseSync(location, options);
    return db.prepare(HAS_MATTER_TABLE_SQL).get() !== undefined;
  } catch {
    return false;
  } finally {
    try {
      db?.close();
    } catch {
      // Read-only probe has nothing to flush.
    }
  }
}

function sqliteDatabaseHasMatterTables(databasePath: string): boolean {
  if (!NodeFS.existsSync(databasePath)) {
    return false;
  }
  // Open with immutable=1 first so probing a vanilla T3 Code database never creates -wal/-shm files.
  const immutableUri = `${NodeURL.pathToFileURL(NodePath.resolve(databasePath)).href}?mode=ro&immutable=1`;
  if (queryHasMatterTable(immutableUri, { readOnly: true })) {
    return true;
  }
  // Only fall back to WAL reading when -shm already exists (live server), so we never create sidecar files.
  const wal = NodeFS.statSync(`${databasePath}-wal`, { throwIfNoEntry: false });
  if (!wal || wal.size === 0 || !NodeFS.existsSync(`${databasePath}-shm`)) {
    return false;
  }
  return queryHasMatterTable(databasePath, { readOnly: true, timeout: 1000 });
}

/**
 * Returns true when `baseDir` already holds state from a Matter server rather than vanilla T3 Code.
 * Every Matter server boot creates `matter_*` tables in `userdata/statev2.sqlite`, and optional
 * features write `mattr-*` / `matter-*` state entries under `userdata/`.
 */
export function isExistingMatterHome(baseDir: string): boolean {
  const userdataDir = NodePath.join(baseDir, "userdata");
  if (!NodeFS.existsSync(userdataDir)) {
    return false;
  }
  for (const marker of MATTER_USERDATA_MARKERS) {
    if (NodeFS.existsSync(NodePath.join(userdataDir, marker))) {
      return true;
    }
  }
  return sqliteDatabaseHasMatterTables(NodePath.join(userdataDir, "statev2.sqlite"));
}

/**
 * Default Matter home when `--base-dir` and `T3CODE_HOME` are unset:
 * `~/.matter/userdata`, else `~/.antimatter/userdata`, else Matter on `~/.t3`, else `~/.matter`.
 */
export function resolveMatterDefaultBaseDir(
  homeDirectory: string,
  joinPath: (first: string, ...segments: string[]) => string = NodePath.join,
): string {
  const matterHome = joinPath(homeDirectory, MATTER_DEFAULT_HOME_DIR_NAME);
  if (NodeFS.existsSync(joinPath(matterHome, "userdata"))) {
    return matterHome;
  }
  const legacyDesktopHome = joinPath(homeDirectory, MATTER_LEGACY_DESKTOP_HOME_DIR_NAME);
  if (NodeFS.existsSync(joinPath(legacyDesktopHome, "userdata"))) {
    return legacyDesktopHome;
  }
  const upstreamHome = joinPath(homeDirectory, UPSTREAM_T3_HOME_DIR_NAME);
  if (isExistingMatterHome(upstreamHome)) {
    return upstreamHome;
  }
  return matterHome;
}
