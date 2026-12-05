import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { CloudOrb } from "./CloudOrb";

/** Voice Mode's orb, in the style picked in Settings (Cloud for now). `size` is the sphere's. */
export function VoiceOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly className?: string;
}) {
  return <CloudOrb {...props} />;
}
