// oxlint-disable effecttsgo/node-builtin-import -- the module under test reads real folders synchronously.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import type { ManagedSettings } from "../../policy/managedSettings.ts";
import {
  newBotsCheckInDaily,
  recordInstallDefaults,
  withInstallDefaults,
} from "./matterInstallDefaults.ts";

const NO_POLICY = {
  withDefaults: (persisted: unknown) => persisted,
  defaults: DEFAULT_SERVER_SETTINGS,
} as ManagedSettings;

const OLD_DEFAULTS = {
  storageCleanup: { worktreeAfterDays: 14, worktreeSettledAfterDays: 2 },
  fallbackToAvailableAccounts: true,
  mattrDelegationMaxPerAccount: 0,
  mattrDelegationAllowPayPerUse: true,
  promptSuggestionsEnabled: true,
  matterArtifactLinkHost: "computer",
};

function install(folder: string, files: Record<string, string>, table?: string) {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "matter-defaults-"));
  const stateDir = NodePath.join(root, folder, "userdata");
  NodeFS.mkdirSync(stateDir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    NodeFS.writeFileSync(NodePath.join(stateDir, name), text);
  }
  if (table !== undefined) {
    const db = new NodeSqlite.DatabaseSync(NodePath.join(stateDir, "statev2.sqlite"));
    db.exec(`CREATE TABLE ${table} (id TEXT)`);
    db.close();
  }
  return {
    stateDir,
    read: (persisted: unknown = {}, policy = NO_POLICY) =>
      withInstallDefaults(policy, NodePath.join(stateDir, "settings.json")).withDefaults(persisted),
    [Symbol.dispose]: () => NodeFS.rmSync(root, { recursive: true, force: true }),
  };
}

describe("install defaults", () => {
  it.each([
    ["an empty folder", ".t3", {}, undefined],
    ["T3 Code's data", ".t3", { "settings.json": "{}" }, "projection_threads"],
  ] as const)("gives %s the new defaults, also once it holds Matter's own data", (...args) => {
    const [, folder, files, table] = args;
    using target = install(folder, files, table);
    recordInstallDefaults(target.stateDir);
    NodeFS.writeFileSync(NodePath.join(target.stateDir, "matter-tasks.json"), "{}");
    recordInstallDefaults(target.stateDir);
    expect(target.read()).toEqual({});
    expect(newBotsCheckInDaily(target.stateDir)).toBe(false);
  });

  it.each([
    ["Matter's tables", ".t3", {}, "matter_bots"],
    ["Matter's files", ".t3", { "mattr-tasks.json": "{}" }, undefined],
    ["the Mac app's settings", ".antimatter", { "settings.json": "{}" }, undefined],
    ["a database it can't read", ".t3", { "statev2.sqlite": "not a database" }, undefined],
  ] as const)("keeps the old defaults for a folder with %s", (...args) => {
    const [, folder, files, table] = args;
    using target = install(folder, files, table);
    recordInstallDefaults(target.stateDir);
    expect(target.read()).toEqual(OLD_DEFAULTS);
    expect(newBotsCheckInDaily(target.stateDir)).toBe(true);
  });

  it("lets a saved choice, then the policy, win over a kept default", () => {
    using target = install(".t3", { "mattr-tasks.json": "{}" });
    recordInstallDefaults(target.stateDir);
    const policy = {
      ...NO_POLICY,
      withDefaults: (persisted: unknown) => ({
        promptSuggestionsEnabled: false,
        ...(persisted as object),
      }),
    } as ManagedSettings;
    expect(target.read({ mattrDelegationMaxPerAccount: 3 }, policy)).toEqual({
      ...OLD_DEFAULTS,
      mattrDelegationMaxPerAccount: 3,
      promptSuggestionsEnabled: false,
    });
  });

  it("keeps the old default of a setting the marker doesn't name", () => {
    using target = install(".t3", {
      "matter-defaults.json": '{"version":1,"newDefaults":["promptSuggestionsEnabled"]}',
    });
    const { promptSuggestionsEnabled: _, ...others } = OLD_DEFAULTS;
    expect(target.read()).toEqual(others);
  });
});
