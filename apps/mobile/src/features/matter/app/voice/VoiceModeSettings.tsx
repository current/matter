import { useGT } from "gt-react-native";

import {
  VOICE_ORB_STYLES,
  type VoiceOrbStyle,
} from "../../../../../../../matter/voice-assistant/voiceOrbState";
import { MRow, MSection } from "../ui/MList";
import { selectionHaptic } from "../ui/haptics";
import { VoiceOrb } from "./VoiceOrb";
import { voiceModeSupported } from "./voiceModeStore";
import { useAnyVoiceModeReady } from "./voiceReadiness";
import { setVoiceOrbStyle, useVoiceOrbStyle } from "./voiceOrbStyleStore";

/** Voice Mode's visual on this device, by its name in Lilt's picker (as on desktop). */
export function VoiceModeSettingsSection() {
  const gt = useGT();
  const selected = useVoiceOrbStyle();
  const voiceModeReady = useAnyVoiceModeReady();
  if (!voiceModeSupported) return null;
  const names: Record<VoiceOrbStyle, string> = {
    cloud: gt`Cloud`,
    "glass-marble": gt`Glass Marble`,
    "siri-glass-drop": gt`Siri Glass Drop`,
    "live-orb": gt`Live Orb`,
    "edge-glow": gt`Edge Glow`,
    "siri-wave": gt`Siri Wave`,
  };
  return (
    <MSection
      header={gt`Voice Mode`}
      footer={
        voiceModeReady
          ? gt`What Voice Mode draws while you talk. Each visual moves with your voice and the reply, and holds still with Reduce Motion.`
          : gt`Voice Mode needs three keys: ElevenLabs, Deepgram and OpenRouter. Add them in Matter on your computer, under Settings, Voice. It takes about 5 minutes. The button appears here after setup.`
      }
    >
      {VOICE_ORB_STYLES.map((style) => (
        <MRow
          key={style}
          title={names[style]}
          leading={<VoiceOrb style={style} state="listening" size={40} still />}
          accessory={style === selected ? "check" : "none"}
          onPress={() => {
            selectionHaptic();
            setVoiceOrbStyle(style);
          }}
        />
      ))}
    </MSection>
  );
}
