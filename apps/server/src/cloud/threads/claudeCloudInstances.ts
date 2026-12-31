import { CLAUDE_CLOUD_ADDON_ID } from "@t3tools/contracts/matterClaudeCloud";
import {
  CLAUDE_CLOUD_DRIVER_KIND,
  claudeCloudInstanceId,
} from "@t3tools/contracts/matterClaudeCloudInstances";
import {
  ProviderDriverKind,
  type ProviderInstanceConfig,
} from "@t3tools/contracts/providerInstance";
import { resolveProviderInstanceEnabled } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";

const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");

const decodeAddons = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      addons: Schema.Record(
        Schema.String,
        Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean) }),
      ),
    }),
  ),
);

let enabled = false;
const changes = Effect.runSync(PubSub.sliding<void>(1));

/** Fires when the add-on turns on or off, so the provider registry reconciles. */
export const claudeCloudInstanceChanges = Stream.fromPubSub(changes);

export const setClaudeCloudInstancesEnabled = (next: boolean) =>
  Effect.suspend(() => {
    if (enabled === next) return Effect.void;
    enabled = next;
    return PubSub.publish(changes, undefined).pipe(Effect.asVoid);
  });

/**
 * Reads the add-on's switch before the registry is built: a thread that was working in the cloud
 * when the server stopped needs its provider at startup, before the add-on's own layer runs.
 */
export const primeClaudeCloudInstances = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const raw = yield* fileSystem.readFileString(path.join(stateDir, "mattr-addons.json"));
  const { addons } = yield* decodeAddons(raw);
  enabled = addons[CLAUDE_CLOUD_ADDON_ID]?.enabled === true;
}).pipe(Effect.ignore);

/** Adds a Claude Cloud instance beside every Claude account while the add-on is on. */
export const withClaudeCloudInstances = (
  instances: Record<string, ProviderInstanceConfig>,
): Record<string, ProviderInstanceConfig> => {
  if (!enabled) return instances;
  const next = { ...instances };
  const accounts = Object.entries(instances).filter(([, { driver }]) => driver === CLAUDE_DRIVER);
  for (const [account, config] of accounts) {
    if (!resolveProviderInstanceEnabled(config)) continue;
    const { displayName } = config;
    next[claudeCloudInstanceId(account)] = {
      ...config,
      driver: CLAUDE_CLOUD_DRIVER_KIND,
      displayName:
        accounts.length === 1 ? "Claude Cloud" : `Claude Cloud · ${displayName ?? "Claude"}`,
    };
  }
  return next;
};
