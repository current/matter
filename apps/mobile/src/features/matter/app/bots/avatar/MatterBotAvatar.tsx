import { NavigationContext } from "@react-navigation/native";
import type {
  MatterBotActivity,
  MatterBotAvatar as MatterBotAvatarValue,
} from "@t3tools/contracts";
import { memo, use, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Pressable, useColorScheme, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { G, Path, Rect } from "react-native-svg";

import { MSymbol } from "../../ui/MSymbol";
import { MatterColors } from "../../ui/tokens";
import {
  AVATAR_LID_CLOSE,
  AVATAR_MOTION_UNITS,
  AVATAR_POKE_SECONDS,
  AVATAR_POKES,
  AVATAR_SETTLE_MS,
  AVATAR_SHARED_WINDOW_SECONDS,
  AVATAR_STILL_MAX_SIZE,
  avatarClip,
  avatarClipPool,
  avatarClock,
  avatarFrame,
  avatarLifeState,
  avatarNextRestingBlink,
  avatarPokeFrame,
  avatarRestingBlink,
  avatarSchedulePose,
  avatarSharedSchedule,
  avatarSharedTimeMs,
  botColorHex,
  botEyeInk,
  shippedBotAvatarShapePath,
  SHIPPED_BOT_AVATAR_EYES,
  SHIPPED_BOT_AVATAR_VIEWBOX,
  type AvatarLifeState,
  type AvatarMotionMode,
  type AvatarPoke,
  type AvatarSegment,
} from "./spec";

const AnimatedRect = Animated.createAnimatedComponent(Rect);

/** A run of the UI thread's clock, far longer than the stretch it restarts after. */
const LIFE_RUN_SECONDS = 24 * 60 * 60;
/** How long motion takes to ease in and out of the still picture. */
const AWAKE_MS = 600;
/** SVG internals step at about 30 fps; the body's transform stays on every frame. */
const EYE_STEP = 1 / 30;
const VIEWBOX_UNITS = Number(SHIPPED_BOT_AVATAR_VIEWBOX.split(" ")[2]);
const LIGHT_GROUND = "#FFFFFF";
const DARK_GROUND = "#1C1C1E";

export interface MatterBotAvatarProps {
  readonly avatar: MatterBotAvatarValue;
  /** The bot's id: every copy of one bot moves in step. */
  readonly identity: string;
  readonly size: number;
  readonly activity: MatterBotActivity;
  /**
   * lazy (the default): a picture at rest, moving while the bot works; live: blinks at rest too
   * (the New Bot preview); static: always a picture.
   */
  readonly motion?: AvatarMotionMode;
  /** The surface behind it, which the eyes are cut from; the grouped cell's by default. */
  readonly ground?: string;
  /** A tap plays a little reaction; a toy, not an action, so VoiceOver skips it. */
  readonly pokeable?: boolean;
}

/**
 * A bot's mascot: one of eight shapes in one of eleven colours, wearing bar eyes. It moves only
 * while on screen in a foreground app, plays working clips while its bot works, hops when its
 * state changes, and holds still at rest and under Reduce Motion.
 */
export const MatterBotAvatar = memo(function MatterBotAvatar(props: MatterBotAvatarProps) {
  const dark = useColorScheme() === "dark";
  if (props.avatar.kind !== "mascot") {
    return (
      <View
        accessible={false}
        style={{
          width: props.size,
          height: props.size,
          borderRadius: props.size / 2,
          backgroundColor: MatterColors.fill,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <MSymbol name="person.fill" size={props.size * 0.5} color="secondaryLabel" />
      </View>
    );
  }
  const ground = props.ground ?? (dark ? DARK_GROUND : LIGHT_GROUND);
  const color = botColorHex(props.avatar.color);
  const shapePath = shippedBotAvatarShapePath(props.avatar.shape);
  const eyeColor = botEyeInk(color, {
    background: ground,
    foreground: dark ? "#FFFFFF" : "#000000",
  });
  // Static and tiny avatars never animate or poke; skip Reanimated shared values, worklets and listeners.
  if ((props.motion ?? "lazy") === "static" || props.size <= AVATAR_STILL_MAX_SIZE) {
    return (
      <StaticMascotAvatar
        size={props.size}
        color={color}
        shapePath={shapePath}
        eyeColor={eyeColor}
      />
    );
  }
  return <MascotAvatar {...props} color={color} shapePath={shapePath} eyeColor={eyeColor} />;
});

function StaticMascotAvatar(props: {
  readonly size: number;
  readonly color: string;
  readonly shapePath: string;
  readonly eyeColor: string;
}) {
  const eyes = SHIPPED_BOT_AVATAR_EYES;
  const eyeY = eyes.cy - eyes.height / 2;
  const rx = eyes.width / 2;
  return (
    <View accessible={false} pointerEvents="none" style={{ width: props.size, height: props.size }}>
      <Svg width={props.size} height={props.size} viewBox={SHIPPED_BOT_AVATAR_VIEWBOX}>
        <Path d={props.shapePath} fill={props.color} />
        <G fill={props.eyeColor}>
          <Rect x={eyes.leftCx - rx} y={eyeY} width={eyes.width} height={eyes.height} rx={rx} />
          <Rect x={eyes.rightCx - rx} y={eyeY} width={eyes.width} height={eyes.height} rx={rx} />
        </G>
      </Svg>
    </View>
  );
}

function MascotAvatar(
  props: MatterBotAvatarProps & {
    readonly color: string;
    readonly shapePath: string;
    readonly eyeColor: string;
  },
) {
  const { size } = props;
  const motion = props.motion ?? "lazy";
  const state = avatarLifeState(props.activity);
  const onScreen = useAvatarOnScreen();
  const reducedMotion = useReducedMotion();
  const settling = useSettling(state, onScreen && !reducedMotion);
  const clock = avatarClock({ mode: motion, onScreen, size, state, settling, reducedMotion });
  const life = useLife(state, clock, onScreen && !reducedMotion, size, motion, props.identity);
  const poke = usePoke(
    life,
    onScreen && !reducedMotion && motion !== "static" && size > AVATAR_STILL_MAX_SIZE,
  );
  useHopOnChange(props.activity, poke);
  const body = useAnimatedStyle(() => {
    const frame = liveFrame(life);
    return {
      transform: [
        { translateX: frame.translateX * size },
        { translateY: frame.translateY * size },
        { rotate: `${frame.rotate}deg` },
        { scaleX: frame.scaleX },
        { scaleY: frame.scaleY },
      ],
    };
  });
  const eyes = SHIPPED_BOT_AVATAR_EYES;
  const scale = VIEWBOX_UNITS / AVATAR_MOTION_UNITS;
  const eyeProps = (cx: number) => () => {
    "worklet";
    const frame = liveFrame(life, EYE_STEP);
    const height = eyes.height * frame.lid;
    return {
      x: cx - eyes.width / 2 + frame.eyeX * scale,
      y: eyes.cy - height / 2 + frame.eyeY * scale,
      height,
    };
  };
  const leftEye = useAnimatedProps(eyeProps(eyes.leftCx));
  const rightEye = useAnimatedProps(eyeProps(eyes.rightCx));
  const picture = (
    <Animated.View style={[{ width: size, height: size }, body]}>
      <Svg width={size} height={size} viewBox={SHIPPED_BOT_AVATAR_VIEWBOX}>
        <Path d={props.shapePath} fill={props.color} />
        <G fill={props.eyeColor}>
          <AnimatedRect animatedProps={leftEye} width={eyes.width} rx={eyes.width / 2} />
          <AnimatedRect animatedProps={rightEye} width={eyes.width} rx={eyes.width / 2} />
        </G>
      </Svg>
    </Animated.View>
  );
  const box = { width: size, height: size };
  return props.pokeable ? (
    <Pressable accessible={false} onPress={poke} style={box}>
      {picture}
    </Pressable>
  ) : (
    <View accessible={false} pointerEvents="none" style={box}>
      {picture}
    </View>
  );
}

interface AvatarLife {
  readonly seconds: SharedValue<number>;
  readonly awake: SharedValue<number>;
  readonly schedule: SharedValue<AvatarSegment[]>;
  readonly poke: SharedValue<AvatarPoke | null>;
  readonly pokeProgress: SharedValue<number>;
}

/** The avatar's flat frame now, a poke included; `step` quantizes the clock (seconds). */
function liveFrame(life: AvatarLife, step = 0) {
  "worklet";
  const now = step > 0 ? Math.floor(life.seconds.value / step) * step : life.seconds.value;
  const segments = life.schedule.value;
  const frame = avatarFrame(avatarSchedulePose(segments, now), life.awake.value);
  if (life.awake.value < 1) {
    // A parked (live, at rest) face still blinks on the authored blink times.
    let shut = 0;
    for (const segment of segments) {
      if (!segment.clip || segment.start > now) continue;
      for (const blink of avatarClip(segment.clip).blinks ?? [])
        shut = Math.max(
          shut,
          avatarRestingBlink(now - segment.start + (segment.offset ?? 0) - blink),
        );
    }
    frame.lid = Math.min(frame.lid, 1 - AVATAR_LID_CLOSE * shut);
  }
  const poke = life.poke.value;
  if (poke) {
    const extra = avatarPokeFrame(poke, life.pokeProgress.value);
    frame.rotate += extra.rotate;
    frame.translateY += extra.translateY;
    frame.scaleY *= extra.scaleY;
    frame.eyeY += extra.eyeY;
  }
  return frame;
}

function sharedSeconds(): number {
  return avatarSharedTimeMs() / 1000;
}

function untilNextStretchMs(): number {
  const window = AVATAR_SHARED_WINDOW_SECONDS * 1000;
  return window - (avatarSharedTimeMs() % window) + 1;
}

/**
 * The UI thread's clock and clip timeline, both read from the shared wall clock and the bot, so
 * every copy of one bot plays the same clip at the same moment. Nothing runs while it is still.
 */
function useLife(
  state: AvatarLifeState,
  clock: "still" | "parked" | "running",
  activeSurface: boolean,
  size: number,
  mode: AvatarMotionMode,
  identity: string,
): AvatarLife {
  const seconds = useSharedValue(0);
  const awake = useSharedValue(0);
  const schedule = useSharedValue<AvatarSegment[]>([]);
  const poke = useSharedValue<AvatarPoke | null>(null);
  const pokeProgress = useSharedValue(1);
  const awakeTarget = useRef(0);
  const moving = clock !== "still";
  const pool = avatarClipPool(state, size, mode);
  const poolKey = pool.join();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- eases the UI thread's motion in and out while visible; snaps still offscreen so no display-link work runs invisibly
  useEffect(() => {
    const target = clock === "running" ? 1 : 0;
    if (!activeSurface) {
      cancelAnimation(awake);
      cancelAnimation(pokeProgress);
      awake.value = 0;
      poke.value = null;
      pokeProgress.value = 1;
      awakeTarget.current = 0;
      return;
    }
    if (awakeTarget.current === target) return;
    awakeTarget.current = target;
    awake.value = withTiming(target, {
      duration: AWAKE_MS,
      easing: Easing.inOut(Easing.cubic),
    });
  }, [clock, activeSurface, awake, poke, pokeProgress]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels one-shot UI-thread animations if the avatar unmounts mid-flight
  useEffect(
    () => () => {
      cancelAnimation(awake);
      cancelAnimation(pokeProgress);
    },
    [awake, pokeProgress],
  );
  const [stretch, setStretch] = useState(0);
  const planned = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- plans the UI thread's clip timeline from the shared wall clock; parked avatars sleep between resting blinks
  useEffect(() => {
    if (!moving) return;
    const now = sharedSeconds();
    const from = planned.current ? avatarSchedulePose(schedule.value, now) : undefined;
    planned.current = true;
    const nextSchedule = avatarSharedSchedule(poolKey.split(","), identity, now, from);
    schedule.value = nextSchedule;
    let blinkTimer: ReturnType<typeof setTimeout> | null = null;
    if (clock === "parked") {
      const runParkedBlink = () => {
        const current = sharedSeconds();
        const window = avatarNextRestingBlink(nextSchedule, current);
        if (!window) {
          cancelAnimation(seconds);
          seconds.value = current;
          return;
        }
        if (current < window.start) {
          cancelAnimation(seconds);
          seconds.value = current;
          blinkTimer = setTimeout(runParkedBlink, Math.max(1, (window.start - current) * 1000));
          return;
        }
        const remaining = window.end - current;
        seconds.value = current;
        seconds.value = withTiming(window.end, {
          duration: Math.max(16, remaining * 1000),
          easing: Easing.linear,
        });
        blinkTimer = setTimeout(runParkedBlink, Math.max(16, remaining * 1000 + 16));
      };
      runParkedBlink();
    } else {
      seconds.value = now;
      seconds.value = withTiming(now + LIFE_RUN_SECONDS, {
        duration: LIFE_RUN_SECONDS * 1000,
        easing: Easing.linear,
      });
    }
    // Each stretch plans the next, so the timeline never runs out.
    const stretchTimer = setTimeout(() => setStretch((count) => count + 1), untilNextStretchMs());
    return () => {
      clearTimeout(stretchTimer);
      if (blinkTimer !== null) clearTimeout(blinkTimer);
      cancelAnimation(seconds);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each new stretch plans the next minute of the timeline
  }, [clock, moving, poolKey, identity, schedule, seconds, stretch]);
  return { seconds, awake, schedule, poke, pokeProgress };
}

/** Plays the next reaction on its own 0–1 clock on the UI thread. */
function usePoke(life: AvatarLife, enabled: boolean) {
  const next = useRef(0);
  return () => {
    if (!enabled) return;
    const kind = AVATAR_POKES[next.current % AVATAR_POKES.length]!;
    next.current += 1;
    life.poke.set(kind);
    life.pokeProgress.set(0);
    life.pokeProgress.set(
      withTiming(1, {
        duration: AVATAR_POKE_SECONDS[kind] * 1000,
        easing: Easing.linear,
      }),
    );
  };
}

/** A hop (Rakazo's bounce) each time the bot's state changes, as its avatar notices. */
function useHopOnChange(activity: MatterBotActivity, poke: () => void) {
  const previous = useRef(activity);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a state change from the server plays one UI-thread hop
  useEffect(() => {
    if (previous.current === activity) return;
    previous.current = activity;
    poke();
  }, [activity, poke]);
}

/** True for a moment after a bot goes back to rest, so its pose eases home before it stills. */
function useSettling(state: AvatarLifeState, enabled: boolean): boolean {
  const [settledAt, setSettledAt] = useState<AvatarLifeState>(state);
  const [settling, setSettling] = useState(false);
  if (settledAt !== state) {
    setSettledAt(state);
    setSettling(enabled && state === "idle");
  }
  if (!enabled && settling) {
    setSettling(false);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the settle after its fixed time
  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), AVATAR_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settling]);
  return settling;
}

function subscribeAppState(onChange: () => void) {
  const subscription = AppState.addEventListener("change", onChange);
  return () => subscription.remove();
}
const appIsActive = () => AppState.currentState === "active";
const noFocus = () => () => undefined;

/** On the visible screen of a foreground app; a screen behind the shown one stills its avatars. */
function useAvatarOnScreen(): boolean {
  const foreground = useSyncExternalStore(subscribeAppState, appIsActive);
  const navigation = use(NavigationContext);
  const focused = useSyncExternalStore(
    navigation
      ? (listener) => {
          const offFocus = navigation.addListener("focus", listener);
          const offBlur = navigation.addListener("blur", listener);
          return () => {
            offFocus();
            offBlur();
          };
        }
      : noFocus,
    () => navigation?.isFocused() ?? true,
  );
  return foreground && focused;
}
