import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { EdgeGlow } from "./EdgeGlow";

/** Edge glow in the orb slot: the glow round the inside of a circle the slot's size. */
export function EdgeGlowOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly still?: boolean;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={props.className}
      style={{ position: "relative", display: "block", width: props.size, height: props.size }}
    >
      <EdgeGlow
        state={props.state}
        level={props.level}
        radius={props.size / 2}
        still={props.still}
      />
    </span>
  );
}
