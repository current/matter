import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { resolvePastedPath } from "@t3tools/shared/path";
import { useGT } from "gt-react";

import { DraftInput } from "../ui/draft-input";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingResetButton, SettingsRow, SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import {
  useScopedSettings,
  useScopedSettingsMixed,
  useUpdateScopedSettings,
} from "./useScopedSettings";

/** Settings → Projects: where Add project looks and clones. */
export function MatterNewProjectsSettings() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();
  const mixedAddProjectBaseDirectory = useScopedSettingsMixed(["addProjectBaseDirectory"]);
  return (
    <SettingsSection id="new-projects" title={gt`New projects`}>
      <SettingsRow
        serverScoped
        settingKeys={["addProjectBaseDirectory"]}
        {...setting("add-project-starts-in")}
        description={gt`Leave empty to use "~/" when the Add Project browser opens.`}
        resetAction={
          settings.addProjectBaseDirectory !== DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory ? (
            <SettingResetButton
              ariaLabel={gt`Reset add project base directory to default`}
              onClick={() =>
                updateSettings({
                  addProjectBaseDirectory: DEFAULT_UNIFIED_SETTINGS.addProjectBaseDirectory,
                })
              }
            />
          ) : null
        }
        control={
          <DraftInput
            size="sm"
            className="w-full sm:w-72"
            dir="ltr"
            value={mixedAddProjectBaseDirectory ? "" : settings.addProjectBaseDirectory}
            onCommit={(next) => updateSettings({ addProjectBaseDirectory: next })}
            normalizeDraft={resolvePastedPath}
            placeholder={mixedAddProjectBaseDirectory ? gt`Mixed` : "~/"}
            spellCheck={false}
            aria-label={gt`Add project base directory`}
          />
        }
      />
      <SettingsRow
        serverScoped
        settingKeys={["ghqCloneLayout"]}
        {...setting("ghq-clone-layout")}
        description={gt`Clones go to github.com/owner/repo under the folder above, like ghq.`}
        resetAction={
          settings.ghqCloneLayout !== DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout ? (
            <SettingResetButton
              ariaLabel={gt`Reset clone into host folders to default`}
              onClick={() =>
                updateSettings({ ghqCloneLayout: DEFAULT_UNIFIED_SETTINGS.ghqCloneLayout })
              }
            />
          ) : null
        }
        control={
          <ScopedSwitch
            settingKeys={["ghqCloneLayout"]}
            checked={settings.ghqCloneLayout}
            onCheckedChange={(checked) => updateSettings({ ghqCloneLayout: Boolean(checked) })}
            aria-label={gt`Clone into host folders`}
          />
        }
      />
    </SettingsSection>
  );
}
