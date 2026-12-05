import type { VoiceOrbStyle } from "../../../../../matter/voice-assistant/voiceOrbState";
import { VOICE_ORB_VISUALS, type VoiceOrbVisualProps } from "./voiceOrbStyles";

/** Voice Mode's orb in the picked style (Cloud by default). `size` is the sphere's. */
export function VoiceOrb(props: VoiceOrbVisualProps & { readonly style?: VoiceOrbStyle }) {
  const { style = "cloud", ...visual } = props;
  const Visual = VOICE_ORB_VISUALS[style].component;
  return <Visual {...visual} />;
}
