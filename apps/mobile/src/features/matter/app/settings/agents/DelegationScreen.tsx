import { MATTER_DELEGATION_CAP_CHOICES } from "@t3tools/client-runtime/matter/delegation-settings";
import { useGT } from "gt-react-native";

import { useSettingsEnvironmentFilter } from "../../../../settings/settings-environment-filter";
import { MMenuRow, MNoteRow } from "../kit/MSettingsRows";
import { useMatterServerSettings } from "../kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { MRow, MSection } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import {
  MServerSwitchSection,
  NoSettingsTargets,
  ServerSettingsHeader,
} from "./ServerSettingsChrome";
import { AccountsSection } from "./AccountsSection";

/** The accounts agents spread delegated subagents across. Machine settings only, as on the Mac. */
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
      <MServerSwitchSection
        settings={settings}
        settingKey="mattrMultiProviderDelegation"
        title={gt`Multi-Provider Delegation`}
        description={gt`Spread parallel subagents across all signed-in subscriptions based on remaining usage.`}
      />
      {delegating === true ? (
        <>
          <AccountsSection
            settings={settings}
            settingKey="mattrDelegationExcludedInstanceIds"
            header={gt`Delegation Pool`}
            footer={gt`Agents never delegate to an unchecked account. You can still pick it by hand.`}
          />
          <MServerSwitchSection
            settings={settings}
            settingKey="mattrDelegationBalanceByPace"
            title={gt`Balance by Usage Pace`}
            description={gt`Prefer accounts that can spend the most usage per hour before their limits reset.`}
          />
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
