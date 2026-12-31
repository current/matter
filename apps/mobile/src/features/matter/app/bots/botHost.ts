import { useAtomValue } from "@effect/atom-react";
import { defaultBotHost } from "@t3tools/client-runtime/matter/bot-host";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";

import { environmentServerConfigsAtom } from "../../../../state/server";

/** The machine a new bot starts on: a cloud computer that stays on before this person's own. */
export function usePreferredBotMachine(
  machines: ReadonlyArray<{ readonly environmentId: EnvironmentId }>,
): EnvironmentId | null {
  const configs = useAtomValue(environmentServerConfigsAtom);
  const candidates = machines.map(({ environmentId }) => {
    const config = configs.get(environmentId) ?? null;
    return {
      environmentId,
      machine: resolveEnvironmentMachineKind(config),
      alwaysOn: config?.environment.alwaysOn,
    };
  });
  const id = defaultBotHost(candidates, null);
  return candidates.find((host) => host.environmentId === id)?.environmentId ?? null;
}
