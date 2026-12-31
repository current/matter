import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { isManagedDriverAllowed } from "@t3tools/contracts/managedPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";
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
import { SettingsDestinations } from "../SettingsDestinations";
import { MLeading, MNoteRow } from "../kit/MSettingsRows";
import { MSymbol } from "../../ui/MSymbol";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { useMatterNavigation } from "../../navigation/matterRoutes";
import { MEmptyState } from "../../ui/MEmptyState";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MatterSpace, useMatterTint } from "../../ui/tokens";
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
        <SettingsDestinations pages={["UsageLimits", "Usage"]} />
        <MEmptyState
          symbol="desktopcomputer"
          title={gt`No Connected Machine`}
          description={gt`Connect a machine, or choose one in Applies To.`}
        />
      </MGroupedScreen>
    );
  }
  return (
    <MGroupedScreen>
      <SettingsDestinations pages={["UsageLimits", "Usage"]} />
      {selectedTargets.map((environment) =>
        permitted.has(environment.environmentId) ? (
          <MachineProviders key={environment.environmentId} environment={environment} />
        ) : (
          <MSection key={environment.environmentId} header={environment.label}>
            <MNoteRow symbol="lock.fill">
              {gt`This session can view ${{ environment: environment.label }}'s providers but can't change their settings.`}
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
  // Providers set up on the machine itself (a CLI's own login) still belong in the list, as Usage
  // and the model picker show them.
  const machineOnly = providers.filter(
    (provider) => !canManageProvider(provider) && !isClaudeConfigAccount(provider),
  );
  // Turned-off providers follow the ones in use.
  const ordered = [
    ...providers.filter((provider) => provider.enabled),
    ...providers.filter((provider) => !provider.enabled),
  ];
  const canAddClaude = isManagedDriverAllowed(
    environment.serverConfig.managedPolicy,
    CLAUDE_DRIVER,
  );
  const tint = useMatterTint();
  return (
    <>
      <MSection
        header={environment.label}
        iconInset
        footer={
          machineOnly.length > 0
            ? gt`Providers without in-app sign-in are set up on the machine, in its terminal or Matter's desktop Settings.`
            : accounts.length === 0
              ? gt`Configure a provider with in-app sign-in in web or desktop Settings.`
              : undefined
        }
      >
        {ordered.map((provider) =>
          canManageProvider(provider) ? (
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
          ) : isClaudeConfigAccount(provider) ? (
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
          ) : (
            <MRow
              key={provider.instanceId}
              title={provider.displayName ?? provider.driver}
              subtitle={machineProviderStatus(gt, provider)}
              leading={<ProviderLeading driver={provider.driver} iconUrl={provider.iconUrl} />}
            />
          ),
        )}
      </MSection>
      {canAddClaude ? (
        <MSection>
          <MRow
            title={gt`Add ${{ provider: "Claude" }} Account…`}
            action
            accessory="none"
            leading={
              <MLeading>
                <MSymbol name="plus" size={20} tintColor={tint} />
              </MLeading>
            }
            onPress={() =>
              navigation.navigate("ClaudeAccount", { environmentId: environment.environmentId })
            }
          />
        </MSection>
      ) : null}
    </>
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
      // Accounts in their own folders are told apart by it; the default one by who is signed in.
      subtitle={[claudeAccountStatus(gt, provider), configDir || provider.auth.email || null]
        .filter(Boolean)
        .join(" · ")}
      leading={<ProviderLeading driver={provider.driver} iconUrl={provider.iconUrl} />}
      onPress={props.onPress}
    />
  );
}

export function claudeAccountStatus(gt: ReturnType<typeof useGT>, provider: ServerProvider) {
  return !provider.enabled
    ? gt`Turned off`
    : provider.auth.status === "authenticated"
      ? gt`Signed in`
      : provider.auth.status === "unauthenticated"
        ? gt`Not signed in`
        : !provider.installed
          ? gt`Not installed`
          : null;
}

function machineProviderStatus(gt: ReturnType<typeof useGT>, provider: ServerProvider) {
  const status = claudeAccountStatus(gt, provider);
  const account = provider.auth.email ?? provider.auth.label;
  return provider.enabled && provider.auth.status === "authenticated" && account
    ? `${status} · ${account}`
    : (status ?? undefined);
}

/** A provider's own mark in the icon tile's place, so rows line up with Settings' tiles. */
export function ProviderLeading(props: {
  readonly driver: string | null;
  readonly iconUrl?: string;
}) {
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
