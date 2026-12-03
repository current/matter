import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../../../components/EnvironmentMachineSymbol";
import * as Dialog from "../../../../../components/ui/Dialog";
import { formatBytes } from "../../../../../lib/formatBytes";
import {
  clearClientCacheAtom,
  clientCacheSummaryAtom,
  type EnvironmentClientCacheSummary,
} from "../../../../../state/client-cache-state";
import { useServerConfigs } from "../../../../../state/entities";
import { useSavedRemoteConnections } from "../../../../../state/use-remote-environment-registry";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MSymbol } from "../../ui/MSymbol";
import { MatterSpace } from "../../ui/tokens";

/** What this iPhone keeps offline for each machine, and clearing it. */
export function StorageScreen() {
  const gt = useGT();
  const summaryResult = useAtomValue(clientCacheSummaryAtom);
  const clearResult = useAtomValue(clearClientCacheAtom);
  const clearCache = useAtomSet(clearClientCacheAtom);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const serverConfigs = useServerConfigs();
  const clearing = clearResult.waiting;
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : null;
  const labelFor = (environment: EnvironmentClientCacheSummary) =>
    savedConnectionsById[environment.environmentId]?.environmentLabel ?? environment.environmentId;
  const machines = [...(summary?.environments ?? [])].sort((left, right) =>
    (savedConnectionsById[left.environmentId]?.environmentLabel ?? "").localeCompare(
      savedConnectionsById[right.environmentId]?.environmentLabel ?? "",
    ),
  );

  const confirmClearMachine = (environment: EnvironmentClientCacheSummary) =>
    Dialog.confirm({
      title: gt("Clear cache for {environment}?", { environment: labelFor(environment) }),
      message: gt(
        "This removes offline threads, server metadata, and cached branches for this environment. The saved connection and credentials stay intact.",
      ),
      confirmText: gt("Clear Cache"),
      destructive: true,
      onConfirm: () =>
        clearCache({ type: "environment", environmentId: environment.environmentId }),
    });

  const confirmClearAll = () =>
    Dialog.confirm({
      title: gt("Clear all client caches?"),
      message: gt(
        "This removes offline data for every environment. Connections, credentials, account data, and app preferences stay intact.",
      ),
      confirmText: gt("Clear All Caches"),
      destructive: true,
      onConfirm: () => clearCache({ type: "all" }),
    });

  if (AsyncResult.isFailure(summaryResult)) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="exclamationmark.triangle"
          title={gt("Storage Unavailable")}
          description={gt("Restart the app and try again.")}
        />
      </MGroupedScreen>
    );
  }
  if (!summary) {
    return (
      <MGroupedScreen>
        <MSection>
          <MRow title={gt("Inspecting cached data…")} accessory="spinner" />
        </MSection>
      </MGroupedScreen>
    );
  }
  if (machines.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="internaldrive"
          title={gt("No Cached Data")}
          description={gt("Offline cache records will appear here after environments are used.")}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <MSection header={gt("Machine Caches")} iconInset>
        {machines.map((environment) => (
          <MRow
            key={environment.environmentId}
            leading={
              <View style={styles.machineIcon}>
                <MSymbol
                  name={
                    ENVIRONMENT_MACHINE_SYMBOLS[
                      resolveEnvironmentMachineKind(
                        serverConfigs.get(environment.environmentId) ?? null,
                      )
                    ]
                  }
                  size={20}
                  color="secondaryLabel"
                />
              </View>
            }
            title={labelFor(environment)}
            value={formatBytes(environment.payloadBytes)}
            accessory="none"
            disabled={clearing}
            accessibilityHint={gt("Clears this machine's cached data")}
            onPress={() => confirmClearMachine(environment)}
          />
        ))}
      </MSection>
      <MSection
        footer={
          AsyncResult.isFailure(clearResult)
            ? gt("Client storage is temporarily unavailable. Try again after restarting the app.")
            : gt(
                "Tap a machine to clear its cache. Clearing caches never removes environment connections, credentials, account data, or appearance preferences.",
              )
        }
      >
        <MRow
          title={gt("Clear All Caches")}
          value={formatBytes(summary.payloadBytes)}
          destructive
          accessory={clearing ? "spinner" : "none"}
          disabled={clearing || summary.recordCount === 0}
          onPress={confirmClearAll}
        />
      </MSection>
    </MGroupedScreen>
  );
}

const styles = StyleSheet.create({
  machineIcon: { width: MatterSpace.iconTile, alignItems: "center" },
});
