import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  MATTER_DEFAULTS_PINS_FILE,
  parsePinMarker,
  type ObjectDefaultPin,
} from "@t3tools/shared/matterDefaultsPinning";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettingsModule from "../serverSettings.ts";
import { pinExistingServerDefaults } from "./defaultsPinning.ts";

const samplePins: readonly ObjectDefaultPin[] = [
  { id: "test-prompt-suggestions-v1", path: ["promptSuggestionsEnabled"], legacyDefault: true },
  {
    id: "test-worktree-days-v1",
    path: ["storageCleanup", "worktreeAfterDays"],
    legacyDefault: 14,
  },
];

const testEnvLayer = () =>
  Layer.mergeAll(
    Layer.fresh(SqlitePersistence.layerMemory),
    Layer.fresh(
      ServerConfig.layerTest(process.cwd(), {
        prefix: "matter-server-defaults-pin-test-",
      }),
    ),
  ).pipe(Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));

it.layer(NodeServices.layer)("matter server defaultsPinning", (it) => {
  it.effect("leaves a brand-new install unpinned and records the pin marker", () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const sql = yield* SqlClient.SqlClient;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const result = yield* pinExistingServerDefaults({
        stateDir: config.stateDir,
        settingsExists: false,
        rawSettings: {},
        sql,
        pins: samplePins,
      });

      assert.isFalse(result.pinned);
      assert.deepEqual(result.nextRaw, {});
      yield* result.commitMarker;

      const marker = parsePinMarker(
        yield* fs.readFileString(path.join(config.stateDir, MATTER_DEFAULTS_PINS_FILE)),
      );
      assert.deepEqual(marker?.evaluated, ["test-prompt-suggestions-v1", "test-worktree-days-v1"]);
    }).pipe(Effect.provide(testEnvLayer())),
  );

  it.effect(
    "pins omitted keys on an existing install detected via SQLite activity with no settings.json",
    () =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const sql = yield* SqlClient.SqlClient;

        yield* sql`
        INSERT INTO projection_projects (
          project_id,
          title,
          workspace_root,
          scripts_json,
          created_at,
          updated_at
        ) VALUES (
          'proj-1',
          'Existing Project',
          '/tmp/existing',
          '[]',
          '2026-01-01T00:00:00.000Z',
          '2026-01-01T00:00:00.000Z'
        )
      `;

        const result = yield* pinExistingServerDefaults({
          stateDir: config.stateDir,
          settingsExists: false,
          rawSettings: {},
          sql,
          pins: samplePins,
        });

        assert.isTrue(result.pinned);
        assert.deepEqual(result.nextRaw, {
          promptSuggestionsEnabled: true,
          storageCleanup: { worktreeAfterDays: 14 },
        });
        yield* result.commitMarker;

        // Once evaluated, a later restart after the user resets back to the new default never re-pins.
        const secondBoot = yield* pinExistingServerDefaults({
          stateDir: config.stateDir,
          settingsExists: true,
          rawSettings: {},
          sql,
          pins: samplePins,
        });
        assert.isFalse(secondBoot.pinned);
        assert.deepEqual(secondBoot.nextRaw, {});
      }).pipe(Effect.provide(testEnvLayer())),
  );

  it.effect(
    "preserves explicit user values in settings.json and pins newly added IDs on upgrade",
    () =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const sql = yield* SqlClient.SqlClient;

        const first = yield* pinExistingServerDefaults({
          stateDir: config.stateDir,
          settingsExists: true,
          rawSettings: { promptSuggestionsEnabled: false },
          sql,
          pins: [samplePins[0]!],
        });
        assert.isFalse(first.pinned);
        assert.deepEqual(first.nextRaw, { promptSuggestionsEnabled: false });
        yield* first.commitMarker;

        // A later version adds a second pin; marker proves this is an existing install.
        const upgrade = yield* pinExistingServerDefaults({
          stateDir: config.stateDir,
          settingsExists: true,
          rawSettings: { promptSuggestionsEnabled: false },
          sql,
          pins: samplePins,
        });
        assert.isTrue(upgrade.pinned);
        assert.deepEqual(upgrade.nextRaw, {
          promptSuggestionsEnabled: false,
          storageCleanup: { worktreeAfterDays: 14 },
        });
      }).pipe(Effect.provide(testEnvLayer())),
  );

  it.effect(
    "detects an existing install from a sibling Matter state file without settings.json",
    () =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        yield* fs.writeFileString(path.join(config.stateDir, "mattr-addons.json"), "{}\n");

        const result = yield* pinExistingServerDefaults({
          stateDir: config.stateDir,
          settingsExists: false,
          rawSettings: {},
          sql,
          pins: samplePins,
        });
        assert.isTrue(result.pinned);
        assert.deepEqual(result.nextRaw, {
          promptSuggestionsEnabled: true,
          storageCleanup: { worktreeAfterDays: 14 },
        });
      }).pipe(Effect.provide(testEnvLayer())),
  );

  it.effect(
    "writes the marker on ServerSettingsService startup without creating settings.json on a new install",
    () =>
      Effect.gen(function* () {
        const config = yield* ServerConfig.ServerConfig;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const settingsService = yield* ServerSettingsModule.ServerSettingsService;

        yield* settingsService.start;
        yield* settingsService.getSettings;

        assert.isFalse(yield* fs.exists(config.settingsPath));
        assert.isTrue(yield* fs.exists(path.join(config.stateDir, MATTER_DEFAULTS_PINS_FILE)));
      }).pipe(
        Effect.provide(
          ServerSettingsModule.layer.pipe(
            Layer.provide(ServerSecretStore.layer),
            Layer.provide(ManagedPolicy.layerTest()),
            Layer.provideMerge(testEnvLayer()),
          ),
        ),
      ),
  );
});
