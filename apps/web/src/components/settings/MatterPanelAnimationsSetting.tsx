import { useGT } from "gt-react";

import {
  DEFAULT_MATTER_PANEL_ANIMATIONS,
  useMatterPanelAnimationsSetting,
} from "../../matterPanelAnimations";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Settings → Appearance → Layout → Advanced: honest on/off switch for sidebar and panel motion. */
export function MatterPanelAnimationsSetting() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [enabled, setEnabled] = useMatterPanelAnimationsSetting();

  return (
    <SettingsRow
      {...searchableSetting("matter-panel-animations")}
      description={gt`Slide panels and the sidebar when they open or close. Turn off for instant switches.`}
      devicePreference
      resetAction={
        enabled !== DEFAULT_MATTER_PANEL_ANIMATIONS ? (
          <SettingResetButton
            ariaLabel={gt`Reset animate panels to default`}
            onClick={() => setEnabled(DEFAULT_MATTER_PANEL_ANIMATIONS)}
          />
        ) : null
      }
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(Boolean(checked))}
          aria-label={gt`Animate panels`}
        />
      }
    />
  );
}
