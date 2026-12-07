import {
  MATTER_BOT_AVATAR_VIEWBOX,
  matterBotAvatarColorHex,
  matterBotAvatarEyeRects,
  matterBotAvatarShapePath,
  matterBotAvatarState,
  matterBotAvatarTraits,
  matterBotEyeTone,
  type MatterBotAvatarState,
} from "@t3tools/client-runtime/matter/bot-avatar";
import type {
  MatterBotActivity,
  MatterBotAvatar as MatterBotAvatarValue,
} from "@t3tools/contracts";
import { BotIcon } from "lucide-react";
import { useLayoutEffect, useRef, type CSSProperties } from "react";

import { cn } from "../../../lib/utils";
import { registerAvatar, updateAvatar, type AvatarEntry } from "./matterBotAvatarDriver";

const EYE_INK = { page: "var(--background)", dark: "#161616", light: "#ffffff" } as const;

export interface MatterBotAvatarProps {
  readonly avatar: MatterBotAvatarValue;
  /** The bot's id: picks its motion and keeps copies of one bot in step. */
  readonly identity: string;
  readonly activity?: MatterBotActivity | undefined;
  /** Overrides the face derived from `activity`. */
  readonly state?: MatterBotAvatarState | undefined;
  readonly size: number;
  /** A still face, for dense lists. */
  readonly still?: boolean | undefined;
  readonly label?: string | undefined;
  readonly className?: string | undefined;
}

/**
 * Rakazo's bot mascot: one of 8 shapes in one of 11 colours with bar eyes. It blinks and
 * glances at rest (then goes still), thinks, works, hops when its state changes and looks at
 * a nearby pointer; every copy reads one shared clock, so copies of one bot move in step.
 */
export function MatterBotAvatar(props: MatterBotAvatarProps) {
  const { avatar, size, label, className } = props;
  if (avatar.kind === "mascot") return <MascotAvatar {...props} mascot={avatar} />;
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ width: size, height: size }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground",
        className,
      )}
    >
      <BotIcon className="size-[60%]" />
    </span>
  );
}

function MascotAvatar({
  mascot,
  identity,
  activity = "idle",
  state: stateOverride,
  size,
  still = false,
  label,
  className,
}: MatterBotAvatarProps & { mascot: Extract<MatterBotAvatarValue, { kind: "mascot" }> }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const bodyRef = useRef<SVGGElement>(null);
  const eyesRef = useRef<SVGGElement>(null);
  const entryRef = useRef<AvatarEntry | null>(null);
  const state = stateOverride ?? matterBotAvatarState(activity);
  const shape = mascot.shape;
  const color = matterBotAvatarColorHex(mascot.color);
  const look = `${state}:${shape}:${color}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- joins the page-wide avatar loop, which writes SVG transforms outside React; the effect below hands it the face
  useLayoutEffect(() => {
    const svg = svgRef.current;
    const body = bodyRef.current;
    const eyes = eyesRef.current;
    if (!svg || !body || !eyes) return;
    const entry: AvatarEntry = {
      svg,
      body,
      eyes,
      state: "idle",
      traits: matterBotAvatarTraits(""),
      size: 0,
      still: true,
      onScreen: false,
      wokeAtMs: 0,
      hopStartMs: null,
      look: undefined,
      drawn: null,
    };
    entryRef.current = entry;
    const unregister = registerAvatar(entry);
    return () => {
      entryRef.current = null;
      unregister();
    };
  }, []);

  const previousLook = useRef(look);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands a new face to the avatar loop and hops on a state change
  useLayoutEffect(() => {
    const entry = entryRef.current;
    if (!entry) return;
    const changed = previousLook.current !== look;
    previousLook.current = look;
    updateAvatar(entry, { state, traits: matterBotAvatarTraits(identity), size, still }, changed);
  }, [look, state, identity, size, still]);

  const eyeInk = EYE_INK[matterBotEyeTone(color)];
  return (
    <svg
      ref={svgRef}
      viewBox={MATTER_BOT_AVATAR_VIEWBOX}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-matter-bot-avatar=""
      data-state={state}
      className={cn("shrink-0 overflow-visible select-none", className)}
      style={
        {
          width: size,
          height: size,
          flex: "none",
          opacity: state === "offline" ? 0.5 : undefined,
        } as CSSProperties
      }
    >
      <g ref={bodyRef}>
        <path
          d={matterBotAvatarShapePath(shape)}
          fill={color}
          style={{
            filter:
              state === "working" && size > 24
                ? `drop-shadow(0 0 ${Math.round(size * 0.16 * 2.16)}px ${color})`
                : "drop-shadow(0 4.3px 6.5px rgba(0,0,0,.34))",
          }}
        />
        <g ref={eyesRef} fill={eyeInk}>
          {matterBotAvatarEyeRects().map((rect) => (
            <rect
              key={rect.cx}
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              rx={rect.rx}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
