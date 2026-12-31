import { memo, useEffect, useRef, type CSSProperties } from "react";

import {
  VOICE_WAVE_FRAG,
  VOICE_WAVE_VERT,
  voiceWaveRuntime,
  type VoiceWaveInput,
  type VoiceWaveState,
} from "../../../../matter/island/voiceWave";
import { useDarkScheme } from "./voiceOrb/voiceShaderLoop";

const { play } = voiceWaveRuntime(VOICE_WAVE_VERT, VOICE_WAVE_FRAG);

export interface VoiceWaveProps {
  readonly state: VoiceWaveState;
  readonly level: number;
  readonly width?: number;
  readonly height?: number;
  /** Draws one frame and stops, as under Reduce Motion. */
  readonly still?: boolean;
  readonly className?: string;
  readonly style?: CSSProperties;
}

export const VoiceWave = memo(function VoiceWave({
  state,
  level,
  width = 80,
  height = 36,
  still = false,
  className,
  style,
}: VoiceWaveProps) {
  const dark = useDarkScheme();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const player = useRef<ReturnType<typeof play>>(null);
  const input = useRef<VoiceWaveInput>({ state, level, still, dark });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the newest input to the canvas's own frame loop
  useEffect(() => {
    input.current = { state, level, still, dark };
    player.current?.wake();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- a new size clears the canvas, so a settled wave draws its frame again
  }, [state, level, still, dark, width, height]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the WebGL canvas while mounted
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const playing = play(canvas, () => ({
      ...input.current,
      still: input.current.still || reducedMotion.matches,
    }));
    if (!playing) return;
    player.current = playing;
    reducedMotion.addEventListener("change", playing.wake);
    return () => {
      player.current = null;
      reducedMotion.removeEventListener("change", playing.wake);
      playing.dispose();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={className}
      style={{ display: "block", flex: "none", width, height, ...style }}
    />
  );
});
