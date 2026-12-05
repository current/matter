import { useEffect, useRef, useState } from "react";

import {
  SIRI_WAVE_FRAG,
  type SiriWaveVisualState,
} from "../../../../../matter/island/siriWaveShaders";
import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { SiriWaveVisual } from "../SiriWave";
import { useDarkScheme, voiceOrbToneFilter } from "./voiceShaderLoop";

/** Lilt's wave with three times its swing, so it fills an orb's slot rather than a pill's. */
const TALL_WAVE_FRAG = SIRI_WAVE_FRAG.replace(
  "const float AMPLITUDE   = 0.32;",
  "const float AMPLITUDE   = 1.0;",
);

function waveState(state: VoiceOrbState): SiriWaveVisualState {
  if (state === "listening" || state === "hearing") return "listening";
  if (state === "muted") return "idle";
  return state;
}

/** The tall wave already swings to the slot's height, so the voice stretches it less. */
function tallStretch(state: SiriWaveVisualState, level: number) {
  if (state === "listening" || state === "speaking") {
    return 0.7 + 0.35 * Math.min(1, Math.max(0, level));
  }
  if (state === "idle" || state === "error") return 0.55;
  return 1;
}

/**
 * The wave is light on a dark page; on a light one it is deepened, and the white thinking dots
 * and the gray muted wave are inked so they still show.
 */
function waveFilter(state: VoiceOrbState, dark: boolean) {
  if (dark) return voiceOrbToneFilter(state === "muted" ? "muted" : "listening");
  if (state === "muted") return "grayscale(1) brightness(0.5)";
  if (state === "thinking") return "brightness(0.45) sepia(1) hue-rotate(205deg) saturate(3.5)";
  return "saturate(1.35) brightness(0.88)";
}

/**
 * The Siri wave in the orb slot: `size` is the slot's height, which the wave's swing fills; it
 * is wider than tall, so it spills a little past the slot's sides. Paused (its canvas
 * unmounted) while off screen or hidden.
 */
export function SiriWaveOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly className?: string;
}) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const [showing, setShowing] = useState(true);
  const dark = useDarkScheme();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pauses the wave's own loop while it can't be seen
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let onScreen = true;
    const update = () => setShowing(onScreen && document.visibilityState !== "hidden");
    const visibility = new IntersectionObserver(([entry]) => {
      onScreen = entry?.isIntersecting ?? true;
      update();
    });
    visibility.observe(box);
    document.addEventListener("visibilitychange", update);
    return () => {
      visibility.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  const state = waveState(props.state);
  const side = Math.round(props.size * 1.4);
  return (
    <span
      ref={boxRef}
      aria-hidden
      className={props.className}
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: props.size,
        height: props.size,
        filter: waveFilter(props.state, dark),
      }}
    >
      <SiriWaveVisual
        state={state}
        level={props.level}
        width={side}
        height={side}
        paused={!showing}
        waveFragment={TALL_WAVE_FRAG}
        stretch={tallStretch(state, props.level)}
        style={{ flex: "none" }}
      />
    </span>
  );
}
