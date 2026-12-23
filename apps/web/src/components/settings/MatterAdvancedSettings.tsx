import { MatterRestoreDefaults } from "./MatterRestoreDefaults";
import { SettingsDestinations } from "./SettingsDestinations";
import { SettingsPageContainer } from "./settingsLayout";

/** Settings → Advanced: the pages most people never need, one row each. */
export function MatterAdvancedSettings() {
  return (
    <SettingsPageContainer>
      <SettingsDestinations
        described
        pages={["/settings/projects", "/settings/worktrees", "/settings/source-control"]}
      />
      <SettingsDestinations
        described
        pages={["/settings/secrets", "/settings/maintenance", "/settings/labs"]}
      />
      <MatterRestoreDefaults />
    </SettingsPageContainer>
  );
}
