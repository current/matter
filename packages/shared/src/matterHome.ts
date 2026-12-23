// oxlint-disable effecttsgo/node-builtin-import -- the desktop app resolves its home synchronously, before Effect starts.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import * as NodeURL from "node:url";

import * as Schema from "effect/Schema";

/** Every folder a live Matter or T3 Code install may keep its data in, under the user's home. */
export const LIVE_HOME_DIR_NAMES = [".matter", ".antimatter", ".t3"] as const;

export type HomeState = "userdata" | "dev";

const MATTER_STATE_ENTRY = /^(?:mattr|matter)-|^claude-cloud-sessions\.json$/;
const MATTER_TABLE_SQL =
  "SELECT 1 FROM sqlite_master WHERE type = 'table' AND (name GLOB 'matter_*' OR name GLOB 'mattr_*') LIMIT 1";

export class MatterHomeUnreadableError extends Schema.TaggedError<MatterHomeUnreadableError>()(
  "MatterHomeUnreadableError",
  { home: Schema.String, newHome: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not tell whether ${this.home} belongs to Matter or to T3 Code, so nothing was started. To keep using it, pass --base-dir ${this.home} or set T3CODE_HOME=${this.home}. To start fresh, use ${this.newHome} instead.`;
  }
}

function hasMatterTable(databasePath: string): boolean {
  if (!NodeFS.existsSync(databasePath)) return false;
  const probe = (query: string) => {
    const database = new NodeSqlite.DatabaseSync(
      `${NodeURL.pathToFileURL(databasePath).href}?mode=ro&${query}`,
      { readOnly: true, timeout: 1_000 },
    );
    try {
      return database.prepare(MATTER_TABLE_SQL).get() !== undefined;
    } finally {
      database.close();
    }
  };
  // The folder may be T3 Code's, so nothing in it is ever created or changed: `immutable` never
  // makes -wal or -shm files, and `readonly_shm` reads a pending WAL through the ones there.
  const wal = NodeFS.statSync(`${databasePath}-wal`, { throwIfNoEntry: false });
  if (wal === undefined || wal.size === 0) return probe("immutable=1");
  let checkpointed = false;
  try {
    checkpointed = probe("immutable=1");
  } catch {
    // A checkpoint running right now can tear an immutable read; the WAL read below is safe.
  }
  return checkpointed || probe("readonly_shm=1");
}

/** Whether a state folder was written by Matter rather than T3 Code. Throws when it can't tell. */
export function isMatterStateDir(stateDir: string): boolean {
  if (!NodeFS.existsSync(stateDir)) return false;
  return (
    NodeFS.readdirSync(stateDir).some((entry) => MATTER_STATE_ENTRY.test(entry)) ||
    hasMatterTable(NodePath.join(stateDir, "statev2.sqlite")) ||
    hasMatterTable(NodePath.join(stateDir, "state.sqlite"))
  );
}

/**
 * Where Matter keeps its data when nobody names a folder. New installs use `~/.matter`
 * (`~/.antimatter` on macOS). An older install stays where it is, including in the `~/.t3` it once
 * shared with T3 Code, while a `~/.t3` that only T3 Code wrote to is left alone.
 */
export function resolveMatterHome(input: {
  readonly homeDirectory: string;
  readonly platform: NodeJS.Platform;
  readonly state?: HomeState;
  /** The desktop app always lived in `~/.antimatter`, so it looks there before `~/.t3`. */
  readonly app?: "server" | "desktop";
  readonly joinPath?: (first: string, ...segments: string[]) => string;
}): string {
  const { homeDirectory, platform, state = "userdata", joinPath = NodePath.join } = input;
  const matter = joinPath(homeDirectory, ".matter");
  const antimatter = joinPath(homeDirectory, ".antimatter");
  const t3 = joinPath(homeDirectory, ".t3");
  const mac = platform === "darwin";
  const newHome = mac ? antimatter : matter;
  if (input.app === "desktop" && mac) return antimatter;

  const holds = (home: string) => NodeFS.existsSync(joinPath(home, state));
  const t3IsMatters = () => {
    try {
      return isMatterStateDir(joinPath(t3, state));
    } catch (cause) {
      throw new MatterHomeUnreadableError({ home: t3, newHome, cause });
    }
  };
  if (!mac && holds(matter)) return matter;
  if (input.app === "desktop" && holds(antimatter)) return antimatter;
  if (t3IsMatters()) return t3;
  if (holds(antimatter)) return antimatter;
  return state === "dev" ? resolveMatterHome({ ...input, state: "userdata" }) : newHome;
}
