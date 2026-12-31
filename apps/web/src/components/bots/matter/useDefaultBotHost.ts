import {
  BOT_DEFAULT_HOST_STORAGE_KEY,
  defaultBotHost,
} from "@t3tools/client-runtime/matter/bot-host";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../../hooks/useLocalStorage";
import { useEnvironments } from "../../../state/environments";

const Saved = Schema.NullOr(Schema.String);

/** This device's choice of computer for new bots; null follows the automatic rule. */
export function useSavedBotHost() {
  return useLocalStorage(BOT_DEFAULT_HOST_STORAGE_KEY, null, Saved);
}

export function useBotHostCandidates(ids: readonly EnvironmentId[]) {
  const { environments } = useEnvironments();
  return ids.map((environmentId) => {
    const config = environments.find((env) => env.environmentId === environmentId)?.serverConfig;
    return {
      environmentId,
      machine: resolveEnvironmentMachineKind(config ?? null),
      alwaysOn: config?.environment.alwaysOn,
    };
  });
}

/** Where a new bot goes among `ids` (bot hosts this device may create bots on). */
export function useDefaultBotHost(ids: readonly EnvironmentId[]): EnvironmentId | null {
  const [saved] = useSavedBotHost();
  const candidates = useBotHostCandidates(ids);
  return (
    candidates.find((host) => host.environmentId === defaultBotHost(candidates, saved))
      ?.environmentId ?? null
  );
}
