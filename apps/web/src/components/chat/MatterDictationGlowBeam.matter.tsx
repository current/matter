import { useEffect, useRef, useState } from "react";
import { VoiceBeam } from "voice-glow";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { linearGlowLevel } from "~/matterDictationGlow";

const STILL_LEVEL = 0.3;
/** Long enough for the library to have drawn its first frames. */
const STILL_AFTER_MS = 150;

type BeamProps = {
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
};

/**
 * The glow itself, in a chunk of its own that loads when dictation first starts. It fills its
 * positioned parent and samples `level` on its own frame loop, never through React. Held, or
 * under reduced motion, a still copy takes its place.
 */
export default function MatterDictationGlowBeam(props: BeamProps) {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const still = reducedMotion || props.held === true;
  return (
    <Beam
      key={`${props.look} ${props.theme} ${reducedMotion}`}
      {...props}
      still={still}
      reducedMotion={reducedMotion}
    />
  );
}

function Beam(props: BeamProps & { still: boolean; reducedMotion: boolean }) {
  const { still, reducedMotion } = props;
  const drawn = useRef<HTMLDivElement>(null);
  const [copy, setCopy] = useState<HTMLElement | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer copies the library's drawing once it has painted
  useEffect(() => {
    if (!still) return;
    const timer = window.setTimeout(() => {
      if (drawn.current) setCopy(stillCopy(drawn.current));
    }, STILL_AFTER_MS);
    return () => {
      window.clearTimeout(timer);
      setCopy(null);
    };
  }, [still]);

  if (copy !== null) {
    return props.active ? (
      <div className="size-full" ref={(element) => element?.replaceChildren(copy)} />
    ) : null;
  }
  const dither = props.look === "dither";
  // The library is drawn for a 350px input; a wide composer needs a wider, not much taller, light.
  const stretch = Math.min(2.1, Math.max(1, props.width / 350));
  return (
    <div ref={drawn} className={reducedMotion ? "size-full opacity-0" : "size-full"}>
      <VoiceBeam
        className="size-full"
        look={props.look}
        theme={props.theme}
        active={props.active}
        paused={props.held === true}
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
    </div>
  );
}

/** The library's `paused` freezes the picture but keeps its frame loop, so a still glow is a copy. */
function stillCopy(drawn: HTMLElement): HTMLElement {
  const copy = drawn.cloneNode(true) as HTMLElement;
  copy.classList.remove("opacity-0");
  const canvases = drawn.querySelectorAll("canvas");
  for (const [index, canvas] of copy.querySelectorAll("canvas").entries()) {
    const source = canvases[index];
    if (source?.width && source.height) canvas.getContext("2d")?.drawImage(source, 0, 0);
  }
  const beam = copy.querySelector<HTMLElement>("[data-voice-beam]");
  if (beam) {
    beam.style.animation = "none";
    beam.style.setProperty(`--vb-opacity-${beam.dataset.voiceBeam}`, "1");
  }
  return copy;
}
