import { useGT, useMessages } from "gt-react";

import {
  DEFAULT_MATTER_ACCOUNT_MARK,
  MATTER_ACCOUNT_MARKS,
  useMatterAccountMarkSetting,
} from "../../matterAccountMark";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Settings → Appearance: how the model picker tells apart accounts of one provider, per device. */
export function MatterAccountMarkSetting() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [mark, setMark] = useMatterAccountMarkSetting();
  const chosen = MATTER_ACCOUNT_MARKS.find((option) => option.id === mark);
  return (
    <SettingsRow
      {...searchableSetting("matter-account-mark")}
      description={
        <>
          {gt`How the model picker shows which account you're on when a provider has more than one.`}{" "}
          {chosen ? m(chosen.caption) : null}
        </>
      }
      devicePreference
      resetAction={
        mark !== DEFAULT_MATTER_ACCOUNT_MARK ? (
          <SettingResetButton
            ariaLabel={gt`Reset account mark to default`}
            onClick={() => setMark(DEFAULT_MATTER_ACCOUNT_MARK)}
          />
        ) : null
      }
      control={
        <MatterSegmented
          label={gt`Account mark`}
          value={mark}
          options={MATTER_ACCOUNT_MARKS.map((option) => ({
            value: option.id,
            label: m(option.name),
          }))}
          onChange={setMark}
        />
      }
    />
  );
}
