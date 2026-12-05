import { msg } from "gt-react";
import type { ComponentType } from "react";

import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { CloudOrb } from "./CloudOrb";
import { EdgeGlowOrb } from "./EdgeGlowOrb";
import { GlassMarbleOrb } from "./GlassMarbleOrb";
import { LiveOrb } from "./LiveOrb";
import { SiriGlassDropOrb } from "./SiriGlassDropOrb";
import { SiriWaveOrb } from "./SiriWaveOrb";

export interface VoiceOrbVisualProps {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly className?: string;
}

export type VoiceOrbStyleId =
  | "cloud"
  | "glass-marble"
  | "siri-glass-drop"
  | "live-orb"
  | "edge-glow"
  | "siri-wave";

/** In picker order: each style's name (Lilt's; show it with `useMessages`) and what draws it. */
export const VOICE_ORB_STYLES: Record<
  VoiceOrbStyleId,
  { readonly label: string; readonly component: ComponentType<VoiceOrbVisualProps> }
> = {
  cloud: { label: msg("Cloud"), component: CloudOrb },
  "glass-marble": { label: msg("Glass marble"), component: GlassMarbleOrb },
  "siri-glass-drop": { label: msg("Siri Glass drop"), component: SiriGlassDropOrb },
  "live-orb": { label: msg("Live Orb"), component: LiveOrb },
  "edge-glow": { label: msg("Edge glow"), component: EdgeGlowOrb },
  "siri-wave": { label: msg("Siri wave"), component: SiriWaveOrb },
};
