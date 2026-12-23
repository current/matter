import {
  CLAUDE_CLOUD_ADDON_ID,
  ProviderDriverKind,
  ProviderInstanceId,
  resolveProviderInstanceEnabled,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../../config.ts";

export const CLAUDE_CLOUD_DRIVER = ProviderDriverKind.make("claudeCloud");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");
const DEFAULT_ACCOUNT = "claudeAgent";
const PREFIX = "claudeCloud";

/** `claudeCloud` for the default Claude account, `claudeCloud-<account>` for the others. */
export const claudeCloudInstanceId = (account: string): ProviderInstanceId =>
  ProviderInstanceId.make(account === DEFAULT_ACCOUNT ? PREFIX : `${PREFIX}-${account}`);

/** The Claude account a cloud instance signs in with. */
export const claudeCloudAccountInstanceId = (instanceId: ProviderInstanceId): ProviderInstanceId =>
  ProviderInstanceId.make(
    instanceId === PREFIX ? DEFAULT_ACCOUNT : instanceId.slice(PREFIX.length + 1),
  );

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
      driver: CLAUDE_CLOUD_DRIVER,
      displayName:
        accounts.length === 1 ? "Claude Cloud" : `Claude Cloud · ${displayName ?? "Claude"}`,
    };
  }
  return next;
};
