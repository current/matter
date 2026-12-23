import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { decodeClientSettingsJson } from "@t3tools/shared/clientSettingsFile";
import {
  MATTER_CLIENT_DEFAULTS_PINS_FILE,
  parsePinMarker,
  type ObjectDefaultPin,
} from "@t3tools/shared/matterDefaultsPinning";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { pinExistingDesktopClientDefaults } from "./desktopClientDefaultsPinning.ts";

const samplePins: readonly ObjectDefaultPin[] = [
  { id: "test-word-wrap-v1", path: ["wordWrap"], legacyDefault: true },
];

const withStateDir = <A, E, R>(
  effect: (
    stateDir: string,
    clientSettingsPath: string,
  ) => Effect.Effect<A, E, R | FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const stateDir = yield* fs.makeTempDirectoryScoped({
      prefix: "matter-desktop-client-pin-test-",
    });
    return yield* effect(stateDir, path.join(stateDir, "client-settings.json"));
  }).pipe(Effect.provide(NodeServices.layer));

describe("desktopClientDefaultsPinning", () => {
  it.effect("does not create client-settings.json on a brand-new install, and writes marker", () =>
    withStateDir((stateDir, clientSettingsPath) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        yield* pinExistingDesktopClientDefaults({
          stateDir,
          clientSettingsPath,
          pins: samplePins,
        });

        assert.isFalse(yield* fs.exists(clientSettingsPath));
        const marker = parsePinMarker(
          yield* fs.readFileString(path.join(stateDir, MATTER_CLIENT_DEFAULTS_PINS_FILE)),
        );
        assert.deepEqual(marker?.evaluated, ["test-word-wrap-v1"]);
      }),
    ),
  );

  it.effect(
    "pins old default into a new client-settings.json when an existing install never saved client settings",
    () =>
      withStateDir((stateDir, clientSettingsPath) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          yield* fs.writeFileString(path.join(stateDir, "desktop-settings.json"), "{}\n");

          yield* pinExistingDesktopClientDefaults({
            stateDir,
            clientSettingsPath,
            pins: samplePins,
          });

          assert.isTrue(yield* fs.exists(clientSettingsPath));
          const decoded = yield* decodeClientSettingsJson(
            yield* fs.readFileString(clientSettingsPath),
          );
          assert.equal(decoded.wordWrap, true);
        }),
      ),
  );

  it.effect(
    "preserves explicit values in existing client-settings.json and leaves corrupt files untouched",
    () =>
      withStateDir((stateDir, clientSettingsPath) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;

          yield* fs.writeFileString(
            clientSettingsPath,
            JSON.stringify({ settings: { ...DEFAULT_CLIENT_SETTINGS, wordWrap: false } }),
          );
          yield* pinExistingDesktopClientDefaults({
            stateDir,
            clientSettingsPath,
            pins: samplePins,
          });

          const decoded = yield* decodeClientSettingsJson(
            yield* fs.readFileString(clientSettingsPath),
          );
          assert.equal(decoded.wordWrap, false);

          // Corrupt file on an unpinned dir: leave both file and marker untouched.
          const badDir = yield* fs.makeTempDirectoryScoped({ prefix: "matter-desktop-bad-pin-" });
          const badPath = path.join(badDir, "client-settings.json");
          yield* fs.writeFileString(badPath, "{invalid json");
          yield* pinExistingDesktopClientDefaults({
            stateDir: badDir,
            clientSettingsPath: badPath,
            pins: samplePins,
          });
          assert.equal(yield* fs.readFileString(badPath), "{invalid json");
          assert.isFalse(yield* fs.exists(path.join(badDir, MATTER_CLIENT_DEFAULTS_PINS_FILE)));
        }),
      ),
  );
});
