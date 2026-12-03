import {
  AuthProvidersManageScope,
  isManagedDriverAllowed,
  type ServerProvider,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { ProviderIcon } from "../../../../../components/ProviderIcon";
import { useEnvironmentsWithScope } from "../../../../../state/session";
import { CLAUDE_DRIVER, claudeConfigDir } from "../../../../settings/claude-accounts";
import {
  useSettingsEnvironmentFilter,
  type SettingsTarget,
} from "../../../../settings/settings-environment-filter";
import type { MatterSettingsStackParamList } from "../MatterSettingsTab";
import { MNoteRow } from "../kit/MSettingsRows";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterSpace } from "../../ui/tokens";
import {
  canManageProvider,
  isClaudeConfigAccount,
  useMachineProviders,
  useProviderAccount,
} from "./useProviderAccount";

/** Every machine's provider accounts, as Passwords & Accounts lists accounts. */
export function ProvidersScreen() {
  const gt = useGT();
  useSettingsScopeMenu({ projects: false });
  const { selectedTargets } = useSettingsEnvironmentFilter();
  const permitted = useEnvironmentsWithScope(selectedTargets, AuthProvidersManageScope);
  if (selectedTargets.length === 0) {
    return (
      <MGroupedScreen>
        <MEmptyState
          symbol="desktopcomputer"
          title={gt("No Connected Machine")}
          description={gt("Connect a machine, or choose one in Applies To.")}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      {selectedTargets.map((environment) =>
        permitted.has(environment.environmentId) ? (
          <MachineProviders key={environment.environmentId} environment={environment} />
        ) : (
          <MSection key={environment.environmentId} header={environment.label}>
            <MNoteRow symbol="lock.fill">
              {gt(
                "This session can view {environment}''s providers but can't change their settings.",
                { environment: environment.label },
              )}
            </MNoteRow>
          </MSection>
        ),
      )}
    </MGroupedScreen>
  );
}

function MachineProviders(props: { readonly environment: SettingsTarget }) {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterSettingsStackParamList>();
  const { environment } = props;
  const providers = useMachineProviders(environment);
  const accounts = providers.filter(canManageProvider);
  const claudeAccounts = providers.filter(isClaudeConfigAccount);
  const canAddClaude = isManagedDriverAllowed(
    environment.serverConfig.managedPolicy,
    CLAUDE_DRIVER,
  );
  return (
    <MSection
      header={environment.label}
      iconInset
      footer={
        accounts.length === 0
          ? gt("Configure a provider with in-app sign-in in web or desktop Settings.")
          : undefined
      }
    >
      {accounts.map((provider) => (
        <ProviderRow
          key={provider.instanceId}
          environment={environment}
          provider={provider}
          onPress={() =>
            navigation.navigate("ProviderAccount", {
              environmentId: environment.environmentId,
              instanceId: provider.instanceId,
            })
          }
        />
      ))}
      {claudeAccounts.map((provider) => (
        <ClaudeAccountRow
          key={provider.instanceId}
          environment={environment}
          provider={provider}
          onPress={() =>
            navigation.navigate("ClaudeAccount", {
              environmentId: environment.environmentId,
              instanceId: provider.instanceId,
            })
          }
        />
      ))}
      {canAddClaude ? (
        <MRow
          title={gt("Add {provider} Account…", { provider: "Claude" })}
          action
          accessory="none"
          leading={<ProviderLeading driver={null} />}
          onPress={() =>
            navigation.navigate("ClaudeAccount", { environmentId: environment.environmentId })
          }
        />
      ) : null}
    </MSection>
  );
}

function ProviderRow(props: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
  readonly onPress: () => void;
}) {
  const account = useProviderAccount(props.environment, props.provider);
  return (
    <MRow
      title={account.name}
      subtitle={account.status}
      leading={<ProviderLeading driver={props.provider.driver} iconUrl={props.provider.iconUrl} />}
      accessory={account.pending ? "spinner" : "chevron"}
      onPress={props.onPress}
    />
  );
}

function ClaudeAccountRow(props: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { provider, environment } = props;
  const configDir = claudeConfigDir(
    environment.serverConfig.settings.providerInstances[provider.instanceId],
  );
  return (
    <MRow
      title={provider.displayName ?? "Claude"}
      subtitle={[claudeAccountStatus(gt, provider), configDir || gt("Default config folder")]
        .filter(Boolean)
        .join(" · ")}
      leading={<ProviderLeading driver={provider.driver} iconUrl={provider.iconUrl} />}
      onPress={props.onPress}
    />
  );
}

export function claudeAccountStatus(gt: ReturnType<typeof useGT>, provider: ServerProvider) {
  return !provider.enabled
    ? gt("Turned off")
    : provider.auth.status === "authenticated"
      ? gt("Signed in")
      : provider.auth.status === "unauthenticated"
        ? gt("Not signed in")
        : !provider.installed
          ? gt("Not installed")
          : null;
}

/** A provider's own mark in the icon tile's place, so rows line up with Settings' tiles. */
function ProviderLeading(props: { readonly driver: string | null; readonly iconUrl?: string }) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: MatterSpace.iconTile,
        height: MatterSpace.iconTile,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {props.driver === null ? null : (
        <ProviderIcon provider={props.driver} iconUrl={props.iconUrl} size={24} />
      )}
    </View>
  );
}
