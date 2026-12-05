import { VOICE_ORB_STYLES, type VoiceOrbStyleId, type VoiceOrbVisualProps } from "./voiceOrbStyles";

/** Voice Mode's orb in the picked style (Cloud by default). `size` is the sphere's. */
export function VoiceOrb(props: VoiceOrbVisualProps & { readonly style?: VoiceOrbStyleId }) {
  const { style = "cloud", ...visual } = props;
  const Visual = VOICE_ORB_STYLES[style].component;
  return <Visual {...visual} />;
}
