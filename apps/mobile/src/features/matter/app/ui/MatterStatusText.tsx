import {
  STATUS_TEXT_MOTION,
  type StatusTextGlide,
} from "@t3tools/client-runtime/matter/status-text";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
  type ComponentType,
  type ReactNode,
} from "react";
import {
  I18nManager,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type TextStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { MText, type MatterTextVariant } from "./MText";
import {
  layoutStatusTextChange,
  statusTextMeasures,
  type StatusTextChange,
  type StatusTextRun,
} from "./statusTextLayout";

const { sweep, reducedFadeMs, hurryRate } = STATUS_TEXT_MOTION;
const ease = (points: readonly [number, number, number, number]) => Easing.bezierFn(...points);
const SWEEP_EASE = ease(sweep.easing);
// The front runs this far ahead of the middle of its soft edge, as status-text.css draws it.
const EDGE_AHEAD = 2;
const EDGE_BEHIND = sweep.edgePx - EDGE_AHEAD;
const GLINT_BEHIND = sweep.glintPx - EDGE_AHEAD;
// iOS has no text mask to animate without a native build, so a soft edge is a few copies of the
// words, each cut by a window that moves by transform alone. Each step adds an equal share of ink.
const EDGE_STEPS = [1, 2, 3, 4];
const GLINT_STEPS = [1, 2, 3];
const shareOf = (step: number, count: number) => 1 / (count - step + 1);

type Stage =
  | { readonly kind: "rest" }
  | { readonly kind: "measure"; readonly to: string }
  | { readonly kind: "sweep"; readonly to: string; readonly change: StatusTextChange }
  | { readonly kind: "fade"; readonly to: string };

export interface StatusTextOverProps {
  readonly text: string;
  readonly width: number;
  /** The glint's ink. */
  readonly color: ColorValue;
}

const REST: Stage = { kind: "rest" };

/**
 * A live status phrase that changes in place: words both phrases share hold and glide, and one
 * front sweeps the changed ones in behind a glint. The rules are web's (`status-text`); this draws
 * them on the UI thread, by transform and opacity only. It fills its row and draws for the eye:
 * the owner gives VoiceOver the plain phrase.
 */
export function MatterStatusText(props: {
  readonly text: string;
  readonly variant?: MatterTextVariant;
  readonly color: ColorValue;
  /** The ink of the glint that trails the front. */
  readonly glint: ColorValue;
  readonly style?: StyleProp<TextStyle>;
  /** False while nobody can see it: a change then simply shows. */
  readonly animate?: boolean;
  /** Drawn over the resting phrase; it fades out for a change and back in after it. */
  readonly over?: ComponentType<StatusTextOverProps>;
}) {
  const { text, animate = true, over: Over } = props;
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(text);
  const [stage, setStage] = useState<Stage>(REST);
  const [width, setWidth] = useState(0);
  const line = useRef<ComponentRef<typeof View>>(null);
  const measures = useRef<ComponentRef<typeof View>>(null);
  const elapsed = useSharedValue(0);
  const over = useSharedValue(1);

  // Only the newest phrase is played: whatever came during a change is read as it ends.
  if (stage.kind === "rest" && text !== shown) {
    if (animate) {
      setStage({ kind: reduced ? "fade" : "measure", to: text });
    } else setShown(text);
  }

  const style = [props.style, { color: props.color }];
  const word = (value: string, extra?: StyleProp<TextStyle>) => (
    <MText variant={props.variant ?? "body"} numberOfLines={1} style={[style, extra]}>
      {value}
    </MText>
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the native layout of the hidden words before they are drawn
  useLayoutEffect(() => {
    if (stage.kind !== "measure") return;
    const lineWidth = line.current?.getBoundingClientRect().width ?? 0;
    const widths = Array.from(
      measures.current?.children ?? [],
      (element) => element.getBoundingClientRect().width,
    );
    const whole = I18nManager.isRTL || lineWidth === 0 || widths.some((value) => !(value > 0));
    setStage(
      whole
        ? { kind: "fade", to: stage.to }
        : {
            kind: "sweep",
            to: stage.to,
            change: layoutStatusTextChange(shown, stage.to, widths, lineWidth),
          },
    );
  }, [shown, stage]);

  const playing = stage.kind === "sweep" || stage.kind === "fade" ? stage : null;
  const totalMs = stage.kind === "sweep" ? stage.change.totalMs : reducedFadeMs;
  const hurry = playing !== null && text !== playing.to;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the change's UI-thread clock with the commit that draws its first frame
  useLayoutEffect(() => {
    if (playing === null) return;
    const settle = () => {
      setShown(playing.to);
      setStage(REST);
    };
    elapsed.set(0);
    over.set(withTiming(0, { duration: 80, reduceMotion: ReduceMotion.Never }));
    elapsed.set(run(totalMs, totalMs, settle));
    return () => cancelAnimation(elapsed);
  }, [elapsed, over, playing, totalMs]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- speeds the running UI-thread clock up when a newer phrase waits
  useEffect(() => {
    if (!hurry || playing === null) return;
    const settle = () => {
      setShown(playing.to);
      setStage(REST);
    };
    const left = Math.max(0, totalMs - elapsed.get());
    elapsed.set(run(totalMs, left / hurryRate, settle));
  }, [elapsed, hurry, playing, totalMs]);
  const resting = stage.kind === "rest";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings the resting glint back on the UI thread once the words have settled
  useEffect(() => {
    if (resting) over.set(withTiming(1, { duration: 160, reduceMotion: ReduceMotion.Never }));
  }, [over, resting]);
  const overStyle = useAnimatedStyle(() => ({ opacity: over.get() }));

  const drawn = playing?.to ?? shown;
  return (
    <View ref={line} style={styles.line}>
      <View
        style={styles.hug}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        collapsable={false}
      >
        {/* Sizes the row through a change, and is the phrase itself at rest. */}
        {word(drawn, playing === null ? null : styles.hidden)}
      </View>
      {Over && width > 0 ? (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, overStyle]}>
          <Over text={shown} width={width} color={props.glint} />
        </Animated.View>
      ) : null}
      {stage.kind === "measure" ? (
        <View ref={measures} pointerEvents="none" style={styles.measures} collapsable={false}>
          {statusTextMeasures(shown, stage.to).map((value, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the list is read back by position
            <View key={index} collapsable={false}>
              {word(value)}
            </View>
          ))}
        </View>
      ) : null}
      {stage.kind === "sweep" ? (
        <Sweep
          change={stage.change}
          elapsed={elapsed}
          draw={(run, ink) =>
            word(run.text, [
              styles.run,
              { left: run.left },
              run.width === null ? null : { width: run.width },
              ink ? { color: props.glint } : null,
            ])
          }
        />
      ) : null}
      {stage.kind === "fade" ? (
        <>
          <Fade elapsed={elapsed} to={0}>
            {word(shown)}
          </Fade>
          <Fade elapsed={elapsed} to={1}>
            {word(stage.to)}
          </Fade>
        </>
      ) : null}
    </View>
  );
}

/** The change's clock, in its own milliseconds. */
function run(toMs: number, duration: number, settle: () => void) {
  return withTiming(
    toMs,
    { duration, easing: Easing.linear, reduceMotion: ReduceMotion.Never },
    (finished) => {
      "worklet";
      if (finished) scheduleOnRN(settle);
    },
  );
}

function Fade(props: {
  readonly elapsed: SharedValue<number>;
  readonly to: 0 | 1;
  readonly children: ReactNode;
}) {
  const { elapsed, to } = props;
  const style = useAnimatedStyle(() => {
    const progress = Math.min(1, elapsed.get() / reducedFadeMs);
    return { opacity: to === 1 ? progress : 1 - progress };
  });
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      {props.children}
    </Animated.View>
  );
}

