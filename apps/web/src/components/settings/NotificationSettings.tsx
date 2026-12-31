import { DEFAULT_UNIFIED_SETTINGS } from "@t3tools/contracts/settings";
import { useGT, useMessages } from "gt-react";

import { useIslandHandlesThreadBanners } from "../../island/islandNotifications";
import { NOTIFICATION_MODE_LABELS } from "../../threadNotifications";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useNotificationMode } from "./useNotificationMode";

export function NotificationSettings() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
<<<<<<< refs/up/ours
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const islandHandlesBanners = useIslandHandlesThreadBanners();
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
||||||| refs/up/base
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const updateSettings = useUpdateScopedSettings();
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
=======
  const { mode, setMode, requesting, permissionMessage } = useNotificationMode();
>>>>>>> refs/up/theirs

  return (
    <SettingsRow
      {...searchableSetting("thread-notifications")}
      description={
        permissionMessage ??
        (hasDesktopNotifications(mode) && islandHandlesBanners
          ? gt`Matter Island shows these at the notch instead of a banner. The Dock badge still counts them.`
          : gt`Get notified when a thread finishes, fails, or needs you.`)
      }
      resetAction={
        mode !== DEFAULT_UNIFIED_SETTINGS.notificationMode ? (
          <SettingResetButton
            ariaLabel={gt`Reset thread notifications to default`}
            onClick={() =>
              updateSettings({ notificationMode: DEFAULT_UNIFIED_SETTINGS.notificationMode })
            }
          />
        ) : null
      }
      control={
        <Select
          value={mode}
          disabled={requesting}
          onValueChange={async (value) => {
            if (
              value !== "off" &&
              value !== "notifications" &&
              value !== "sound" &&
              value !== "notifications-and-sound"
            )
              return;
            await setMode(value);
          }}
        >
          <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={gt`Thread notifications`}>
            <SelectValue>{m(NOTIFICATION_MODE_LABELS[mode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup align="end" alignItemWithTrigger={false}>
            {Object.entries(NOTIFICATION_MODE_LABELS).map(([value, label]) => (
              <SelectItem key={value} hideIndicator value={value}>
                {m(label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      }
    />
  );
}
