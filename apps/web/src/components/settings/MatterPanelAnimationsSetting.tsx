import { DEFAULT_PANEL_ANIMATION_DURATION_MS } from "@t3tools/contracts/settings";
import { useGT } from "gt-react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  DEFAULT_MATTER_PANEL_ANIMATIONS,
  useMatterPanelAnimationsSetting,
} from "../../matterPanelAnimations";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Settings → Appearance → Layout → Advanced. A speed saved in upstream's slider still applies. */
export function MatterPanelAnimationsSetting() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [enabled, setEnabled] = useMatterPanelAnimationsSetting();
  const savedSpeed = useClientSettings((settings) => settings.panelAnimationDurationMs);

  return (
    <SettingsRow
      {...searchableSetting("matter-panel-animations")}
      description={gt`Slide the sidebar and panels when they open or close.`}
      devicePreference
      resetAction={
        enabled !== DEFAULT_MATTER_PANEL_ANIMATIONS ||
        savedSpeed !== DEFAULT_PANEL_ANIMATION_DURATION_MS ? (
          <SettingResetButton
            ariaLabel={gt`Reset animate panels to default`}
            onClick={() => {
              setEnabled(DEFAULT_MATTER_PANEL_ANIMATIONS);
              void updateClientSettings({
                panelAnimationDurationMs: DEFAULT_PANEL_ANIMATION_DURATION_MS,
              });
            }}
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
