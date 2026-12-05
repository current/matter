import { useEffect, useRef, useState } from "react";

import type { SiriWaveVisualState } from "../../../../../matter/island/siriWaveShaders";
import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { SiriWaveVisual } from "../SiriWave";
import { voiceOrbToneFilter } from "./voiceShaderLoop";

function waveState(state: VoiceOrbState): SiriWaveVisualState {
  if (state === "listening" || state === "hearing") return "listening";
  if (state === "muted") return "idle";
  return state;
}

/**
 * The Siri wave in the orb slot: `size` is the slot's height; the wave is wider than tall, so it
 * spills a little past the slot's sides. Paused (its canvas unmounted) while off screen or hidden.
 */
export function SiriWaveOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly className?: string;
}) {
  const boxRef = useRef<HTMLSpanElement>(null);
  const [showing, setShowing] = useState(true);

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

  const width = Math.round(props.size * 1.4);
  const height = props.size;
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
        filter: voiceOrbToneFilter(props.state === "muted" ? "muted" : "listening"),
      }}
    >
      <SiriWaveVisual
        state={waveState(props.state)}
        level={props.level}
        width={width}
        height={height}
        paused={!showing}
        style={{ flex: "none" }}
      />
    </span>
  );
}
