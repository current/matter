import { useGT } from "gt-react";

import { DEFAULT_MATTER_SEND_TO_TOP, useMatterSendToTopSetting } from "../../matterSendToTop";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Matter: Settings → Chat → Composer row for "New messages scroll to top". */
export function MatterSendToTopSetting() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [enabled, setEnabled] = useMatterSendToTopSetting();
  return (
    <SettingsRow
      {...searchableSetting("matter-chat-send-to-top")}
      description={gt`A message you send moves to the top of the chat and the reply appears below it, without the chat scrolling as it grows.`}
      devicePreference
      resetAction={
        enabled !== DEFAULT_MATTER_SEND_TO_TOP ? (
          <SettingResetButton
            ariaLabel={gt`Reset new messages scroll to top to default`}
            onClick={() => setEnabled(DEFAULT_MATTER_SEND_TO_TOP)}
          />
        ) : null
      }
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(Boolean(checked))}
          aria-label={gt`New messages scroll to top`}
        />
      }
    />
  );
}
