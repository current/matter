import { useAtomValue } from "@effect/atom-react";
import { connectionErrorText } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";

import { environmentCatalog } from "../../../../connection/catalog";
import { useEnvironments } from "../../../../state/environments";
import { useRetryEnvironment } from "../../../connection/useRetryEnvironment";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MatterColors } from "../ui/tokens";

/** A machine that restarts, or an app coming back, is connected again within a moment. */
const RECONNECT_GRACE_MS = 2_000;

/** Whether no machine turned on here can be read now. */
export function useNoMachineConnected(): boolean {
  const { environments } = useEnvironments();
  return !environments.some(
    ({ entry, connection }) => entry.enabled && connection.phase === "connected",
  );
}

/**
 * Whether an empty list can be believed: `connecting` while a machine is still on its way in, and
 * `note` names the machines that can't be reached, for the empty state's second line.
 */
export function useMachinesReach() {
  const gt = useGT();
  const { environments, isReady } = useEnvironments();
  const network = useAtomValue(environmentCatalog.networkStatusValueAtom);
  const [graceOver, setGraceOver] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: a lost connection reads as offline only once it lasts
  useEffect(() => {
    const timer = setTimeout(() => setGraceOver(true), RECONNECT_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);
  const enabled = environments.filter((environment) => environment.entry.enabled);
  const arriving = enabled.filter(
    ({ connection }) =>
      network !== "offline" &&
      (connection.phase === "connecting" || (connection.phase === "reconnecting" && !graceOver)),
  );
  const away = enabled.filter(
    (environment) =>
      environment.connection.phase !== "connected" && !arriving.includes(environment),
  );
  const names = away.map((environment) => environment.label).join(", ");
  const connected = enabled.filter(({ connection }) => connection.phase === "connected");
  const note =
    away.length === 0
      ? null
      : away.length === 1
        ? gt`${{ machine: names }} isn’t connected. What it has shows here once it reconnects.`
        : gt`${{ machines: names }} aren’t connected. What they have shows here once they reconnect.`;
  /** What a list lacks: the connected machines it failed on, then those away. */
  const missingLines = (failed: ReadonlySet<EnvironmentId>): ReadonlyArray<string> => {
    const silent = enabled.filter(
      ({ connection, environmentId }) =>
        connection.phase === "connected" && failed.has(environmentId),
    );
    const machines = silent.map((environment) => environment.label).join(", ");
    return [
      ...(silent.length === 0
        ? []
        : silent.length === 1
          ? [gt`${{ machine: machines }} is connected, but its list didn’t load.`]
          : [gt`${{ machines }} are connected, but their lists didn’t load.`]),
      ...(note === null ? [] : [note]),
    ];
  };
  return {
    connected,
    /** The connected machines by name: all an empty list can speak for while another is away. */
    connectedNames: connected.map((environment) => environment.label).join(", "),
    connecting: !isReady || arriving.length > 0,
    note,
    missingLines,
    /** For a list that didn't load, as an empty state's second line. */
    missing: (failed: ReadonlySet<EnvironmentId>) =>
      missingLines(failed).join("\n") || gt`Check that your machines are online, then try again.`,
  };
}

/**
 * Stands in for a page none of whose machines can be read, and says why, as the Mac's does: none
 * added, this device offline, turned off here, refused, or out of reach.
 */
export function MachinesAway(props: {
  /** Under "No Machines Connected": what the page shows once there is one. */
  readonly none: string;
  /** Under "My Laptop Is Offline": what is safe there, or what comes back with it. */
  readonly offline: string;
  /** The page's own rows still loading, so a machine connecting and its list arriving look alike. */
  readonly loading?: ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const root = useMatterRootNavigation();
  const { environments } = useEnvironments();
  const network = useAtomValue(environmentCatalog.networkStatusValueAtom);
  const retry = useRetryEnvironment();
  const reach = useMachinesReach();
  const enabled = environments.filter((environment) => environment.entry.enabled);
  // A machine that has just connected may still be sending what the page reads.
  const connecting = reach.connecting || reach.connected.length > 0;
  const only =
    environments.length === 1 ? environments[0]! : enabled.length === 1 ? enabled[0]! : null;
  const phase = only?.connection.phase;

  if (connecting)
    return props.loading !== undefined ? (
      props.loading
    ) : (
      <View accessible accessibilityLabel={gt`Connecting…`} style={styles.connecting}>
        <ActivityIndicator color={MatterColors.secondaryLabel} />
      </View>
    );
  const copy: { symbol: SFSymbol; title: string; text: string; retry?: boolean; add?: boolean } =
    environments.length === 0
      ? { symbol: "desktopcomputer", title: gt`No Machines Connected`, text: props.none, add: true }
      : network === "offline" || phase === "offline"
        ? {
            symbol: "wifi.slash",
            title: gt`This Device Is Offline`,
            text: gt`Check its internet connection. Your work is safe on your machines.`,
          }
        : enabled.length === 0
          ? {
              symbol: "desktopcomputer",
              title: only
                ? gt`${{ machine: only.label }} Is Turned Off Here`
                : gt`Your Machines Are Turned Off Here`,
              text: gt`Turn one on under Machines to continue.`,
            }
          : only &&
              (phase === "error" || phase === "unsupported" || only.connection.awaitingApproval)
            ? {
                symbol: "exclamationmark.triangle",
                title: gt`Couldn’t Connect to ${{ machine: only.label }}`,
                text: connectionErrorText(only.connection, m) ?? gt`Check it under Machines.`,
                retry: true,
              }
            : {
                symbol: "wifi.slash",
                title: only
                  ? gt`${{ machine: only.label }} Is Offline`
                  : gt`Your Machines Are Offline`,
                text: only
                  ? props.offline
                  : gt`They may be asleep. What they have shows here once they’re on.`,
                retry: true,
              };
  return (
    <MEmptyState page symbol={copy.symbol} title={copy.title} description={copy.text}>
      <View style={styles.actions}>
        {copy.retry ? (
          <MButton
            title={gt`Try Again`}
            size="small"
            variant="tinted"
            onPress={() => enabled.forEach((environment) => void retry(environment.environmentId))}
          />
        ) : null}
        <MButton
          title={copy.add ? gt`Connect a Machine` : gt`Open Machines`}
          size="small"
          variant={copy.retry ? "plain" : "tinted"}
          onPress={() =>
            root.navigate("Main", {
              screen: "SettingsTab",
              params: { screen: "Machines", initial: false },
            })
          }
        />
      </View>
    </MEmptyState>
  );
}

const styles = StyleSheet.create({
  actions: { alignItems: "center", gap: 8 },
  connecting: { paddingVertical: 96, alignItems: "center" },
});
