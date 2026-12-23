import { useAtomValue } from "@effect/atom-react";
import { ENVIRONMENT_NAME_MAX_LENGTH, type EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect } from "react";

import * as Dialog from "../../../../components/ui/Dialog";
import { useServerConfigs } from "../../../../state/entities";
import { environmentPresentations } from "../../../../state/presentation";
import { serverEnvironment } from "../../../../state/server";
import { useAtomCommand } from "../../../../state/use-atom-command";
import { useRemoteConnectionStatus } from "../../../../state/use-remote-environment-registry";
import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { useConnectionDiagnosis } from "../../../connection/ConnectionDiagnosisDetails";
import { useConnectionController } from "../../../connection/useConnectionController";
import { useRetryEnvironment } from "../../../connection/useRetryEnvironment";
import {
  useMatterNavigation,
  useMatterRootNavigation,
  useMatterRoute,
  type SettingsStackParamList,
} from "../navigation/matterRoutes";
import { successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MSection, MSwitchRow } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MStatusDot } from "../ui/MStatusDot";
import {
  MachineDiagnosisSection,
  MachineLinkedSection,
  MachinePullRequestRoutingSection,
} from "./MachineConnectionSections";
import { MachinePermissionsSection, MachineRoutesSection } from "./MachineRoutesSection";
import { ArtifactDomainSection } from "../settings/ArtifactDomainSection";
import { SharedLinksSection } from "../settings/SharedLinksSection";
import { MLeading } from "../settings/kit/MSettingsRows";
import { machineStatus } from "./machineStatus";
import { MachineUpdatesSections } from "./MachineUpdatesSection";

/**
 * One machine: how it's reached, what this device may do there, Matter and provider updates on
 * it, and rename, switch off or remove it here.
 */
export function MachineScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useMatterNavigation<SettingsStackParamList>();
  const root = useMatterRootNavigation();
  const route = useMatterRoute<SettingsStackParamList, "Machine">();
  const controller = useConnectionController();
  const retry = useRetryEnvironment();
  const { connectedEnvironments } = useRemoteConnectionStatus();
  const environmentId = route.params.environmentId as EnvironmentId;
  const machine = connectedEnvironments.find((entry) => entry.environmentId === environmentId);
  const presentation = useAtomValue(environmentPresentations.presentationAtom(environmentId));
  const { diagnosis } = useConnectionDiagnosis(environmentId, presentation);
  const serverConfig = useServerConfigs().get(environmentId) ?? null;
  const canUpdateSettings = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(environmentId),
  );
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "environment rename",
    reportFailure: true,
  });
  const title = machine?.environmentLabel ?? gt`Machine`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar title follows a rename, set through the navigator's options
  useLayoutEffect(() => navigation.setOptions({ title }), [navigation, title]);

  if (!machine) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="desktopcomputer.trianglebadge.exclamationmark"
          title={gt`Machine Removed`}
          description={gt`This machine is no longer saved on this device.`}
        />
      </MGroupedScreen>
    );
  }
  const awaitingApproval = machine.isEnabled && presentation?.connection.awaitingApproval === true;
  const status = awaitingApproval
    ? { label: gt`Waiting for Approval`, tone: "needs" as const }
    : machineStatus(machine, m);
  const connected = machine.isEnabled && machine.connectionState === "connected";
  const outdated = presentation?.entry.serverUpdateRequired === true;
  const failing = machine.connectionState === "error" || machine.connectionState === "unsupported";
  const remove = () =>
    Dialog.confirm({
      title: gt`Remove from this device?`,
      message: machine.isRelayManaged
        ? gt`Forget ${{ name: machine.environmentLabel }} and its cached threads on this device.`
        : gt`Forget ${{ name: machine.environmentLabel }} and its cached threads on this device. Switch it off instead to keep it saved.`,
      confirmText: gt`Remove`,
      destructive: true,
      onConfirm: () => {
        navigation.goBack();
        void controller.removeEnvironment(environmentId);
      },
    });
  const rename = () =>
    Dialog.prompt({
      title: gt`Rename Machine`,
      message: gt`Leave it empty to use the computer's own name.`,
      initialValue: machine.environmentLabel,
      confirmText: gt`Save`,
      onConfirm: (value) => {
        const label = value.trim();
        if (label === machine.environmentLabel) return;
        // The name lives on the machine, so every device shows it; empty restores its own name.
        void updateSettings({
          environmentId,
          input: { patch: { environmentName: label.slice(0, ENVIRONMENT_NAME_MAX_LENGTH) } },
        });
      },
    });
  return (
    <MGroupedScreen keyboard>
      <MSection
        footer={
          awaitingApproval
            ? gt`Approve this device on ${{ name: machine.environmentLabel }}: Matter → Settings → Sharing & access. It connects as soon as you do.`
            : failing && machine.connectionError
              ? machine.connectionErrorTraceId
                ? `${machine.connectionError}\n${gt`Trace ${{ id: machine.connectionErrorTraceId }}`}`
                : machine.connectionError
              : machine.isRelayManaged
                ? hasCloudPublicConfig()
                  ? gt`Managed by ${{ product: "Matter Connect" }}. Its routes update automatically.`
                  : gt`Added through ${{ product: "Matter Connect" }}.`
                : undefined
        }
        iconInset
      >
        <MRow
          leading={
            <MLeading>
              <MStatusDot tone={status.tone} />
            </MLeading>
          }
          title={status.label}
        />
      </MSection>
      <MSection>
        <MSwitchRow
          title={gt`Use This Machine`}
          value={machine.isEnabled}
          onValueChange={(enabled) => void controller.setEnvironmentEnabled(environmentId, enabled)}
        />
        {machine.isEnabled && machine.connectionState !== "connected" ? (
          <MRow
            action
            title={gt`Try Again`}
            accessory="none"
            onPress={() => {
              void retry(environmentId);
              successHaptic();
            }}
          />
        ) : null}
      </MSection>
      {diagnosis ? (
        <MachineDiagnosisSection hostLabel={machine.environmentLabel} diagnosis={diagnosis} />
      ) : null}
      <MachineRoutesSection
        environmentId={environmentId}
        connected={connected}
        onAddRoute={() => root.navigate("PairMachine", { routeFor: environmentId })}
      />
      <MachineUpdatesSections
        environmentId={environmentId}
        label={machine.environmentLabel}
        connected={connected}
        outdated={outdated}
      />
      <MachinePermissionsSection
        environmentId={environmentId}
        connected={connected}
        onOpen={() => navigation.navigate("MachinePermissions", { environmentId })}
      />
      <ArtifactDomainSection environmentId={environmentId} connected={connected} />
      <SharedLinksSection environmentId={environmentId} connected={connected} />
      <MachinePullRequestRoutingSection environmentId={environmentId} />
      <MachineLinkedSection
        environmentId={environmentId}
        environmentLabel={machine.environmentLabel}
      />
      <MSection>
        {connected &&
        canUpdateSettings &&
        serverConfig?.environment.capabilities.environmentName === true ? (
          <MRow action title={gt`Rename…`} accessory="none" onPress={rename} />
        ) : null}
        <MRow destructive title={gt`Remove from This Device`} accessory="none" onPress={remove} />
      </MSection>
    </MGroupedScreen>
  );
}
