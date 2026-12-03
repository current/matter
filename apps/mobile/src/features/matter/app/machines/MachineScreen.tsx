import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import { useConnectionController } from "../../../connection/useConnectionController";
import { useRetryEnvironment } from "../../../connection/useRetryEnvironment";
import {
  useMatterNavigation,
  useMatterRoute,
  type SettingsStackParamList,
} from "../navigation/matterRoutes";
import { successHaptic } from "../ui/haptics";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MStatusDot } from "../ui/MStatusDot";
import { machineStatus } from "./machineStatus";

/** One machine: its connection, an on/off switch that keeps it saved, rename and remove. */
export function MachineScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const route = useMatterRoute<SettingsStackParamList, "Machine">();
  const controller = useConnectionController();
  const retry = useRetryEnvironment();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const environmentId = route.params.environmentId as EnvironmentId;
  const machine = connectedEnvironments.find((entry) => entry.environmentId === environmentId);
  const title = machine?.environmentLabel ?? gt("Machine");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar title follows a rename, set through the navigator's options
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);

  if (!machine) return <MGroupedScreen>{null}</MGroupedScreen>;
  const status = machineStatus(machine, m);
  const remove = () =>
    Dialog.confirm({
      title: gt("Remove from this device?"),
      message: machine.isRelayManaged
        ? gt("Forget {name} and its cached threads on this device.", {
            name: machine.environmentLabel,
          })
        : gt(
            "Forget {name} and its cached threads on this device. Switch it off instead to keep it saved.",
            { name: machine.environmentLabel },
          ),
      confirmText: gt("Remove"),
      destructive: true,
      onConfirm: () => {
        navigation.goBack();
        void controller.removeEnvironment(environmentId);
      },
    });
  const rename = () =>
    Dialog.prompt({
      title: gt("Rename Machine"),
      initialValue: machine.environmentLabel,
      confirmText: gt("Save"),
      onConfirm: (value) => {
        const label = value.trim();
        if (label.length === 0 || label === machine.environmentLabel) return;
        void controller.updateEnvironment(environmentId, {
          label,
          displayUrl: machine.displayUrl,
        });
      },
    });
  const failing = machine.connectionState === "error" || machine.connectionState === "unsupported";
  return (
    <MGroupedScreen>
      <MSection
        footer={
          failing && machine.connectionError
            ? machine.connectionErrorTraceId
              ? `${machine.connectionError}\n${gt("Trace {id}", { id: machine.connectionErrorTraceId })}`
              : machine.connectionError
            : undefined
        }
      >
        <MRow
          leading={<MStatusDot tone={status.tone} />}
          title={gt("Status")}
          value={status.label}
        />
        {machine.isEnabled && machine.connectionState !== "connected" ? (
          <MRow
            action
            title={gt("Try Again")}
            accessory="none"
            onPress={() => {
              void retry(environmentId);
              successHaptic();
            }}
          />
        ) : null}
      </MSection>
      <MSection header={gt("Connection")}>
        <MRow
          title={gt("Address")}
          value={machine.isRelayManaged ? "Matter Connect" : machine.displayUrl}
        />
        <MRow
          title={gt("Route")}
          value={machine.isRelayManaged ? gt("Managed relay") : gt("Local network or tailnet")}
        />
      </MSection>
      <MSection footer={gt("Switch a machine off to stop syncing it without forgetting it.")}>
        <MSwitchRow
          title={gt("Use This Machine")}
          value={machine.isEnabled}
          onValueChange={(enabled) => void controller.setEnvironmentEnabled(environmentId, enabled)}
        />
      </MSection>
      <MSection>
        {machine.isRelayManaged ? null : (
          <MRow action title={gt("Rename…")} accessory="none" onPress={rename} />
        )}
        <MRow destructive title={gt("Remove from This Device")} accessory="none" onPress={remove} />
      </MSection>
    </MGroupedScreen>
  );
}
