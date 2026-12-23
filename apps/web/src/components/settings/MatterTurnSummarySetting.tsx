import { useGT } from "gt-react";

import { useMatterTurnSummarySetting } from "../../matterTurnSummary";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Matter: Settings → Chat row for the line under each finished turn. */
export function MatterTurnSummarySetting() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const { enabled, changed, setEnabled, reset } = useMatterTurnSummarySetting();
  return (
    <SettingsRow
      {...searchableSetting("matter-turn-summary")}
      description={gt`Show the files a finished turn changed and the tokens it used under its reply. Click the files to see that turn's diff.`}
      devicePreference
      resetAction={
        changed ? (
          <SettingResetButton
            ariaLabel={gt`Reset what changed after each turn to default`}
            onClick={reset}
          />
        ) : null
      }
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(Boolean(checked))}
          aria-label={gt`What changed after each turn`}
        />
      }
    />
  );
}
