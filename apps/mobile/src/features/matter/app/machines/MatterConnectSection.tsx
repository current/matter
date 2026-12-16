import { useAuth } from "@clerk/expo";
import { type EnvironmentId, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import type { RelayClientEnvironmentRecord } from "@t3tools/contracts/relay";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../../../components/EnvironmentMachineSymbol";
import { copyTextWithHaptic } from "../../../../lib/copyTextWithHaptic";
import { availableCloudEnvironmentPresentation } from "../../../cloud/cloudEnvironmentPresentation";
import { hasCloudPublicConfig } from "../../../cloud/publicConfig";
import { useConnectionController } from "../../../connection/useConnectionController";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { MLeading } from "../settings/kit/MSettingsRows";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MRow, MSection } from "../ui/MList";
import { MStatusDot } from "../ui/MStatusDot";
import { MatterColors } from "../ui/tokens";
import {
  matterConnectMachineTone,
  resolveMatterConnectDiscoveryView,
} from "../onboarding/onboardingFlow";
import { MachineTile } from "./MachineTile";

/** A product name, so it isn't translated. */
const PRODUCT = "Matter Connect";

export interface MatterConnectSectionProps {
  /** Called after a Matter Connect machine is added to this device. */
  readonly onConnected?: () => void;
}

/** Matter Connect: machines reachable through the managed relay, with no network setup. */
export function MatterConnectSection(props: MatterConnectSectionProps = {}) {
  // Without cloud config there is no ClerkProvider, so `useAuth` would throw.
  return hasCloudPublicConfig() ? <ConfiguredMatterConnectSection {...props} /> : null;
}

function ConfiguredMatterConnectSection(props: MatterConnectSectionProps) {
  const gt = useGT();
  const m = useMessages();
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const navigation = useMatterRootNavigation();
  const controller = useConnectionController();
  const [connectingId, setConnectingId] = useState<EnvironmentId | null>(null);
  const mountedRef = useRef(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- guards state updates and completion callbacks if the screen unmounts while adding a relay machine
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const available = controller.availableRelayEnvironments;
  const { isRefreshing, error, errorTraceId } = controller.relayDiscovery;
  const view = resolveMatterConnectDiscoveryView({
    isSignedIn: isSignedIn === true,
    availableCount: available.length,
    isRefreshing,
    hasError: error !== null,
  });

  if (view.kind === "signed-out") {
    return (
      <MSection header={PRODUCT}>
        <MRow
          icon={{ name: "person.crop.circle.fill", tile: MatterColors.blue }}
          title={gt`Sign in to ${{ product: PRODUCT }}`}
          subtitle={gt`Reach your machines from anywhere, no network setup.`}
          disabled={!isLoaded}
          onPress={() => navigation.navigate("Account")}
        />
      </MSection>
    );
  }

  const handleAdd = async (environment: RelayClientEnvironmentRecord) => {
    if (connectingId !== null) return;
    setConnectingId(environment.environmentId);
    const result = await controller.connectRelayEnvironment(environment);
    if (!mountedRef.current) return;
    setConnectingId(null);
    if (result._tag === "Success") {
      successHaptic();
      props.onConnected?.();
    } else {
      errorHaptic();
    }
  };

  const showErrorSection =
    error !== null && (view.kind === "error" || (view.kind === "list" && view.showDiscoveryError));

  return (
    <>
      {view.kind === "list" ? (
        <MSection header={PRODUCT} iconInset>
          {available.map((entry) => {
            const presentation = availableCloudEnvironmentPresentation(
              {
                isStatusPending: entry.availability === "checking",
                status: entry.status,
                statusError: entry.error,
                statusErrorTraceId: entry.traceId,
              },
              m,
            );
            const unsupported = presentation.connectionState === "unsupported";
            const tone = matterConnectMachineTone({
              availability: entry.availability,
              connectionState: presentation.connectionState,
            });
            const symbol =
              ENVIRONMENT_MACHINE_SYMBOLS[
                resolveEnvironmentMachineKind(
                  entry.status?.descriptor === undefined
                    ? null
                    : { environment: entry.status.descriptor },
                )
              ];
            const busy = connectingId === entry.environment.environmentId;
            return (
              <MRow
                key={entry.environment.environmentId}
                leading={<MachineTile tone={tone} symbol={symbol} />}
                title={entry.environment.label}
                subtitle={presentation.statusText}
                accessory={busy ? "spinner" : "none"}
                value={busy || unsupported ? null : gt`Add`}
                disabled={unsupported || connectingId !== null}
                onPress={unsupported ? undefined : () => void handleAdd(entry.environment)}
              />
            );
          })}
        </MSection>
      ) : view.kind === "loading" ? (
        <MSection header={PRODUCT}>
          <MRow title={gt`Loading linked cloud environments.`} accessory="spinner" />
        </MSection>
      ) : view.kind === "empty" ? (
        <MSection header={PRODUCT} footer={gt`Machines signed in to your account show up here.`}>
          <MRow
            action
            title={gt`Refresh`}
            accessory="none"
            onPress={() => void controller.refreshRelayEnvironments()}
          />
        </MSection>
      ) : null}
      {showErrorSection ? (
        <MSection header={view.kind === "list" ? undefined : PRODUCT} iconInset>
          <MRow
            leading={
              <MLeading>
                <MStatusDot tone="failed" />
              </MLeading>
            }
            title={gt`Could not load ${{ product: PRODUCT }} environments`}
            subtitle={error}
          />
          {errorTraceId ? (
            <MRow
              action
              title={gt`Copy Trace ID`}
              accessory="none"
              onPress={() => copyTextWithHaptic(errorTraceId, { target: "connection-trace-id" })}
            />
          ) : null}
          <MRow
            action
            title={gt`Try again`}
            accessory="none"
            onPress={() => void controller.refreshRelayEnvironments()}
          />
        </MSection>
      ) : null}
    </>
  );
}
