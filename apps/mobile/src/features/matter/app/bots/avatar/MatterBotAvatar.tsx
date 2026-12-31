import { NavigationContext } from "@react-navigation/native";
import type {
  MatterBotActivity,
  MatterBotAvatar as Value,
} from "@t3tools/contracts/matterNativeBots";
import {
  avatarHash,
  createBotSim,
  createStatePlayer,
  defaultMatterBotAvatar,
  makeAppearance,
  matterBotAvatarColorHex,
  matterBotAvatarShapeKey,
  matterBotAvatarState,
  renderFrame,
  shapeToBody,
  type SvgNode,
  type MatterBotAvatarState,
} from "@t3tools/client-runtime/matter/bot-avatar";
import {
  memo,
  use,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  useId,
  createElement,
  type ReactNode,
} from "react";
import { AppState, Pressable, StyleSheet, useColorScheme, View, Text } from "react-native";
import Animated, { useReducedMotion, FadeIn } from "react-native-reanimated";
import Svg, {
  G,
  Defs,
  Path,
  Mask,
  Use,
  Circle,
  Rect,
  ClipPath,
  Ellipse,
  Line,
  Polygon,
  Polyline,
} from "react-native-svg";
import type { AvatarMotionMode } from "./spec";

const elements = {
  g: G,
  defs: Defs,
  path: Path,
  mask: Mask,
  use: Use,
  circle: Circle,
  rect: Rect,
  clipPath: ClipPath,
  ellipse: Ellipse,
  line: Line,
  polygon: Polygon,
  polyline: Polyline,
};
function nativeNode(node: SvgNode, index: number): ReactNode {
  const Type = elements[node.tag as keyof typeof elements];
  if (!Type) return null;
  const attrs = Object.fromEntries(
    Object.entries(node.attrs).map(([key, value]) => [
      key.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase()),
      value,
    ]),
  );
  return createElement(
    Type as React.ElementType,
    { key: index, ...attrs },
    ...node.children.map(nativeNode),
  );
}
/** The canvas against the body it leaves room around. */
const BLEED = 1.365;

interface Engine {
  identity: string;
  compact: boolean;
  body: string;
  state: MatterBotAvatarState;
  sim: ReturnType<typeof createBotSim>;
  player: ReturnType<typeof createStatePlayer>;
  steppedAt: number;
}
/** One engine a bot, so its moving `bleed` faces (the tile, the working row) change together. */
const sharedEngines = new Map<string, Engine>();

export interface MatterBotAvatarProps {
  avatar: Value;
  identity: string;
  size: number;
  /** The body fills `size` itself, and its ears and looks draw past it, over white eyes. */
  bleed?: boolean;
  activity: MatterBotActivity;
  motion?: AvatarMotionMode;
  ground?: string;
  pokeable?: boolean;
  state?: MatterBotAvatarState;
}
export const MatterBotAvatar = memo(function MatterBotAvatar({
  avatar,
  identity,
  size,
  bleed = false,
  activity,
  motion = "lazy",
  pokeable,
  state = matterBotAvatarState(activity),
}: MatterBotAvatarProps) {
  const visible = useAvatarOnScreen();
  const reduced = useReducedMotion();
  const animate = visible && !reduced && motion !== "static";
  const mascot = avatar.kind === "mascot" ? avatar : defaultMatterBotAvatar(identity);
  const dark = useColorScheme() === "dark";
  const ink = matterBotAvatarColorHex(state === "sleeping" ? "gray" : mascot.color, dark);
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const body = shapeToBody(matterBotAvatarShapeKey(mascot.shape));
  const engine = useRef<Engine | null>(null);
  const played = useRef(0);
  const [poke, setPoke] = useState(0);
  const [frame, setFrame] = useState(() =>
    renderFrame(createBotSim({ body }).frame(), makeAppearance(ink), size, id),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Step the engine only while the native screen is foregrounded.
  useEffect(() => {
    const compact = size < 48 && !bleed;
    if (
      !engine.current ||
      engine.current.identity !== identity ||
      engine.current.compact !== compact
    ) {
      const shared = bleed && motion !== "static";
      const sim = createBotSim({ body });
      engine.current = (shared ? sharedEngines.get(identity) : undefined) ?? {
        identity,
        compact,
        body,
        state,
        sim,
        player: createStatePlayer(sim, state, { seed: avatarHash(identity), isCompact: compact }),
        steppedAt: 0,
      };
      if (shared) sharedEngines.set(identity, engine.current);
    }
    const live = engine.current;
    const { sim, player } = live;
    if (live.body !== body) {
      sim.setBody(body);
      live.body = body;
    }
    if (live.state !== state) {
      player.setState(live.state === "sleeping" && state === "idle" && animate ? "waking" : state);
      live.state = state;
    }
    const paint = makeAppearance(ink);
    let raf = 0,
      timer: ReturnType<typeof setTimeout> | undefined;
    let start = performance.now(),
      last = start;
    if (poke !== played.current && animate)
      sim.poke((["spin", "bounce", "nod"] as const)[poke % 3]!);
    played.current = poke;
    function draw() {
      setFrame(renderFrame(sim.frame(), paint, size, id));
    }
    function tick(now: number) {
      if (now - last >= 32) {
        const dt = Math.min(Math.max(0, now - Math.max(last, live.steppedAt)) / 1000, 0.1);
        last = now;
        live.steppedAt = now;
        const before = player.state;
        player.advance(dt);
        if (before !== player.state) start = now;
        sim.advance(dt);
        draw();
      }
      if ((player.state === "idle" || player.state === "sleeping") && now - start > 1400) {
        if (motion === "live" && player.state === "idle")
          timer = setTimeout(
            () => {
              sim.blink();
              start = last = performance.now();
              raf = requestAnimationFrame(tick);
            },
            2800 + Math.random() * 3700,
          );
        return;
      }
      raf = requestAnimationFrame(tick);
    }
    if (!animate) {
      for (let i = 0; i < 30; i++) {
        player.advance(1 / 60);
        sim.advance(1 / 60);
      }
    }
    draw();
    if (animate) raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [animate, bleed, body, id, identity, ink, motion, poke, size, state]);
  const canvas = bleed ? size * BLEED : size;
  const face = (
    <Animated.View
      entering={animate && motion === "live" ? FadeIn.duration(420) : undefined}
      style={{ width: size, height: size }}
    >
      {bleed && !dark ? (
        <View style={[styles.eyes, { inset: size * 0.2, borderRadius: size * 0.3 }]} />
      ) : null}
      <Svg
        width={canvas}
        height={canvas}
        style={bleed ? { margin: (size - canvas) / 2 } : undefined}
        viewBox={`${size * 0.08} ${size * 0.08} ${size * 0.84} ${size * 0.84}`}
      >
        {frame.children.map(nativeNode)}
      </Svg>
      {state === "sleeping" ? (
        <Text
          accessible={false}
          style={{
            position: "absolute",
            top: -size * 0.1,
            right: 0,
            fontSize: size * 0.22,
            color: ink,
          }}
        >
          z z Z
        </Text>
      ) : null}
    </Animated.View>
  );
  return pokeable ? (
    <Pressable accessible={false} onPress={() => setPoke((n) => n + 1)}>
      {face}
    </Pressable>
  ) : (
    <View pointerEvents="none">{face}</View>
  );
});
const styles = StyleSheet.create({ eyes: { position: "absolute", backgroundColor: "#F8F8F8" } });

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
