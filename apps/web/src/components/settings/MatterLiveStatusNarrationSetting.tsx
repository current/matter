import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { ScopedSwitch } from "./ScopedSwitch";
import { useSearchableSetting } from "./settingsSearch";
import { useOptionalSettingsScope } from "./SettingsScopeContext";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

function ScopedMatterLiveStatusNarrationSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["matterLiveStatusNarrationEnabled"]);
  const enabled = settings.matterLiveStatusNarrationEnabled;
  const defaultEnabled = DEFAULT_SERVER_SETTINGS.matterLiveStatusNarrationEnabled;

  return (
    <SettingsRow
      serverScoped
      {...setting("matter-live-status-narration")}
      settingKeys={["matterLiveStatusNarrationEnabled"]}
      mixed={mixed}
      description={gt`Summarize what a running agent is trying to do when it has no reasoning heading or plan step yet. Uses one tiny fast-model request after 6 seconds on an eligible non-excluded account, at most once every 20 seconds and capped daily.`}
      resetAction={
        mixed || enabled !== defaultEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset AI live status narration to default`}
            onClick={() => updateSettings({ matterLiveStatusNarrationEnabled: defaultEnabled })}
          />
        ) : null
      }
      control={
        <ScopedSwitch
          settingKeys={["matterLiveStatusNarrationEnabled"]}
          checked={enabled}
          onCheckedChange={(checked) =>
            updateSettings({ matterLiveStatusNarrationEnabled: Boolean(checked) })
          }
          aria-label={gt`AI live status narration`}
        />
      }
    />
  );
}

/** Settings → Appearance: opt-in server-side Tier 2 intent narration for active threads. */
export function MatterLiveStatusNarrationSetting() {
  const scope = useOptionalSettingsScope();
  if (scope === null || scope.scope.kind === "project" || scope.scope.kind === "checkout") {
    return null;
  }
  return <ScopedMatterLiveStatusNarrationSetting />;
}
