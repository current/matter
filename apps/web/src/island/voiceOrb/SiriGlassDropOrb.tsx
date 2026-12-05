import { useRef, useState } from "react";

import type { VoiceOrbState } from "../../../../../matter/voice-assistant/voiceOrbState";
import { DROP_HALF_WIDTH, DropEngine, type SiriGlassState } from "./siriGlassDropEngine";
import { SIRI_GLASS_DROP_FRAGMENT } from "./siriGlassDropShader";
import { VoiceSpeakingHalo } from "./VoiceSpeakingHalo";
import {
  useDarkScheme,
  useVoiceShaderLoop,
  voiceOrbHoldsStill,
  voiceOrbToneFilter,
} from "./voiceShaderLoop";

// Siri Glass drop (Haplo's SiriGlass, MIT, by way of Lilt): a bead of dark glass that blooms
// from a point, the voice riding its waterline as three prism-split strands. On a light page it
// is clear glass holding a pale liquid, since dark ink would be a black blob there. An error turns
// the ink red (dark: in the shader; light: by filter).

/** Room around the drop for its swell and, on a light page, its shadow. */
const CANVAS_SHARE = 1.3;
/** The drop's width over the slot's: a capsule a tenth wider weighs about what a round orb does. */
const DROP_WIDTH = 1.1;

/** The drop's height over its width (126 / 170 pt). */
const DROP_ASPECT = 126 / 170;

/** Speaking lets the answer glow, as Lilt does; muted is listening with nothing heard. */
function dropState(state: VoiceOrbState): SiriGlassState {
  return state === "thinking" ? "thinking" : "listening";
}

/** `size` is the slot's; the drop is a little wider and about three quarters as tall. */
export function SiriGlassDropOrb(props: {
  readonly state: VoiceOrbState;
  readonly level: number;
  readonly size: number;
  readonly still?: boolean;
  readonly className?: string;
}) {
  const hostRef = useRef<HTMLSpanElement>(null);
  const [engine] = useState(() => new DropEngine());
  const width = props.size * DROP_WIDTH;
  const canvasSize = Math.round(width * CANVAS_SHARE);
  const requested = dropState(props.state);
  const heard = props.state === "muted" || props.state === "error" ? 0 : props.level;
  const dark = props.state === "error";
  const backdrop = useDarkScheme() ? 0 : 1;

  useVoiceShaderLoop({
    hostRef,
    fragment: SIRI_GLASS_DROP_FRAGMENT,
    width: canvasSize,
    height: canvasSize,
    stillKey: `${props.state}:${backdrop}`,
    still: voiceOrbHoldsStill(props.state, props.still),
    onFrame: ({ quad, time, still }) => {
      const pointPx = quad.width / canvasSize;
      const scale = width / (DROP_HALF_WIDTH * 2);
      const centre = { x: canvasSize / 2, y: canvasSize / 2 };
      // A still frame shows the drop already out and settled.
      const options = { dark, motion: still ? 0.35 : 1, settle: still };
      const f = engine.frame(time, requested, heard, centre, scale, backdrop, options);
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
        filter:
          props.state === "error" && backdrop === 0 ? undefined : voiceOrbToneFilter(props.state),
        transition: "filter 250ms ease",
      }}
    >
      <span
        style={{
          position: "absolute",
          insetInline: (props.size - width) / 2,
          top: "50%",
          height: width * DROP_ASPECT,
          transform: "translateY(-50%)",
        }}
      >
        <VoiceSpeakingHalo
          speaking={props.state === "speaking"}
          level={props.level}
          rgb={backdrop ? "120, 130, 235" : "150, 160, 255"}
          rest={1.24}
        />
      </span>
      <span
        ref={hostRef}
        style={{ position: "absolute", inset: -overflow, pointerEvents: "none" }}
      />
    </span>
  );
}
