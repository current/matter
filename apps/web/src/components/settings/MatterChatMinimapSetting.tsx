import { useGT, useMessages } from "gt-react";

import {
  DEFAULT_MATTER_CHAT_MINIMAP,
  MATTER_CHAT_MINIMAP_MODES,
  useMatterChatMinimapSetting,
} from "../../matterChatMinimap";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Settings → Appearance: when the turn ticks down the left edge of a chat show, per device. */
export function MatterChatMinimapSetting() {
  const gt = useGT();
  const m = useMessages();
  const searchableSetting = useSearchableSetting();
  const [mode, setMode] = useMatterChatMinimapSetting();
  const chosen = MATTER_CHAT_MINIMAP_MODES.find((option) => option.id === mode);
  return (
    <SettingsRow
      {...searchableSetting("matter-chat-minimap")}
      description={
        <>
          {gt`The marks down the left edge of a chat, one per message you sent. Hover one to preview it.`}{" "}
          {chosen ? m(chosen.caption) : null}
        </>
      }
      devicePreference
      resetAction={
        mode !== DEFAULT_MATTER_CHAT_MINIMAP ? (
          <SettingResetButton
            ariaLabel={gt`Reset chat minimap to default`}
            onClick={() => setMode(DEFAULT_MATTER_CHAT_MINIMAP)}
          />
        ) : null
      }
      control={
        <MatterSegmented
          label={gt`Chat minimap`}
          value={mode}
          options={MATTER_CHAT_MINIMAP_MODES.map((option) => ({
            value: option.id,
            label: m(option.name),
          }))}
          onChange={setMode}
        />
      }
    />
  );
}