function Sweep(props: {
  readonly change: StatusTextChange;
  readonly elapsed: SharedValue<number>;
  readonly draw: (run: StatusTextRun, glint: boolean) => ReactNode;
}) {
  const { change, elapsed, draw } = props;
  const place = { elapsed, from: change.from, to: change.to, sweepMs: change.sweepMs };
  const layer = (runs: ReadonlyArray<StatusTextRun>, glint: boolean) =>
    runs.map((item) => (
      <View key={item.left} style={StyleSheet.absoluteFill}>
        {draw(item, glint)}
      </View>
    ));
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {change.was.length === 0
        ? null
        : EDGE_STEPS.map((step) => {
            const at = 1 - (step - 0.5) / EDGE_STEPS.length;
            return (
              <Window
                key={`was:${step}`}
                {...place}
                opacity={shareOf(step, EDGE_STEPS.length)}
                left={EDGE_AHEAD - sweep.edgePx * at}
                right={null}
              >
                {layer(change.was, false)}
              </Window>
            );
          })}
      {change.now.length === 0
        ? null
        : EDGE_STEPS.map((step) => {
            const at = 1 - (step - 0.5) / EDGE_STEPS.length;
            return (
              <Window
                key={`now:${step}`}
                {...place}
                opacity={shareOf(step, EDGE_STEPS.length)}
                left={null}
                right={sweep.edgePx * at - EDGE_BEHIND}
              >
                {layer(change.now, false)}
              </Window>
            );
          })}
      {change.now.length === 0
        ? null
        : GLINT_STEPS.map((step) => {
            const reach = 1 - (step - 0.5) / GLINT_STEPS.length;
            return (
              <Window
                key={`glint:${step}`}
                {...place}
                opacity={shareOf(step, GLINT_STEPS.length)}
                left={-EDGE_BEHIND - (GLINT_BEHIND - EDGE_BEHIND) * reach}
                right={sweep.edgePx * reach - EDGE_BEHIND}
              >
                {layer(change.now, true)}
              </Window>
            );
          })}
      {change.held.map((item) => (
        <Held key={item.left} elapsed={elapsed} movePx={item.movePx} glide={item.glide}>
          {draw(item, false)}
        </Held>
      ))}
    </View>
  );
}

