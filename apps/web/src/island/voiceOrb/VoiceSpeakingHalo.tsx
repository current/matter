import { clamp01 } from "./voiceShaderLoop";

/**
 * The halo every orb wears while it speaks, there between words too, so a quiet reply still
 * reads apart from listening; the reply's level pushes it out. CSS only: nothing repaints
 * while the level holds. Fills its positioned parent, behind the visual.
 */
export function VoiceSpeakingHalo(props: {
  readonly speaking: boolean;
  readonly level: number;
  /** "r, g, b" of the glow. */
  readonly rgb: string;
  /** Scale between words: how far past the visual the glow reaches. */
  readonly rest?: number;
  readonly opacity?: number;
}) {
  const rest = props.rest ?? 1.3;
  const scale = rest + 0.16 * (props.speaking ? clamp01(props.level) : 0);
  return (
    <span
      style={{
        position: "absolute",
        inset: 0,
        borderRadius: "50%",
        background: `radial-gradient(closest-side, rgba(${props.rgb}, 0.75) 55%, rgba(${props.rgb}, 0.3) 75%, rgba(${props.rgb}, 0) 100%)`,
        opacity: props.speaking ? (props.opacity ?? 1) : 0,
        transform: `scale(${props.speaking ? scale : 1})`,
        transition: "opacity 250ms ease, transform 120ms linear",
        pointerEvents: "none",
      }}
    />
  );
}
