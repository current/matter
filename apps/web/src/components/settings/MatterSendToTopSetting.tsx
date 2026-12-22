import { DEFAULT_SEND_TO_TOP } from "@t3tools/client-runtime/matter/chat-scroll";
import { useGT } from "gt-react";

import { useScrollToNewMessagesSetting } from "../../scrollToNewMessages";
import { Switch } from "../ui/switch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

/** Matter: Settings → Chat → Composer row for "Scroll to new messages". */
export function MatterSendToTopSetting() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const [enabled, setEnabled] = useScrollToNewMessagesSetting();
  return (
    <SettingsRow
      {...searchableSetting("matter-chat-send-to-top")}
      description={gt`A message you send moves near the top of the chat and the reply appears below it. When off, the chat only follows if you are at the end.`}
      devicePreference
      resetAction={
        enabled !== DEFAULT_SEND_TO_TOP ? (
          <SettingResetButton
            ariaLabel={gt`Reset scroll to new messages to default`}
            onClick={() => setEnabled(DEFAULT_SEND_TO_TOP)}
          />
        ) : null
      }
      control={
        <Switch
          checked={enabled}
          onCheckedChange={(checked) => setEnabled(Boolean(checked))}
          aria-label={gt`Scroll to new messages`}
        />
      }
    />
  );
}