/** Shows its words only between two edges that ride the front; a null edge is open. */
function Window(props: {
  readonly elapsed: SharedValue<number>;
  readonly from: number;
  readonly to: number;
  readonly sweepMs: number;
  readonly opacity: number;
  readonly left: number | null;
  readonly right: number | null;
  readonly children: ReactNode;
}) {
  const { elapsed, from, to, sweepMs } = props;
  // Longer than the whole travel, so an open edge never reaches the words.
  const open = to - from + sweep.glintPx * 2 + Math.abs(from);
  const left = props.left ?? (props.right ?? 0) - open;
  const width = (props.right ?? left + open) - left;
  const cut = useAnimatedStyle(() => {
    const front = from + (to - from) * SWEEP_EASE(Math.min(1, elapsed.get() / sweepMs));
    return { transform: [{ translateX: front + left }] };
  });
  const hold = useAnimatedStyle(() => {
    const front = from + (to - from) * SWEEP_EASE(Math.min(1, elapsed.get() / sweepMs));
    return { transform: [{ translateX: -front - left }] };
  });
  return (
    <Animated.View style={[styles.window, { width, opacity: props.opacity }, cut]}>
      <Animated.View style={[styles.words, { width: open }, hold]}>{props.children}</Animated.View>
    </Animated.View>
  );
}

function Held(props: {
  readonly elapsed: SharedValue<number>;
  readonly movePx: number;
  readonly glide: StatusTextGlide | null;
  readonly children: ReactNode;
}) {
  const { elapsed, movePx, glide } = props;
  const [curve] = useState(() => (glide ? ease(glide.easing) : null));
  const ms = glide?.ms ?? 1;
  const delayMs = glide?.delayMs ?? 0;
  const style = useAnimatedStyle(() => {
    if (curve === null) return { transform: [{ translateX: 0 }] };
    const progress = curve(Math.min(1, Math.max(0, (elapsed.get() - delayMs) / ms)));
    return { transform: [{ translateX: -movePx * (1 - progress) }] };
  });
  return <Animated.View style={[StyleSheet.absoluteFill, style]}>{props.children}</Animated.View>;
}

const styles = StyleSheet.create({
  line: { flex: 1, minWidth: 0 },
  hug: { alignSelf: "flex-start", maxWidth: "100%" },
  hidden: { opacity: 0 },
  // Wide enough that no phrase is cut, and no taller than nothing.
  measures: {
    position: "absolute",
    top: 0,
    left: 0,
    width: 4000,
    height: 0,
    overflow: "hidden",
    alignItems: "flex-start",
  },
  run: { position: "absolute", top: 0 },
  window: { position: "absolute", top: 0, bottom: 0, left: 0, overflow: "hidden" },
  words: { position: "absolute", top: 0, bottom: 0, left: 0 },
});
