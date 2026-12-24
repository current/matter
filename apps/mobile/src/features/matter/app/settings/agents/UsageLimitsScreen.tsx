import { useAtomValue } from "@effect/atom-react";
import { supportsSharedSettingsSync } from "@t3tools/client-runtime/state/shared-settings";
import { useGT } from "gt-react-native";

import { usageLimitsShowUsedAtom } from "../../../../../state/preferences";
import { MSection, MSwitchRow } from "../../ui/MList";
import { MGroupedScreen } from "../../ui/MScreen";
import { useDevicePreferences } from "../appearance/useDevicePreferences";
import { useMatterServerSettings } from "../kit/useMatterServerSettings";
import { useSettingsScopeMenu } from "../kit/useSettingsScopeMenu";
import { AccountsSection } from "./AccountsSection";
import {
  MServerSwitchSection,
  NoSettingsTargets,
  ServerSettingsHeader,
} from "./ServerSettingsChrome";

/** What happens when an account runs out, and how the meters read. */
export function UsageLimitsScreen() {
  const gt = useGT();
  useSettingsScopeMenu({ projects: false });
  const settings = useMatterServerSettings([]);
  const { save } = useDevicePreferences();
  const showUsed = useAtomValue(usageLimitsShowUsedAtom);
  const reachable = settings.targets.length > 0 && settings.reference !== null;
  // Older machines can't store what happens to a chat at its limit.
  const synced = settings.targets.some((target) => supportsSharedSettingsSync(target.environment));
  return (
    <MGroupedScreen>
      {reachable ? (
        <>
          <ServerSettingsHeader settings={settings} />
          <MServerSwitchSection
            header={gt`When a Limit Is Reached`}
            settings={settings}
            settingKey="fallbackToAvailableAccounts"
            title={gt`Switch to an Account with Usage Left`}
            description={gt`When usage runs out, continue on another account with the same model, then another provider. New threads try the fallback model first.`}
          />
          {synced ? (
            <MServerSwitchSection
              settings={settings}
              settingKey="autoResumeLimitedThreads"
              title={gt`Resume After Usage Limits`}
              description={gt`Automatically resume threads when their usage limits reset. You can cancel auto-resume in each thread.`}
            />
          ) : null}
          {synced ? (
            <MServerSwitchSection
              settings={settings}
              settingKey="snoozeLimitedThreads"
              title={gt`Snooze Until Limits Reset`}
              description={gt`Snooze threads until their usage limits reset. Enable auto-resume to continue the agent after the reset.`}
            />
          ) : null}
          <MServerSwitchSection
            settings={settings}
            settingKey="agentUsageLimitsVisible"
            title={gt`Agents See Usage Limits`}
            description={gt`Agents can read usage left and are warned when they delegate to a used-up account.`}
          />
          {settings.uniform("fallbackToAvailableAccounts") === true ? (
            <AccountsSection
              settings={settings}
              settingKey="fallbackExcludedInstanceIds"
              header={gt`Can Be Switched To`}
              footer={gt`Work never switches onto an unchecked account. You can still pick it by hand.`}
            />
          ) : null}
        </>
      ) : null}
      <MSection
        header={gt`Meters`}
        footer={gt`Fill usage limit bars from 0% to 100% used instead of draining the remaining allowance.`}
      >
        <MSwitchRow
          title={gt`Show Usage Consumed`}
          disabled={showUsed === null}
          value={showUsed === true}
          onValueChange={(value) => save({ usageLimitsShowUsed: value })}
        />
      </MSection>
      {reachable ? null : <NoSettingsTargets projectSelected={settings.projectSelected} />}
    </MGroupedScreen>
  );
}
