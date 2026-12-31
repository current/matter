import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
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

function ScopedMatterClaudeSideAnswersSetting() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixed = useScopedSettingsMixed(["claudeSideAnswersEnabled"]);
  const enabled = settings.claudeSideAnswersEnabled;
  const defaultEnabled = DEFAULT_SERVER_SETTINGS.claudeSideAnswersEnabled;

  return (
    <SettingsRow
      serverScoped
      {...setting("matter-claude-side-answers")}
      settingKeys={["claudeSideAnswersEnabled"]}
      mixed={mixed}
      description={gt`Get a quick answer when you ask something while Claude is busy. This uses a little extra of your Claude plan, and a message that steers Claude can wait up to 3 seconds.`}
      resetAction={
        mixed || enabled !== defaultEnabled ? (
          <SettingResetButton
            ariaLabel={gt`Reset answer questions while Claude works to default`}
            onClick={() => updateSettings({ claudeSideAnswersEnabled: defaultEnabled })}
          />
        ) : null
      }
      control={
        <ScopedSwitch
          settingKeys={["claudeSideAnswersEnabled"]}
          checked={enabled}
          onCheckedChange={(checked) =>
            updateSettings({ claudeSideAnswersEnabled: Boolean(checked) })
          }
          aria-label={gt`Answer questions while Claude works`}
        />
      }
    />
  );
}

/** Settings → Threads → Text generation: machine-level switch for Claude side answers. */
export function MatterClaudeSideAnswersSetting() {
  const scope = useOptionalSettingsScope();
  if (scope === null || scope.scope.kind === "project" || scope.scope.kind === "checkout") {
    return null;
  }
  return <ScopedMatterClaudeSideAnswersSetting />;
}
