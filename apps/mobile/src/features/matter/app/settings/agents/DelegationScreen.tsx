import {
  MATTER_DELEGATION_CAP_CHOICES,
  isInMatterDelegationPool,
  isPayPerUseProvider,
  matterDelegationPoolPatch,
  matterSwitchableAccounts,
  withMatterAccountSwitchable,
} from "@t3tools/client-runtime/matter/delegation-settings";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ServerProvider } from "@t3tools/contracts";
import { useGT } from "gt-react-native";

import { useSettingsEnvironmentFilter } from "../../../../settings/settings-environment-filter";
import { MChecklistRow, MMenuRow, MNoteRow } from "../kit/MSettingsRows";
import { useMatterServerSettings, type MatterServerSettings } from "../kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { MServerSwitchRow, NoSettingsTargets, ServerSettingsHeader } from "./ServerSettingsChrome";
import { ProviderLeading } from "./ProvidersScreen";
import { useMachineProviders } from "./useProviderAccount";

type ExclusionKey = "fallbackExcludedInstanceIds" | "mattrDelegationExcludedInstanceIds";

/**
 * Which accounts work may move onto: account switching when usage runs out, and the accounts
 * agents spread delegated subagents across. Machine settings only, as on the desktop.
 */
export function DelegationScreen() {
  const gt = useGT();
  useSettingsScopeMenu({ projects: false });
  const settings = useMatterServerSettings([]);
  const { selectProject } = useSettingsEnvironmentFilter();
  if (settings.projectSelected) {
    return (
      <MGroupedScreen>
        <MSection
          footer={gt`Account switching and delegation apply to whole machines, not projects.`}
        >
          <MRow
            title={gt`Show Machine Settings`}
            action
            accessory="none"
            onPress={() => selectProject(null)}
          />
        </MSection>
      </MGroupedScreen>
    );
  }
  if (settings.targets.length === 0 || settings.reference === null) {
    return (
      <MGroupedScreen>
        <NoSettingsTargets projectSelected={false} />
      </MGroupedScreen>
    );
  }
  const switching = settings.uniform("fallbackToAvailableAccounts");
  const delegating = settings.uniform("mattrMultiProviderDelegation");
  return (
    <MGroupedScreen>
      <ServerSettingsHeader settings={settings} />
      {!settings.canWrite ? (
        <MSection>
          <MNoteRow symbol="lock.fill">
            {gt`This session can view these settings but can't change them.`}
          </MNoteRow>
        </MSection>
      ) : null}
      <MSection
        header={gt`Account Switching`}
        footer={settings.managedSubtitle(
          "fallbackToAvailableAccounts",
          gt`When usage runs out, continue on another account with the same model, then another provider. New chats try the fallback model first.`,
        )}
      >
        <MServerSwitchRow
          settings={settings}
          settingKey="fallbackToAvailableAccounts"
          title={gt`Switch to an Account with Usage Left`}
        />
      </MSection>
      {switching === true ? (
        <AccountsSection
          settings={settings}
          settingKey="fallbackExcludedInstanceIds"
          header={gt`Can Be Switched To`}
          footer={gt`Work never switches onto an unchecked account. You can still pick it by hand.`}
        />
      ) : null}
      <MSection
        header={gt`Delegation`}
        footer={settings.managedSubtitle(
          "mattrMultiProviderDelegation",
          gt`Spread parallel subagents across all signed-in subscriptions based on remaining usage.`,
        )}
      >
        <MServerSwitchRow
          settings={settings}
          settingKey="mattrMultiProviderDelegation"
          title={gt`Multi-Provider Delegation`}
        />
      </MSection>
      {delegating === true ? (
        <>
          <AccountsSection
            settings={settings}
            settingKey="mattrDelegationExcludedInstanceIds"
            header={gt`Delegation Pool`}
            footer={gt`Agents never delegate to an unchecked account. You can still pick it by hand.`}
          />
          <MSection
            footer={settings.managedSubtitle(
              "mattrDelegationBalanceByPace",
              gt`Prefer accounts that can spend the most usage per hour before their limits reset.`,
            )}
          >
            <MServerSwitchRow
              settings={settings}
              settingKey="mattrDelegationBalanceByPace"
              title={gt`Balance by Usage Pace`}
            />
          </MSection>
          <MSection
            footer={settings.managedSubtitle(
              "mattrDelegationMaxPerAccount",
              gt`How many run at once on each account. More wait in a queue.`,
            )}
          >
            <MMenuRow
              title={gt`Subagents per Account`}
              choices={MATTER_DELEGATION_CAP_CHOICES.map((value) => ({
                value,
                label: value === 0 ? gt`No Limit` : String(value),
              }))}
              selected={settings.uniform("mattrDelegationMaxPerAccount") ?? undefined}
              disabled={settings.disabledFor("mattrDelegationMaxPerAccount")}
              onSelect={(value) => settings.write({ mattrDelegationMaxPerAccount: value })}
            />
          </MSection>
        </>
      ) : null}
    </MGroupedScreen>
  );
}

/**
 * One machine's accounts with a checkmark on each that work may move onto. Instance ids belong
 * to their machine, so with several machines in scope the list waits for one to be chosen.
 */
function AccountsSection(props: {
  readonly settings: MatterServerSettings;
  readonly settingKey: ExclusionKey;
  readonly header: string;
  readonly footer: string;
}) {
  const gt = useGT();
  const { settings, settingKey } = props;
  const target = settings.reference;
  const machine = settings.targets.length === 1 ? (target?.environment ?? undefined) : undefined;
  const providers = useMachineProviders(machine);
  if (target === null) return null;
  if (machine === undefined) {
    return (
      <MSection header={props.header}>
        <MNoteRow symbol="desktopcomputer">
          {gt`Choose one machine in Applies To to pick its accounts.`}
        </MNoteRow>
      </MSection>
    );
  }
  const accounts = matterSwitchableAccounts(providers, target.settings);
  if (accounts.length === 0) return null;
  const excluded = target.settings[settingKey];
  const disabled = settings.disabledFor(settingKey);
  const pool = settingKey === "mattrDelegationExcludedInstanceIds";
  return (
    <MSection
      header={props.header}
      iconInset
      footer={settings.managedSubtitle(settingKey, props.footer)}
    >
      {accounts.map((provider) => (
        <MChecklistRow
          key={provider.instanceId}
          title={resolveProviderInstanceDisplayName(provider)}
          subtitle={accountDetail(gt, provider)}
          leading={<ProviderLeading driver={provider.driver} iconUrl={provider.iconUrl} />}
          checked={
            pool
              ? isInMatterDelegationPool(target.settings, provider)
              : !excluded.includes(provider.instanceId)
          }
          disabled={disabled}
          onToggle={(checked) =>
            settings.write(
              pool
                ? matterDelegationPoolPatch(target.settings, provider, checked)
                : {
                    [settingKey]: withMatterAccountSwitchable(
                      excluded,
                      provider.instanceId,
                      checked,
                    ),
                  },
            )
          }
        />
      ))}
    </MSection>
  );
}

/** Why an account can't take work right now, else who it is signed in as. */
function accountDetail(gt: ReturnType<typeof useGT>, provider: ServerProvider) {
  if (!provider.installed) return gt`Not installed`;
  if (provider.auth.status === "unauthenticated") return gt`Not signed in`;
  const account = provider.auth.email ?? provider.auth.label;
  if (!isPayPerUseProvider(provider)) return account;
  return account === undefined ? gt`Pay-per-use` : gt`${{ account }} · Pay-per-use`;
}
