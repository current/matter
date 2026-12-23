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

/** The wave in the orb slot: as tall as the slot and wide enough to read as a wave, never a ball. */
export function VoiceWaveOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly still?: boolean;
  readonly connecting?: boolean;
  readonly className?: string;
}) {
  const width = Math.round(props.size * (props.size < 40 ? 2.1 : props.size < 64 ? 1.75 : 2.6));
  return (
    <span
      aria-hidden
      className={props.className}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width,
        height: props.size,
      }}
    >
      <VoiceWave
        state={
          props.connecting && props.state === "listening" ? "connecting" : WAVE_STATES[props.state]
        }
        level={props.level}
        width={width}
        height={props.size}
        still={props.still ?? false}
      />
    </span>
  );
}
