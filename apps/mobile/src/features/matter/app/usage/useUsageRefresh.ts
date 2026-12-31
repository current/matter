import { RegistryContext, useAtomMount, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { environmentIdsKey } from "@t3tools/client-runtime/state/usage";
import * as Atom from "effect/reactivity/Atom";
import { useContext, useRef, useState } from "react";

import {
  limitsAutoRefreshSetAtom,
  limitsRefreshFailuresAtom,
  refreshEnvironmentLimits,
} from "../../../usage/usageLimitsRefresh";

const IDLE_ATOM = Atom.make(undefined);

/**
 * Asks connected machines for fresh limits: once on showing (throttled per machine), and on pull
 * to refresh. Reports the machines whose last refresh failed.
 */
export function useUsageRefresh(
  environmentIds: readonly EnvironmentId[],
  connectedIds: readonly EnvironmentId[],
  focused: boolean,
) {
  const registry = useContext(RegistryContext);
  const connectedKey = environmentIdsKey(connectedIds);
  useAtomMount(focused && connectedKey !== "" ? limitsAutoRefreshSetAtom(connectedKey) : IDLE_ATOM);
  const failedIds = useAtomValue(limitsRefreshFailuresAtom(environmentIdsKey(environmentIds)));
  const [refreshing, setRefreshing] = useState(false);
  const inFlight = useRef(false);
  const refresh = () => {
    if (inFlight.current) return Promise.resolve();
    inFlight.current = true;
    setRefreshing(true);
    // Each machine settles on its own, so one that throws can't leave the spinner up.
    return Promise.allSettled(
      connectedIds.map(async (environmentId) => refreshEnvironmentLimits(registry, environmentId)),
    ).then(() => {
      inFlight.current = false;
      setRefreshing(false);
    });
  };
  return { refreshing, failedIds: new Set(failedIds), refresh };
}
