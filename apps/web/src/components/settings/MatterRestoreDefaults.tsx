import { T, useGT } from "gt-react";

import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "./settingsLayout";
import { useSettingsRestore } from "./SettingsPanels";
import { useSearchableSetting } from "./settingsSearch";

/** Settings → Advanced: puts back everything this device keeps; machines are left alone. */
export function MatterRestoreDefaults() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const { changedSettingLabels, restoreDefaults } = useSettingsRestore();
  const unchanged = changedSettingLabels.length === 0;
  return (
    <SettingsSection title={gt`Restore defaults`} hideTitle>
      <SettingsRow
        {...setting("matter-restore-defaults")}
        description={
          unchanged
            ? gt`Everything on this device is at its default.`
            : gt`Resets what you changed on this device. Your machines, accounts and chats stay as they are.`
        }
        control={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={unchanged}
            onClick={() => void restoreDefaults()}
          >
            <T>Restore…</T>
          </Button>
        }
      />
    </SettingsSection>
  );
}
