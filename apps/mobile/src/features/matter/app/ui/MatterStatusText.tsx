import {
  STATUS_TEXT_MOTION,
  statusTextGlide,
  statusTextStaggerMs,
  type StatusTextGlide,
} from "@t3tools/client-runtime/matter/status-text";
import {
  useCallback,
  useEffect,
  useEffectEvent,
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
  withDelay,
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

const { sweep, reducedFadeMs, holdMs } = STATUS_TEXT_MOTION;
const ease = (points: readonly [number, number, number, number]) => Easing.bezierFn(...points);
const SWEEP_EASE = ease(sweep.easing);
// The front runs this far ahead of the middle of its soft edge, as status-text.css draws it.
const EDGE_AHEAD = 2;
const EDGE_BEHIND = sweep.edgePx - EDGE_AHEAD;
const GLINT_BEHIND = sweep.glintPx - EDGE_AHEAD;
// iOS has no text mask to animate without a native build, so a soft edge is a few copies of the
// words, each cut by a window that moves by transform alone. Each step adds an equal share of ink.
const EDGE_STEPS = [1, 2, 3, 4, 5, 6];
const GLINT_STEPS = [1, 2, 3];
const shareOf = (step: number, count: number) => 1 / (count - step + 1);

type Stage =
  | { readonly kind: "rest" }
  | { readonly kind: "measure"; readonly to: string }
  | {
      readonly kind: "sweep";
      readonly to: string;
      readonly change: StatusTextChange;
      readonly waitMs: number;
      readonly widths: Widths;
    }
  | { readonly kind: "fade"; readonly to: string; readonly widths: Widths | null };

/** How wide the old phrase and the new one stand. */
interface Widths {
  readonly was: number;
  readonly now: number;
}

export interface StatusTextOverProps {
  readonly width: number;
  /** The phrase in the glint's ink. */
  readonly children: ReactNode;
}

const TRAIL_GAP = 8;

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
  /** False once the phrase is final (done, failed, needs you): it then waits for nothing. */
  readonly live?: boolean;
  /** What follows the words (a clock): it glides to its new place as a held word does. */
  readonly trailing?: ReactNode;
  /** A phrase started to come up, so what belongs to it can change with it. */
  readonly onChange?: (text: string) => void;
  /** Drawn over the resting phrase; it fades out for a change and back in after it. */
  readonly over?: ComponentType<StatusTextOverProps>;
}) {
  const { text, animate = true, live = true, over: Over } = props;
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(text);
  const [stage, setStage] = useState<Stage>(REST);
  const [width, setWidth] = useState(0);
  const line = useRef<ComponentRef<typeof View>>(null);
  const measures = useRef<ComponentRef<typeof View>>(null);
  const trail = useRef<ComponentRef<typeof View>>(null);
  const over = useSharedValue(1);

  const heldUntil = useRef(0);
  // Read as the phrase comes up: a later change of `live` leaves its hold alone.
  const holdShown = useEffectEvent(() => {
    heldUntil.current = live ? performance.now() + holdMs : 0;
  });
  const start = () => setStage({ kind: "measure", to: text });
  // A final phrase waits for nothing, and nothing waits for it.
  const [shownLive, setShownLive] = useState(live);
  if (text === shown && shownLive !== live) setShownLive(live);

  if (
    stage.kind === "rest"
      ? text !== shown && !(animate && live && shownLive)
      : !live && text !== stage.to
  ) {
    // What a final phrase interrupts is shown as if it had ended.
    if (stage.kind === "sweep" || stage.kind === "fade") setShown(stage.to);
    if (animate) start();
    else {
      setShown(text);
      setStage(REST);
    }
  }

  // oxlint-disable-next-line react/exhaustive-effect-dependencies, t3code/no-unreasoned-state-sync -- a clock: it starts over as each phrase comes up
  useEffect(() => holdShown(), [shown]);

  const begun = useEffectEvent((to: string) => props.onChange?.(to));
  const play = useEffectEvent(start);
  const waits = stage.kind === "rest" && live && animate && text !== shown;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer: the newest phrase starts once the one on screen has had its time
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(play, Math.max(0, heldUntil.current - performance.now()));
    return () => clearTimeout(timer);
  }, [waits]);

  const style = [props.style, { color: props.color }];
  const word = (value: string, extra?: StyleProp<TextStyle>) => (
    <MText variant={props.variant ?? "body"} numberOfLines={1} style={[style, extra]}>
      {value}
    </MText>
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the native layout of the hidden words before they are drawn
  useLayoutEffect(() => {
    if (stage.kind !== "measure") return;
    const trailWidth = trail.current?.getBoundingClientRect().width ?? 0;
    const lineWidth = Math.max(
      0,
      (line.current?.getBoundingClientRect().width ?? 0) -
        (trailWidth > 0 ? trailWidth + TRAIL_GAP : 0),
    );
    const widths = Array.from(
      measures.current?.children ?? [],
      (element) => element.getBoundingClientRect().width,
    );
    const unmeasured = lineWidth === 0 || widths.some((value) => !(value > 0));
    const change = unmeasured ? null : layoutStatusTextChange(shown, stage.to, widths, lineWidth);
    setStage(
      reduced || I18nManager.isRTL || change === null
        ? {
            kind: "fade",
            to: stage.to,
            widths: I18nManager.isRTL ? null : (change?.phrases ?? null),
          }
        : {
            kind: "sweep",
            to: stage.to,
            change,
            waitMs: live ? statusTextStaggerMs(performance.now()) : 0,
            widths: change.phrases,
          },
    );
    begun(stage.to);
  }, [live, reduced, shown, stage]);

  const playing = stage.kind === "sweep" || stage.kind === "fade" ? stage : null;
  const settle = useCallback((to: string) => {
    setShown(to);
    setStage(REST);
  }, []);
  const resting = stage.kind === "rest";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fades the resting glint on the UI thread as a change starts and once it has settled
  useEffect(() => {
    over.set(
      withTiming(resting ? 1 : 0, {
        duration: resting ? 160 : 80,
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [over, resting]);
  const overStyle = useAnimatedStyle(() => ({ opacity: over.get() }));

  const drawn = playing?.to ?? shown;
  const { trailing } = props;
  const widths = playing?.widths ?? null;
  return (
    <View ref={line} style={trailing === undefined ? styles.line : styles.trailed}>
      <View style={trailing ? styles.trailRow : null}>
        <View
          style={styles.hug}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          collapsable={false}
        >
          {/* Sizes the row through a change, and is the phrase itself at rest. */}
          {word(drawn, playing === null ? null : styles.hidden)}
        </View>
        {trailing ? (
          <View ref={trail} collapsable={false} style={widths === null ? null : styles.hidden}>
            {trailing}
          </View>
        ) : null}
      </View>
      {Over && width > 0 ? (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, overStyle]}>
          <Over width={width}>{word(shown, { width, color: props.glint })}</Over>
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
      {playing ? (
        <Play
          key={playing.to}
          to={playing.to}
          waitMs={playing.kind === "sweep" ? playing.waitMs : 0}
          totalMs={playing.kind === "sweep" ? playing.change.totalMs : reducedFadeMs}
          onSettle={settle}
        >
          {(elapsed) => {
            const trails =
              trailing && widths ? (
                <Trail
                  elapsed={elapsed}
                  widths={widths}
                  change={playing.kind === "sweep" ? playing.change : null}
                >
                  {trailing}
                </Trail>
              ) : null;
            return playing.kind === "sweep" ? (
              <>
                <Sweep
                  change={playing.change}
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
                {trails}
              </>
            ) : (
              <>
                <Fade elapsed={elapsed} to={0}>
                  {word(shown)}
                </Fade>
                <Fade elapsed={elapsed} to={1}>
                  {word(playing.to)}
                </Fade>
                {trails}
              </>
            );
          }}
        </Play>
      ) : null}
    </View>
  );
}

/** What follows the words through a change: it moves with them, or cross-fades where none sweep. */
function Trail(props: {
  readonly elapsed: SharedValue<number>;
  readonly widths: Widths;
  readonly change: StatusTextChange | null;
  readonly children: ReactNode;
}) {
  const { change, elapsed, widths } = props;
  const at = (width: number, child: ReactNode) => (
    <View style={[styles.trail, { left: width + TRAIL_GAP }]}>{child}</View>
  );
  if (change === null) {
    return (
      <>
        <Fade elapsed={elapsed} to={0}>
          {at(widths.was, props.children)}
        </Fade>
        <Fade elapsed={elapsed} to={1}>
          {at(widths.now, props.children)}
        </Fade>
      </>
    );
  }
  const movePx = widths.now - widths.was;
  const trail = at(widths.now, props.children);
  // Closing up, it waits until the front has cleared the old words, as a held word does.
  return movePx > 0 ? (
    <Pushed elapsed={elapsed} movePx={movePx} change={change}>
      {trail}
    </Pushed>
  ) : (
    <Held elapsed={elapsed} movePx={movePx} glide={statusTextGlide(movePx, change.sweepMs)}>
      {trail}
    </Held>
  );
}

/** Makes room as the new words come in: the sweep's own front carries it, always a little ahead. */
function Pushed(props: {
  readonly elapsed: SharedValue<number>;
  readonly movePx: number;
  readonly change: StatusTextChange;
  readonly children: ReactNode;
}) {
  const { elapsed, movePx } = props;
  const { from, phrases, sweepMs, to } = props.change;
  const share = (to - from) / (phrases.now - from);
  const style = useAnimatedStyle(() => {
    const done = Math.min(1, share * SWEEP_EASE(Math.min(1, elapsed.get() / sweepMs)));
    return { transform: [{ translateX: -movePx * (1 - done * done * (3 - 2 * done)) }] };
  });
  return <Animated.View style={[StyleSheet.absoluteFill, style]}>{props.children}</Animated.View>;
}

/**
 * One change's UI-thread clock, in its own milliseconds. It mounts with the change, so the first
 * frame reads 0 and never the end of the change before it.
 */
function Play(props: {
  readonly to: string;
  readonly totalMs: number;
  /** Holds the old phrase this long first. */
  readonly waitMs: number;
  readonly onSettle: (to: string) => void;
  readonly children: (elapsed: SharedValue<number>) => ReactNode;
}) {
  const { to, totalMs, waitMs, onSettle } = props;
  const elapsed = useSharedValue(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the change's UI-thread clock
  useLayoutEffect(() => {
    elapsed.set(
      withDelay(
        waitMs,
        withTiming(
          totalMs,
          { duration: totalMs, easing: Easing.linear, reduceMotion: ReduceMotion.Never },
          (finished) => {
            "worklet";
            if (finished) scheduleOnRN(onSettle, to);
          },
        ),
        ReduceMotion.Never,
      ),
    );
    return () => cancelAnimation(elapsed);
  }, [elapsed, onSettle, to, totalMs, waitMs]);
  return props.children(elapsed);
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

/**
 * Where a band of the soft edge starts, as a share of it. The bands sit side by side: a translucent
 * ink (`secondaryLabel`) would darken where they overlap.
 */
function edgeAt(step: number) {
  return 1 - (step - 0.5) / EDGE_STEPS.length;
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
            const last = step === EDGE_STEPS.length;
            return (
              <Window
                key={`was:${step}`}
                {...place}
                opacity={step / EDGE_STEPS.length}
                left={EDGE_AHEAD - sweep.edgePx * edgeAt(step)}
                right={last ? null : EDGE_AHEAD - sweep.edgePx * edgeAt(step + 1)}
              >
                {layer(change.was, false)}
              </Window>
            );
          })}
      {change.now.length === 0
        ? null
        : EDGE_STEPS.map((step) => {
            const last = step === EDGE_STEPS.length;
            return (
              <Window
                key={`now:${step}`}
                {...place}
                opacity={step / EDGE_STEPS.length}
                left={last ? null : sweep.edgePx * edgeAt(step + 1) - EDGE_BEHIND}
                right={sweep.edgePx * edgeAt(step) - EDGE_BEHIND}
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
  trailed: { alignSelf: "stretch", minWidth: 0 },
  trailRow: { flexDirection: "row", alignItems: "center", gap: TRAIL_GAP },
  trail: { position: "absolute", top: 0, bottom: 0, justifyContent: "center" },
  hug: { alignSelf: "flex-start", maxWidth: "100%", flexShrink: 1 },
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
