import { ClientSettingsSchema } from "@t3tools/contracts";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import {
  CLIENT_DEFAULT_PINS,
  MATTER_CLIENT_DEFAULTS_PINS_FILE,
  applyObjectDefaultPins,
  parsePinMarker,
  planDefaultPins,
  serializePinMarker,
  type ObjectDefaultPin,
} from "@t3tools/shared/matterDefaultsPinning";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

const ClientSettingsRecordJson = fromLenientJson(Schema.Record(Schema.String, Schema.Unknown));
const decodeClientSettingsRecord = Schema.decodeUnknownEffect(ClientSettingsRecordJson);
const decodeClientSettingsValue = Schema.decodeUnknownEffect(ClientSettingsSchema);
const encodeClientSettingsJson = Schema.encodeEffect(fromLenientJson(ClientSettingsSchema));

// Checked in `DesktopClientSettings.make` before `desktopSettings.load` and before the local
// backend starts, so none of these files exist yet on a brand-new install.
const PRE_PIN_DESKTOP_FILES = [
  "client-settings.json",
  "desktop-settings.json",
  "settings.json",
  "saved-environments.json",
  "statev2.sqlite",
  "state.sqlite",
  "environment-id",
  "mattr-addons.json",
  "mattr-tasks.json",
] as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const hasPrePinDesktopState = Effect.fn("matter.desktopClientDefaultsPinning.hasPrePinState")(
  function* (stateDir: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    for (const name of PRE_PIN_DESKTOP_FILES) {
      const exists = yield* fs
        .exists(path.join(stateDir, name))
        .pipe(Effect.orElseSucceed(() => false));
      if (exists) return true;
    }
    return false;
  },
);

/**
 * Pins legacy client defaults into `client-settings.json` on existing desktop installs before the
 * local backend creates startup files in `stateDir`. Leaves unreadable/corrupt files untouched.
 */
export const pinExistingDesktopClientDefaults = Effect.fn(
  "matter.desktopClientDefaultsPinning.pin",
)(function* (input: {
  readonly stateDir: string;
  readonly clientSettingsPath: string;
  readonly pins?: readonly ObjectDefaultPin[];
}): Effect.fn.Return<void, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const pins = input.pins ?? CLIENT_DEFAULT_PINS;
  const markerPath = path.join(input.stateDir, MATTER_CLIENT_DEFAULTS_PINS_FILE);

  const markerRaw = yield* fs.readFileString(markerPath).pipe(Effect.option);
  const marker = Option.isSome(markerRaw) ? parsePinMarker(markerRaw.value) : null;
  const isExistingPrePinInstall =
    marker === null ? yield* hasPrePinDesktopState(input.stateDir) : true;

  const plan = planDefaultPins({ marker, isExistingPrePinInstall, pins });
  if (!plan.markerChanged) return;

  if (plan.toApply.length > 0) {
    const fileExists = yield* fs
      .exists(input.clientSettingsPath)
      .pipe(Effect.orElseSucceed(() => false));
    let rawSettings: Record<string, unknown> = {};
    if (fileExists) {
      const rawText = yield* fs.readFileString(input.clientSettingsPath).pipe(Effect.option);
      if (Option.isNone(rawText)) return;
      const parsed = yield* decodeClientSettingsRecord(rawText.value).pipe(Effect.option);
      if (Option.isNone(parsed)) return;
      const inner = Object.hasOwn(parsed.value, "settings") ? parsed.value.settings : parsed.value;
      if (!isPlainRecord(inner)) return;
      rawSettings = inner;
    }

    const applied = applyObjectDefaultPins(rawSettings, plan.toApply);
    if (applied.changed) {
      const decoded = yield* decodeClientSettingsValue(applied.next).pipe(Effect.option);
      if (Option.isNone(decoded)) return;
      const encoded = yield* encodeClientSettingsJson(decoded.value).pipe(Effect.option);
      if (Option.isNone(encoded)) return;
      const wrote = yield* writeFileStringAtomically({
        filePath: input.clientSettingsPath,
        contents: `${encoded.value}\n`,
      }).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.as(true),
        Effect.catch((cause) =>
          Effect.logWarning("failed to pin legacy desktop client defaults", {
            settingsPath: input.clientSettingsPath,
            cause,
          }).pipe(Effect.as(false)),
        ),
      );
      if (!wrote) return;
    }
  }

  yield* writeFileStringAtomically({
    filePath: markerPath,
    contents: serializePinMarker(plan.nextEvaluated),
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fs),
    Effect.provideService(Path.Path, path),
    Effect.catch((cause) =>
      Effect.logWarning("failed to write Matter desktop client defaults pin marker", {
        markerPath,
        cause,
      }),
    ),
  );
});
