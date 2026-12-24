import { useAtomValue } from "@effect/atom-react";
import { connectionErrorText } from "@t3tools/client-runtime/connection";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages } from "gt-react-native";
import { StyleSheet, View } from "react-native";

import { environmentCatalog } from "../../../../connection/catalog";
import { useEnvironments } from "../../../../state/environments";
import { useRetryEnvironment } from "../../../connection/useRetryEnvironment";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";

/**
 * Stands in for a page none of whose machines can be read, and says why, as the Mac's does: none
 * added, this device offline, turned off here, refused, or out of reach.
 */
export function MachinesAway(props: {
  /** Under "No Machines Connected": what the page shows once there is one. */
  readonly none: string;
  /** Under "My Laptop Is Offline": what is safe there, or what comes back with it. */
  readonly offline: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const root = useMatterRootNavigation();
  const { environments } = useEnvironments();
  const network = useAtomValue(environmentCatalog.networkStatusValueAtom);
  const retry = useRetryEnvironment();
  const enabled = environments.filter((environment) => environment.entry.enabled);
  const only =
    environments.length === 1 ? environments[0]! : enabled.length === 1 ? enabled[0]! : null;
  const phase = only?.connection.phase;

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
                text: props.offline,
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

const styles = StyleSheet.create({ actions: { alignItems: "center", gap: 8 } });
