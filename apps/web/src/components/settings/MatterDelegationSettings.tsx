import {
  isMatterDelegationAccountAllowed,
  withMatterDelegationAccountAllowed,
} from "@t3tools/client-runtime/matter/delegation-settings";
import { DEFAULT_SERVER_SETTINGS, MAX_MATTER_DELEGATION_PER_ACCOUNT } from "@t3tools/contracts";
import { useGT } from "gt-react";

import type { ProviderInstanceEntry } from "../../providerInstances";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { MatterSwitchableAccounts } from "./MatterSwitchableAccounts";
import { useSearchableSetting } from "./settingsSearch";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

/** Matter: whether agents spread parallel subagents across every signed-in subscription. */
export function MatterDelegationSettings({
  entries,
  disabled,
}: {
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { scope } = useSettingsScope();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["mattrMultiProviderDelegation"]);
  const paceMixed = useScopedSettingsMixed(["mattrDelegationBalanceByPace"]);
  const capMixed = useScopedSettingsMixed(["mattrDelegationMaxPerAccount"]);
  if (scope.kind === "project" || scope.kind === "checkout") return null;
  const enabled = settings.mattrMultiProviderDelegation;
  const defaultEnabled = DEFAULT_SERVER_SETTINGS.mattrMultiProviderDelegation;
  const byPace = settings.mattrDelegationBalanceByPace;
  const defaultByPace = DEFAULT_SERVER_SETTINGS.mattrDelegationBalanceByPace;
  const cap = settings.mattrDelegationMaxPerAccount;
  const defaultCap = DEFAULT_SERVER_SETTINGS.mattrDelegationMaxPerAccount;
  const capLabel = (value: number) => (value === 0 ? gt`No limit` : String(value));
  return (
    <>
      <SettingsRow
        serverScoped
        settingKeys={[
          "mattrMultiProviderDelegation",
          "mattrDelegationBalanceByPace",
          "mattrDelegationMaxPerAccount",
        ]}
        mixed={mixed}
        {...searchableSetting("matter-multi-provider-delegation")}
        description={gt`Spread parallel subagents across all signed-in subscriptions based on remaining usage.`}
        resetAction={
          enabled !== defaultEnabled ? (
            <SettingResetButton
              ariaLabel={gt`Reset multi-provider delegation to default`}
              onClick={() => updateSettings({ mattrMultiProviderDelegation: defaultEnabled })}
            />
          ) : null
        }
        control={
          <Switch
            aria-label={gt`Multi-provider delegation`}
            mixed={mixed}
            checked={mixed ? false : enabled}
            onCheckedChange={(next) => updateSettings({ mattrMultiProviderDelegation: next })}
          />
        }
      >
        {enabled && !mixed ? (
          <>
            <MatterSwitchableAccounts
              entries={entries}
              excludedInstanceIds={settings.mattrDelegationExcludedInstanceIds}
              disabled={disabled}
              legend={gt`Delegation pool`}
              isChecked={(entry) =>
                entry.snapshot !== undefined
                  ? isMatterDelegationAccountAllowed(settings, entry.snapshot)
                  : !settings.mattrDelegationExcludedInstanceIds.includes(entry.instanceId)
              }
              onToggleEntry={(entry, allowed) => {
                if (entry.snapshot !== undefined) {
                  updateSettings(
                    withMatterDelegationAccountAllowed(settings, entry.snapshot, allowed),
                  );
                } else {
                  const ids = settings.mattrDelegationExcludedInstanceIds.filter(
                    (id) => id !== entry.instanceId,
                  );
                  updateSettings({
                    mattrDelegationExcludedInstanceIds: allowed ? ids : [...ids, entry.instanceId],
                  });
                }
              }}
              onChange={(ids) => updateSettings({ mattrDelegationExcludedInstanceIds: ids })}
            />
            {/* -mt-2 cancels the pool's bottom margin so the two rails read as one. */}
            <div className="-mt-2 mb-2 border-l-2 border-border/60 ps-3 pt-1">
              <div className="flex items-start justify-between gap-3 border-t border-border/40 pt-2">
                <span className={disabled ? "min-w-0 opacity-64" : "min-w-0"}>
                  <span className="flex items-center gap-1 text-sm text-foreground">
                    {gt`Balance by usage pace`}
                    {byPace !== defaultByPace && !paceMixed ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset balance by usage pace to default`}
                        onClick={() =>
                          updateSettings({ mattrDelegationBalanceByPace: defaultByPace })
                        }
                      />
                    ) : null}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {gt`Prefer accounts that can spend the most usage per hour before their limits reset.`}
                  </span>
                </span>
                <Switch
                  size="sm"
                  aria-label={gt`Balance by usage pace`}
                  mixed={paceMixed}
                  checked={paceMixed ? false : byPace}
                  disabled={disabled}
                  onCheckedChange={(next) => updateSettings({ mattrDelegationBalanceByPace: next })}
                />
              </div>
              <div className="mt-2 flex items-start justify-between gap-3 border-t border-border/40 pt-2">
                <span className={disabled ? "min-w-0 opacity-64" : "min-w-0"}>
                  <span className="flex items-center gap-1 text-sm text-foreground">
                    {gt`Subagents per account`}
                    {cap !== defaultCap && !capMixed ? (
                      <SettingResetButton
                        ariaLabel={gt`Reset subagents per account to default`}
                        onClick={() => updateSettings({ mattrDelegationMaxPerAccount: defaultCap })}
                      />
                    ) : null}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {gt`How many run at once on each account. More wait in a queue.`}
                  </span>
                </span>
                <Select
                  value={capMixed ? null : String(cap)}
                  disabled={disabled}
                  onValueChange={(value) => {
                    const next = Number(value);
                    if (Number.isInteger(next))
                      updateSettings({ mattrDelegationMaxPerAccount: next });
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    className="w-28 shrink-0"
                    aria-label={gt`Subagents per account`}
                  >
                    <SelectValue>{capMixed ? gt`Mixed` : capLabel(cap)}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {Array.from({ length: MAX_MATTER_DELEGATION_PER_ACCOUNT }, (_, index) => (
                      <SelectItem key={index + 1} value={String(index + 1)}>
                        {String(index + 1)}
                      </SelectItem>
                    ))}
                    <SelectItem value="0">{gt`No limit`}</SelectItem>
                  </SelectPopup>
                </Select>
              </div>
            </div>
          </>
        ) : null}
      </SettingsRow>
    </>
  );
}

export function MatterDecisionInboxSetting({ disabled }: { disabled: boolean }) {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const proseMixed = useScopedSettingsMixed(["decisionInboxProseExtractionEnabled"]);
  const mixed = useScopedSettingsMixed(["decisionInboxEnabled"]);
  const enabled = !mixed && settings.decisionInboxEnabled;
  return (
    <>
      <SettingsRow
        serverScoped
        settingKeys={["decisionInboxEnabled"]}
        mixed={mixed}
        {...searchableSetting("matter-decision-inbox")}
        description={gt`Open questions and reviews in Needs you instead of filtering waiting threads.`}
        control={
          <Switch
            disabled={disabled}
            aria-label={gt`Decision inbox`}
            mixed={mixed}
            checked={enabled}
            onCheckedChange={(next) => updateSettings({ decisionInboxEnabled: next })}
          />
        }
        resetAction={
          !disabled && (mixed || enabled) ? (
            <SettingResetButton
              ariaLabel={gt`Reset decision inbox to default`}
              onClick={() => updateSettings({ decisionInboxEnabled: false })}
            />
          ) : null
        }
      />
      {enabled ? (
        <SettingsRow
          serverScoped
          settingKeys={["decisionInboxProseExtractionEnabled"]}
          mixed={proseMixed}
          title={gt`Find questions in completed replies`}
          description={gt`Find questions in new completed replies for Needs you. Sends short passages to an eligible Claude or Codex account, which may differ from the thread’s account. Up to 30 calls per host per day.`}
          control={
            <Switch
              disabled={disabled}
              aria-label={gt`Find questions in completed replies`}
              mixed={proseMixed}
              checked={!proseMixed && settings.decisionInboxProseExtractionEnabled}
              onCheckedChange={(next) =>
                updateSettings({ decisionInboxProseExtractionEnabled: next })
              }
            />
          }
          resetAction={
            !disabled && (proseMixed || settings.decisionInboxProseExtractionEnabled) ? (
              <SettingResetButton
                ariaLabel={gt`Reset question extraction to default`}
                onClick={() => updateSettings({ decisionInboxProseExtractionEnabled: false })}
              />
            ) : null
          }
        />
      ) : null}
    </>
  );
}
