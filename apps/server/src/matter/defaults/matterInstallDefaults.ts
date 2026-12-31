// oxlint-disable effecttsgo/node-builtin-import -- decided synchronously before the database opens, and as settings load.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { ServerSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";

import type { ManagedSettings } from "../../policy/managedSettings.ts";

interface KeptSetting {
  readonly id: string;
  readonly path: readonly [string, ...string[]];
  /** What a missing key meant before the default changed, in the encoded form. */
  readonly legacy: unknown;
}

/**
 * Settings whose default changed for new installs only. On an install that was there before, a key
 * missing from settings.json keeps meaning `legacy`, on every load. Never remove an entry: it is
 * what an existing install still runs on.
 */
const KEPT_SETTINGS: ReadonlyArray<KeptSetting> = [
  { id: "worktreeAfterDays", path: ["storageCleanup", "worktreeAfterDays"], legacy: 14 },
  {
    id: "worktreeSettledAfterDays",
    path: ["storageCleanup", "worktreeSettledAfterDays"],
    legacy: 2,
  },
  {
    id: "fallbackToAvailableAccounts",
    path: ["fallbackToAvailableAccounts"],
    legacy: true,
  },
  {
    id: "mattrDelegationMaxPerAccount",
    path: ["mattrDelegationMaxPerAccount"],
    legacy: 0,
  },
  {
    id: "mattrDelegationAllowPayPerUse",
    path: ["mattrDelegationAllowPayPerUse"],
    legacy: true,
  },
  {
    id: "promptSuggestionsEnabled",
    path: ["promptSuggestionsEnabled"],
    legacy: true,
  },
  {
    id: "matterArtifactLinkHost",
    path: ["matterArtifactLinkHost"],
    legacy: "computer",
  },
];

/** Bots keep their own check-in choice, so only bots created without one read this. */
const BOT_CHECK_INS_ID = "botDailyCheckIns";

const NEW_INSTALL_IDS: ReadonlyArray<string> = [
  ...KEPT_SETTINGS.map(({ id }) => id),
  BOT_CHECK_INS_ID,
];

const MARKER_FILE = "matter-defaults.json";

const Marker = Schema.fromJsonString(
  Schema.Struct({ version: Schema.Literal(1), newDefaults: Schema.Array(Schema.String) }),
);
const decodeMarker = Schema.decodeUnknownSync(Marker);
const encodeMarker = Schema.encodeSync(Marker);

/** Every Matter server creates its own tables as it starts; T3 Code never does. */
function hasMatterTables(databasePath: string): boolean {
  if (!NodeFS.existsSync(databasePath)) return false;
  try {
    const db = new NodeSqlite.DatabaseSync(databasePath, { readOnly: true });
    try {
      return (
        db
          .prepare(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND (name GLOB 'matter_*' OR name GLOB 'mattr_*') LIMIT 1",
          )
          .get() !== undefined
      );
    } finally {
      db.close();
    }
  } catch {
    // Unreadable, so it may be Matter's: an existing install must never change by mistake.
    return true;
  }
}

/** Whether Matter ran here before. T3 Code's own data, which can share the folder, doesn't count. */
function hasMatterState(stateDir: string): boolean {
  let names: ReadonlyArray<string>;
  try {
    names = NodeFS.readdirSync(stateDir);
  } catch {
    return false;
  }
  if (names.some((name) => name !== MARKER_FILE && /^matte?r-/.test(name))) return true;
  const databases = ["statev2.sqlite", "state.sqlite"].filter((name) => names.includes(name));
  // Only Matter's Mac app keeps its data in this folder.
  if (NodePath.basename(NodePath.dirname(stateDir)) === ".antimatter") {
    return databases.length > 0 || names.includes("settings.json");
  }
  return databases.some((name) => hasMatterTables(NodePath.join(stateDir, name)));
}

function readMarker(stateDir: string): ReadonlySet<string> | null {
  let raw: string;
  try {
    raw = NodeFS.readFileSync(NodePath.join(stateDir, MARKER_FILE), "utf8");
  } catch {
    return null;
  }
  try {
    return new Set(decodeMarker(raw).newDefaults);
  } catch {
    return new Set();
  }
}

/** Ids that use the new default here. Any other id keeps the old one, also ids added later. */
const newDefaultIds = (stateDir: string): ReadonlySet<string> =>
  readMarker(stateDir) ?? new Set(hasMatterState(stateDir) ? [] : NEW_INSTALL_IDS);

/**
 * Record once whether this folder is a new install. Runs before anything opens the database, since
 * the first start leaves the same traces an existing install has.
 */
export function recordInstallDefaults(stateDir: string): void {
  if (readMarker(stateDir) !== null) return;
  const contents = encodeMarker({ version: 1, newDefaults: [...newDefaultIds(stateDir)] });
  const temporary = NodePath.join(stateDir, `.${MARKER_FILE}.${process.pid}`);
  try {
    NodeFS.writeFileSync(temporary, `${contents}\n`, { mode: 0o600, flush: true });
    NodeFS.renameSync(temporary, NodePath.join(stateDir, MARKER_FILE));
  } catch {
    NodeFS.rmSync(temporary, { force: true });
  }
}

/** Whether a bot created without a choice checks in daily: only where that was already so. */
export const newBotsCheckInDaily = (stateDir: string): boolean =>
  !newDefaultIds(stateDir).has(BOT_CHECK_INS_ID);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `tree` with `value` at `path`, unless something is already there. */
function fillPath(tree: unknown, path: ReadonlyArray<string>, value: unknown): unknown {
  const [head, ...rest] = path;
  if (head === undefined) return tree === undefined ? value : tree;
  if (tree !== undefined && !isRecord(tree)) return tree;
  return { ...tree, [head]: fillPath(tree?.[head], rest, value) };
}

const hasPath = (tree: unknown, path: ReadonlyArray<string>): boolean =>
  path.reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), tree) !== undefined;

const setPath = (tree: unknown, path: ReadonlyArray<string>, value: unknown): unknown => {
  const [head, ...rest] = path;
  if (head === undefined) return value;
  const record = isRecord(tree) ? tree : {};
  return { ...record, [head]: setPath(record[head], rest, value) };
};

const ServerSettingsJson = Schema.toCodecJson(ServerSettings);
const encodeSettings = Schema.encodeSync(ServerSettingsJson);
const decodeSettings = Schema.decodeUnknownSync(ServerSettingsJson);

/**
 * `managed` with this install's kept defaults under the policy's. They are also what the settings
 * file is stripped against, so a choice equal to a new default is written out, and the file reads
 * the same to an older build.
 */
export function withInstallDefaults(
  managed: ManagedSettings,
  settingsPath: string,
): ManagedSettings {
  const fresh = newDefaultIds(NodePath.dirname(settingsPath));
  const kept = KEPT_SETTINGS.filter(({ id }) => !fresh.has(id));
  if (kept.length === 0) return managed;
  const policyDefaults = managed.withDefaults({});
  return {
    ...managed,
    withDefaults: (persisted) =>
      kept.reduce(
        (tree, { path, legacy }) => (isRecord(tree) ? fillPath(tree, path, legacy) : tree),
        managed.withDefaults(persisted),
      ),
    defaults: decodeSettings(
      kept
        .filter(({ path }) => !hasPath(policyDefaults, path))
        .reduce<unknown>(
          (tree, { path, legacy }) => setPath(tree, path, legacy),
          encodeSettings(managed.defaults),
        ),
    ),
  };
}
