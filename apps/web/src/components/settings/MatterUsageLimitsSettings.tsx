import { withMatterAccountSwitchable } from "@t3tools/client-runtime/matter/delegation-settings";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { providerInstanceEntriesFor } from "../../providerInstances";
import {
  useEnvironmentProvidersIgnoringCheckedAt,
  type EnvironmentPresentation,
} from "../../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { MatterUsageMetersSetting } from "../sidebar/matter/MatterSidebarSettings";
import { Switch } from "../ui/switch";
import { MatterSwitchableAccounts } from "./MatterSwitchableAccounts";
import { ScopedSwitch } from "./ScopedSwitch";
import { useSettingsScope } from "./SettingsScopeContext";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { UsageProviderSettings } from "./UsageProviderSettings";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

/** Settings → Agents and accounts → Usage limits: everything about running out of usage. */
export function MatterUsageLimitsSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { scope, connectedEnvironments } = useSettingsScope();
  const isProjectScope = scope.kind === "project" || scope.kind === "checkout";
  return (
    <SettingsPageContainer>
      <SettingsSection id="usage-limits" title={gt`When a limit is reached`}>
        {!isProjectScope ? <AccountSwitchingRow /> : null}
        <SettingsRow
          serverScoped
          {...setting("auto-resume-limited-threads")}
          description={gt`Automatically resume threads when their usage limits reset. You can cancel auto-resume in each thread.`}
          settingKeys={["autoResumeLimitedThreads"]}
          control={
            <ScopedSwitch
              settingKeys={["autoResumeLimitedThreads"]}
              checked={settings.autoResumeLimitedThreads}
              onCheckedChange={(checked) =>
                updateSettings({ autoResumeLimitedThreads: Boolean(checked) })
              }
              aria-label={gt`Resume after usage limits`}
            />
          }
        />
        <SettingsRow
          serverScoped
          {...setting("snooze-limited-threads")}
          description={gt`Snooze threads until their usage limits reset. Enable auto-resume to continue the agent after the reset.`}
          settingKeys={["snoozeLimitedThreads"]}
          control={
            <ScopedSwitch
              settingKeys={["snoozeLimitedThreads"]}
              checked={settings.snoozeLimitedThreads}
              onCheckedChange={(checked) =>
                updateSettings({ snoozeLimitedThreads: Boolean(checked) })
              }
              aria-label={gt`Snooze until limits reset`}
            />
          }
        />
        <SettingsRow
          serverScoped
          {...setting("agent-usage-limits")}
          description={gt`Agents can read usage left and are warned when they delegate to a used-up account.`}
          settingKeys={["agentUsageLimitsVisible"]}
          control={
            <ScopedSwitch
              settingKeys={["agentUsageLimitsVisible"]}
              checked={settings.agentUsageLimitsVisible}
              onCheckedChange={(checked) =>
                updateSettings({ agentUsageLimitsVisible: Boolean(checked) })
              }
              aria-label={gt`Agents see usage limits`}
            />
          }
        />
      </SettingsSection>
      <SettingsSection id="usage-meters" title={gt`Meters`}>
        <MatterUsageMetersSetting />
        <SettingsRow
          {...setting("usage-limits-show-used")}
          description={
            <T>
              Fill usage limit bars from 0% to 100% used instead of draining the remaining
              allowance.
            </T>
          }
          resetAction={
            settings.usageLimitsShowUsed !== DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed ? (
              <SettingResetButton
                ariaLabel={gt`Reset usage limit bar direction to default`}
                onClick={() =>
                  updateSettings({
                    usageLimitsShowUsed: DEFAULT_UNIFIED_SETTINGS.usageLimitsShowUsed,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.usageLimitsShowUsed}
              onCheckedChange={(checked) =>
                updateSettings({ usageLimitsShowUsed: Boolean(checked) })
              }
              aria-label={gt`Show usage consumed`}
            />
          }
        />
      </SettingsSection>
      {connectedEnvironments.map((environment) => (
        <EnvironmentUsageProviders
          key={environment.environmentId}
          environment={environment}
          named={connectedEnvironments.length > 1}
        />
      ))}
    </SettingsPageContainer>
  );
}

function AccountSwitchingRow() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const { target, connectedEnvironments } = useSettingsScope();
  const providersByEnvironment = useEnvironmentProvidersIgnoringCheckedAt();
  const providers =
    (target ? providersByEnvironment.get(target.environmentId) : undefined) ??
    EMPTY_SERVER_PROVIDERS;
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const mixedAvailableAccounts = useScopedSettingsMixed(["fallbackToAvailableAccounts"]);
  const unavailable = connectedEnvironments.length === 0;
  return (
    <SettingsRow
      serverScoped
      settingKeys={["fallbackToAvailableAccounts"]}
      mixed={mixedAvailableAccounts}
      {...searchableSetting("fallback-available-accounts")}
      description={gt`When usage runs out, continue on another account with the same model, then another provider. New threads try the fallback model first.`}
      resetAction={
        settings.fallbackToAvailableAccounts ? (
          <SettingResetButton
            ariaLabel={gt`Reset switching to available accounts to default`}
            onClick={() => updateSettings({ fallbackToAvailableAccounts: false })}
          />
        ) : null
      }
      control={
        <Switch
          aria-label={gt`Switch to an account with usage left`}
          mixed={mixedAvailableAccounts}
          checked={mixedAvailableAccounts ? false : settings.fallbackToAvailableAccounts}
          onCheckedChange={(enabled) => updateSettings({ fallbackToAvailableAccounts: enabled })}
        />
      }
    >
      {settings.fallbackToAvailableAccounts && !mixedAvailableAccounts ? (
        <MatterSwitchableAccounts
          entries={entries}
          isTicked={(entry) => !settings.fallbackExcludedInstanceIds.includes(entry.instanceId)}
          disabled={unavailable}
          onToggle={(entry, ticked) =>
            updateSettings({
              fallbackExcludedInstanceIds: withMatterAccountSwitchable(
                settings.fallbackExcludedInstanceIds,
                entry.instanceId,
                ticked,
              ),
            })
          }
        />
      ) : null}
    </SettingsRow>
  );
}

function EnvironmentUsageProviders({
  environment,
  named,
}: {
  readonly environment: EnvironmentPresentation;
  readonly named: boolean;
}) {
  const settings = useEnvironmentSettings(environment.environmentId);
  const canManageProviders = useEnvironmentScope(
    environment.environmentId,
    AuthProvidersManageScope,
  );
  return (
    <UsageProviderSettings
      environmentId={environment.environmentId}
      environmentLabel={environment.label}
      named={named}
      sources={settings.usageLimitSources}
      readOnly={!canManageProviders}
    />
  );
}
