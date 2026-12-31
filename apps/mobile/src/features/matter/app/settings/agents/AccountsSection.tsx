import {
  isInMatterDelegationPool,
  isPayPerUseProvider,
  matterDelegationPoolPatch,
  matterSwitchableAccounts,
  withMatterAccountSwitchable,
} from "@t3tools/client-runtime/matter/delegation-settings";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useGT } from "gt-react-native";

import { MSection } from "../../ui/MList";
import { MChecklistRow, MNoteRow } from "../kit/MSettingsRows";
import type { MatterServerSettings } from "../kit/useMatterServerSettings";
import { ProviderLeading } from "./ProvidersScreen";
import { useMachineProviders } from "./useProviderAccount";

type ExclusionKey = "fallbackExcludedInstanceIds" | "mattrDelegationExcludedInstanceIds";

/**
 * One machine's accounts with a checkmark on each that work may move onto. Instance ids belong
 * to their machine, so with several machines in scope the list waits for one to be chosen.
 */
export function AccountsSection(props: {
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
