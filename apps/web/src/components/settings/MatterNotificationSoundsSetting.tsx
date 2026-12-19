import { Volume2Icon } from "lucide-react";
import { useGT, useMessages } from "gt-react";

import {
  DEFAULT_MATTER_NOTIFICATION_SOUNDS,
  MATTER_COMPLETION_SOUND_IDS,
  MATTER_COMPLETION_SOUND_LABELS,
  isMatterCompletionSoundId,
  type MatterCompletionSoundId,
  useMatterNotificationSounds,
} from "../../matterNotificationSounds";
import { hasNotificationSound, previewNotificationSound } from "../../threadNotifications";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings } from "./useScopedSettings";

function SoundPickerControl(props: {
  readonly ariaLabel: string;
  readonly previewLabel: string;
  readonly value: MatterCompletionSoundId;
  readonly onChange: (next: MatterCompletionSoundId) => void;
}) {
  const m = useMessages();
  return (
    <div className="flex items-center gap-1.5">
      <Button
        variant="ghost-muted"
        size="icon-xs"
        disabled={props.value === "off"}
        aria-label={props.previewLabel}
        onClick={() => {
          void previewNotificationSound(props.value);
        }}
      >
        <Volume2Icon />
      </Button>
      <Select
        value={props.value}
        onValueChange={(value) => {
          if (!isMatterCompletionSoundId(value)) return;
          props.onChange(value);
          if (value !== "off") {
            void previewNotificationSound(value);
          }
        }}
      >
        <SelectTrigger size="sm" className="w-32" aria-label={props.ariaLabel}>
          <SelectValue>{m(MATTER_COMPLETION_SOUND_LABELS[props.value])}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          {MATTER_COMPLETION_SOUND_IDS.map((soundId) => (
            <SelectItem key={soundId} hideIndicator value={soundId}>
              {m(MATTER_COMPLETION_SOUND_LABELS[soundId])}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

/** Settings → General → Notifications: choose and preview Agent and Subagent completion sounds. */
export function MatterNotificationSoundsSetting() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const mode = useScopedSettings((settings) => settings.notificationMode);
  const [sounds, setSounds] = useMatterNotificationSounds();
  const soundEnabled = hasNotificationSound(mode);

  return (
    <>
      <SettingsRow
        {...searchableSetting("agent-completion-sound")}
        devicePreference
        description={
          soundEnabled
            ? gt`Sound played when a main agent task finishes.`
            : gt`Sound played when a main agent task finishes. Enable sound in Thread notifications above to hear it automatically.`
        }
        resetAction={
          sounds.agentComplete !== DEFAULT_MATTER_NOTIFICATION_SOUNDS.agentComplete ? (
            <SettingResetButton
              ariaLabel={gt`Reset agent completion sound to default`}
              onClick={() =>
                setSounds({
                  ...sounds,
                  agentComplete: DEFAULT_MATTER_NOTIFICATION_SOUNDS.agentComplete,
                })
              }
            />
          ) : null
        }
        control={
          <SoundPickerControl
            ariaLabel={gt`Agent completion sound`}
            previewLabel={gt`Preview agent completion sound`}
            value={sounds.agentComplete}
            onChange={(agentComplete) => setSounds({ ...sounds, agentComplete })}
          />
        }
      />
      <SettingsRow
        {...searchableSetting("subagent-completion-sound")}
        devicePreference
        description={
          soundEnabled
            ? gt`Sound played when a delegated or background subagent task finishes.`
            : gt`Sound played when a delegated or background subagent task finishes. Enable sound in Thread notifications above to hear it automatically.`
        }
        resetAction={
          sounds.subagentComplete !== DEFAULT_MATTER_NOTIFICATION_SOUNDS.subagentComplete ? (
            <SettingResetButton
              ariaLabel={gt`Reset subagent completion sound to default`}
              onClick={() =>
                setSounds({
                  ...sounds,
                  subagentComplete: DEFAULT_MATTER_NOTIFICATION_SOUNDS.subagentComplete,
                })
              }
            />
          ) : null
        }
        control={
          <SoundPickerControl
            ariaLabel={gt`Subagent completion sound`}
            previewLabel={gt`Preview subagent completion sound`}
            value={sounds.subagentComplete}
            onChange={(subagentComplete) => setSounds({ ...sounds, subagentComplete })}
          />
        }
      />
    </>
  );
}
