import { useGT } from "gt-react-native";

import { previewMobileCompletionSound } from "../../../notifications/matterMobileCompletionSounds";
import {
  type MatterMobileCompletionSoundId,
  setMatterMobileNotificationSounds,
  useMatterMobileNotificationSounds,
} from "../../../notifications/matterNotificationSoundsStore";
import { MSection } from "../../ui/MList";
import { MMenuRow, type MChoice } from "../kit/MSettingsRows";

/** Settings → Notifications: choose and preview in-app Agent and Subagent completion sounds. */
export function MatterCompletionSoundsSection() {
  const gt = useGT();
  const sounds = useMatterMobileNotificationSounds();

  const choices: ReadonlyArray<MChoice<MatterMobileCompletionSoundId>> = [
    { value: "arp", label: gt({ context: "completion notification sound name" })`Chime` },
    { value: "ding", label: gt({ context: "completion notification sound name" })`Tap` },
    { value: "off", label: gt`Off` },
  ];

  return (
    <MSection
      header={gt`Sounds`}
      footer={gt`Played in-app when a main agent or subagent task finishes.`}
    >
      <MMenuRow
        title={gt`Agent Completion Sound`}
        choices={choices}
        selected={sounds.agentComplete}
        onSelect={(agentComplete) => {
          setMatterMobileNotificationSounds({ agentComplete });
          if (agentComplete !== "off") {
            void previewMobileCompletionSound(agentComplete);
          }
        }}
      />
      <MMenuRow
        title={gt`Subagent Completion Sound`}
        choices={choices}
        selected={sounds.subagentComplete}
        onSelect={(subagentComplete) => {
          setMatterMobileNotificationSounds({ subagentComplete });
          if (subagentComplete !== "off") {
            void previewMobileCompletionSound(subagentComplete);
          }
        }}
      />
    </MSection>
  );
}
