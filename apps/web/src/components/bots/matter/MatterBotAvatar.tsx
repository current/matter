import {
  matterBotAvatarState,
  defaultMatterBotAvatar,
  avatarPalette,
  type Poke,
  type MatterBotAvatarState,
} from "@t3tools/client-runtime/matter/bot-avatar";
import type {
  MatterBotActivity,
  MatterBotAvatar as Value,
} from "@t3tools/contracts/matterNativeBots";
import { useEffectEvent, useLayoutEffect, useRef, useId } from "react";
import { useRenderedAppearance } from "../../../hooks/useTheme";
import { registerAvatar } from "./matterBotAvatarDriver";
import "./avatar.css";

export interface MatterBotAvatarProps {
  avatar: Value;
  identity: string;
  activity?: MatterBotActivity | undefined;
  state?: MatterBotAvatarState | undefined;
  size: number;
  still?: boolean | undefined;
  label?: string | undefined;
  className?: string | undefined;
  isEmphasized?: boolean;
  spinSignal?: number;
  celebrateSignal?: number;
  poke?: Poke;
  gazeStyle?: "smooth" | "spring";
}
export function MatterBotAvatar({
  avatar,
  identity,
  activity = "idle",
  state = matterBotAvatarState(activity),
  size,
  still = false,
  label,
  className,
  isEmphasized = false,
  spinSignal = 0,
  celebrateSignal = 0,
  poke,
  gazeStyle = "spring",
}: MatterBotAvatarProps) {
  const id = useId();
  const host = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLSpanElement>(null);
  const driver = useRef<ReturnType<typeof registerAvatar> | null>(null);
  const mascot = avatar.kind === "mascot" ? avatar : defaultMatterBotAvatar(identity);
  const { ink } = avatarPalette(
    state === "sleeping" ? "gray" : mascot.color,
    useRenderedAppearance() === "dark",
  );
  const initial = useEffectEvent(() => ({
    shape: mascot.shape,
    ink,
    state,
    size,
    still,
    isEmphasized,
    spinSignal,
    celebrateSignal,
    poke,
  }));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Mount the imperative SVG renderer once per identity.
  useLayoutEffect(() => {
    const node = host.current,
      layer = canvas.current;
    if (!node || !layer) return;
    const entry = registerAvatar(node, layer, id, identity, gazeStyle, initial());
    driver.current = entry;
    return () => {
      driver.current = null;
      entry.dispose();
    };
  }, [identity, id, gazeStyle]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Preserve the simulation across body and state transitions.
  useLayoutEffect(() => {
    driver.current?.update({
      shape: mascot.shape,
      ink,
      state,
      size,
      still,
      isEmphasized,
      spinSignal,
      celebrateSignal,
      poke,
    });
  }, [mascot.shape, ink, state, size, still, isEmphasized, spinSignal, celebrateSignal, poke]);
  return (
    <span
      ref={host}
      data-matter-bot-avatar=""
      data-still={still || undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={!label || undefined}
      className={className}
      style={{ width: size, height: size, fontSize: size * 0.25 }}
    >
      <span ref={canvas} />
      {state === "sleeping" ? (
        <>
          <i>z</i>
          <i>z</i>
          <i>Z</i>
        </>
      ) : null}
    </span>
  );
}
