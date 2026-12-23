import { useEffect, useState } from "react";
import { VoiceBeam } from "voice-glow";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { linearGlowLevel } from "~/matterDictationGlow";

const STILL_LEVEL = 0.3;
const STILL_AFTER_MS = 1_200;

/**
 * The glow itself, in a chunk of its own that loads when dictation first starts. It fills its
 * positioned parent and samples `level` on its own frame loop, never through React.
 */
export default function MatterDictationGlowBeam(props: {
  look: "glow" | "dither";
  theme: "light" | "dark";
  active: boolean;
  /** Between Stop and the transcript: a low, slow light that no longer follows the voice. */
  settled?: boolean;
  /** Holds the last frame. */
  held?: boolean;
  /** How high the light stands now, 0–1, drawn as given: any easing is the caller's. */
  level: () => number;
  /** The composer's width in px, which the glow is sized to. */
  width: number;
}) {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const hidden = usePageHidden();
  const [still, setStill] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer stops the frame loop once the reduced-motion glow has reached its level
  useEffect(() => {
    if (!reducedMotion) return;
    const timer = window.setTimeout(() => setStill(true), STILL_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
      setStill(false);
    };
  }, [reducedMotion]);
  const dither = props.look === "dither";
  // The library is drawn for a 350px input; a wide composer needs a wider, not much taller, light.
  const stretch = Math.min(2.1, Math.max(1, props.width / 350));

  return (
    <VoiceBeam
      className="size-full"
      look={props.look}
      theme={props.theme}
      active={props.active}
      paused={hidden || props.held === true || still}
      level={reducedMotion ? STILL_LEVEL : () => linearGlowLevel(props.level())}
      attack={0}
      release={0}
      threshold={0}
      idle={props.settled ? 0.3 : 0.16}
      reach={props.theme === "light" ? 2.3 : 1.7}
      flow={props.settled ? 0 : 48}
      lobeSpacing={0.85 * stretch}
      glowWidth={0.65 * stretch}
      rangeWidth={0.75 * stretch}
      {...(dither ? { pixelMagnet: 0 } : {})}
    >
      <div className="size-full" />
    </VoiceBeam>
  );
}

function usePageHidden() {
  const [hidden, setHidden] = useState(() => document.visibilityState === "hidden");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- follows the document's visibility, which the desktop window can keep animating through
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return hidden;
}
