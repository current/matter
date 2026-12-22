import { useGT, useMessages } from "gt-react";

import {
  DEFAULT_MATTER_STATUS_ROWS,
  MATTER_STATUS_ROWS_STYLES,
  useMatterStatusRowsSetting,
} from "../../matterStatusRows";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Settings → Appearance: how a chat shows the steps between two replies, per device. */
export function MatterStatusRowsSetting() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [style, setStyle] = useMatterStatusRowsSetting();
  const chosen = MATTER_STATUS_ROWS_STYLES.find((option) => option.id === style);
  return (
    <SettingsRow
      {...searchableSetting("matter-status-rows")}
      description={chosen ? m(chosen.caption) : null}
      devicePreference
      resetAction={
        style !== DEFAULT_MATTER_STATUS_ROWS ? (
          <SettingResetButton
            ariaLabel={gt`Reset status rows to default`}
            onClick={() => setStyle(DEFAULT_MATTER_STATUS_ROWS)}
          />
        ) : null
      }
      control={
        <MatterSegmented
          label={gt`Status rows`}
          value={style}
          options={MATTER_STATUS_ROWS_STYLES.map((option) => ({
            value: option.id,
            label: m(option.name),
          }))}
          onChange={setStyle}
        />
      }
    />
  );
}
