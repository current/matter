import type { VoiceWaveState } from "../../../../../matter/island/voiceWave";
import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { VoiceWave } from "../VoiceWave";

const WAVE_STATES: Record<VoiceOrbState, VoiceWaveState> = {
  listening: "listening",
  hearing: "listening",
  thinking: "thinking",
  speaking: "speaking",
  muted: "idle",
  error: "error",
};

/** The wave in the orb slot: as tall as the slot and wider, so it spills a little past its sides. */
export function VoiceWaveOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly still?: boolean;
  readonly connecting?: boolean;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden
      className={props.className}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: props.size,
        height: props.size,
      }}
    >
      <VoiceWave
        state={
          props.connecting && props.state === "listening" ? "connecting" : WAVE_STATES[props.state]
        }
        level={props.level}
        width={Math.round(props.size * 1.65)}
        height={props.size}
        still={props.still ?? false}
      />
    </span>
  );
}
