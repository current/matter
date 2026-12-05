import { useRef, useState } from "react";

import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { DROP_HALF_WIDTH, DropEngine, type SiriGlassState } from "./siriGlassDropEngine";
import { SIRI_GLASS_DROP_FRAGMENT } from "./siriGlassDropShader";
import { useVoiceShaderLoop, voiceOrbToneFilter } from "./voiceShaderLoop";

// Siri Glass drop (Haplo's SiriGlass, MIT, by way of Lilt): a bead of dark glass that blooms
// from a point, with the voice riding its waterline as three prism-split strands. There is no
// glass to bend what is behind it here, so on a light page its rim shades inward instead.

/** Room around the drop for its swell and, on a light page, its shadow. */
const CANVAS_SHARE = 1.3;

/** Speaking lets the answer glow, as Lilt does; muted is listening with nothing heard. */
function dropState(state: VoiceOrbState): SiriGlassState {
  return state === "thinking" ? "thinking" : "listening";
}

/** `size` is the drop's width; it is about three quarters as tall. */
export function SiriGlassDropOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly className?: string;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [engine] = useState(() => new DropEngine());
  const clockOffset = useRef(0);
  const canvasSize = Math.round(props.size * CANVAS_SHARE);
  const requested = dropState(props.state);
  const heard = props.state === "muted" || props.state === "error" ? 0 : props.level;
  const dark = props.state === "error";

  useVoiceShaderLoop({
    hostRef,
    fragment: SIRI_GLASS_DROP_FRAGMENT,
    width: canvasSize,
    height: canvasSize,
    stillKey: props.state,
    onFrame: ({ quad, time, still }) => {
      const pointPx = quad.width / canvasSize;
      const scale = props.size / (DROP_HALF_WIDTH * 2);
      const backdrop = document.documentElement.classList.contains("dark") ? 0 : 1;
      const centre = { x: canvasSize / 2, y: canvasSize / 2 };
      const options = { dark, motion: still ? 0.35 : 1 };
      // Reduce Motion shows the drop already out: summon it, then look 3 s on, settled.
      if (still && clockOffset.current === 0) {
        engine.frame(time, requested, heard, centre, scale, backdrop, options);
        clockOffset.current = 3;
      }
      const clock = time + clockOffset.current;
      const f = engine.frame(clock, requested, heard, centre, scale, backdrop, options);
      quad.set2f("uRes", quad.width, quad.height);
      quad.set2f("uOrigin", 0, 0);
      quad.set1f("uPointPx", pointPx);
      quad.set4f("uIsland", ...f.island);
      quad.set4f("uDrop", ...f.drop);
      quad.set4f("uForm", ...f.form);
      quad.set4f("uAmps", ...f.amps);
      quad.set4f("uPhases", ...f.phases);
      quad.set4f("uLight", ...f.light);
      quad.set4f("uExtra", ...f.extra);
      const presence = f.form[1];
      if (backdrop > 0 && presence > 0.001) {
        const w = f.drop[2] * scale;
        const h = f.drop[3] * scale;
        quad.set4f("uShadow", f.drop[0], f.drop[1] + h * 1.13, w, h);
        quad.set1f("uShadowOpacity", 0.24 * backdrop * presence);
      } else {
        quad.set1f("uShadowOpacity", 0);
      }
    },
  });

  const overflow = (canvasSize - props.size) / 2;
  return (
    <span
      aria-hidden
      className={props.className}
      style={{
        position: "relative",
        display: "block",
        width: props.size,
        height: props.size,
        filter: voiceOrbToneFilter(props.state),
        transition: "filter 250ms ease",
      }}
    >
      <span
        ref={hostRef}
        style={{ position: "absolute", inset: -overflow, pointerEvents: "none" }}
      />
    </span>
  );
}
