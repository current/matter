import { msg } from "gt-react";
import type { ComponentType } from "react";

import type {
  VoiceOrbState,
  VoiceOrbStyle,
} from "../../../../../matter/voice-assistant/voiceOrbState";
import { CloudOrb } from "./CloudOrb";
import { EdgeGlowOrb } from "./EdgeGlowOrb";
import { GlassMarbleOrb } from "./GlassMarbleOrb";
import { LiveOrb } from "./LiveOrb";
import { SiriGlassDropOrb } from "./SiriGlassDropOrb";
import { VoiceWaveOrb } from "./VoiceWaveOrb";

export interface VoiceOrbVisualProps {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  /** Draws one settled frame and stops, as under Reduce Motion (the chat's Paused). */
  readonly still?: boolean;
  /** The session is still starting; the wave shows it, the orbs look as they do listening. */
  readonly connecting?: boolean;
  readonly className?: string;
}

/** Each style's name (show it with `useMessages`) and what draws it. */
export const VOICE_ORB_VISUALS: Record<
  VoiceOrbStyle,
  { readonly label: string; readonly component: ComponentType<VoiceOrbVisualProps> }
> = {
  cloud: { label: msg("Cloud"), component: CloudOrb },
  "glass-marble": { label: msg("Glass marble"), component: GlassMarbleOrb },
  "siri-glass-drop": { label: msg("Glass drop"), component: SiriGlassDropOrb },
  "live-orb": { label: msg("Live Orb"), component: LiveOrb },
  "edge-glow": { label: msg("Edge glow"), component: EdgeGlowOrb },
  "siri-wave": { label: msg("Wave"), component: VoiceWaveOrb },
};
