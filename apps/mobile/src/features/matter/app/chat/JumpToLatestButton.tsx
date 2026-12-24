import { useJumpLabel } from "./useJumpLabel";
import type { ChatScrollState } from "@t3tools/client-runtime/matter/chat-scroll";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../../../native/native-glass";
import { GlassControl } from "../ui/GlassMaterial";
import { tapHaptic } from "../ui/haptics";
import { MText } from "../ui/MText";
import { MSymbol } from "../ui/MSymbol";
import { MatterColors, MatterSpace } from "../ui/tokens";
import { MATTER_REDUCED_FADE_MS, MATTER_SPRING, matterSpring, useMatterMotion } from "./chatMotion";

/** Its height in the row over the composer, whose hit target is still 44pt. */
const ROW_DISC = 36;

const JUMP_EASE = Easing.out(Easing.cubic);
const JUMP_FADE = {
  duration: MATTER_REDUCED_FADE_MS,
  easing: JUMP_EASE,
  reduceMotion: ReduceMotion.Never,
} as const;

export function JumpToLatestButton(props: {
  readonly pill: ChatScrollState["pill"];
  readonly onPress: () => void;
  /** Beside the live line or the work capsule: the arrow alone, with a dot for a new message. */
  readonly quiet?: boolean;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const visible = props.pill !== null;
  // A leaving pill keeps the label it had.
  const [lastPill, setLastPill] = useState(props.pill);
  if (props.pill !== null && props.pill !== lastPill) setLastPill(props.pill);
  const pill = props.pill ?? lastPill;
  const label = useJumpLabel(pill);
  const size = props.quiet === undefined ? MatterSpace.hit : ROW_DISC;
  const worded = !props.quiet && (props.quiet === undefined || pill === "new" || pill === "input");
  const frame = { minWidth: size, height: size };
  const Surface = props.quiet === undefined ? GlassControl : RowFill;
  const [mounted, setMounted] = useState(visible);
  if (visible && !mounted) setMounted(true);
  // In the row it takes room only while it shows.
  if (props.quiet !== undefined && !mounted && !visible) return null;
  return (
    <View pointerEvents={visible ? "auto" : "none"} style={[frame, props.style]}>
      {mounted ? (
        <Presence
          visible={visible}
          onGone={() => setMounted(false)}
          look={props.quiet === undefined ? "glass" : "disc"}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityElementsHidden={!visible}
            importantForAccessibility={visible ? "yes" : "no-hide-descendants"}
            hitSlop={(MatterSpace.hit - size) / 2}
            onPress={() => {
              tapHaptic();
              props.onPress();
            }}
            style={({ pressed }) =>
              pressed && (props.quiet !== undefined || !NATIVE_LIQUID_GLASS_SUPPORTED)
                ? styles.pressed
                : null
            }
          >
            <Surface
              radius={size / 2}
              style={[styles.circle, frame, worded ? null : styles.disc]}
              overlay={
                !worded && pill === "new" ? (
                  <View style={[styles.dot, { backgroundColor: MatterColors.ink }]} />
                ) : undefined
              }
            >
              {worded ? <JumpLabel label={label} /> : null}
              <MSymbol
                name="arrow.down"
                size={props.quiet === undefined ? 17 : 15}
                weight="semibold"
                color="label"
              />
            </Surface>
          </Pressable>
        </Presence>
      ) : null}
    </View>
  );
}

/** The work capsule's own fill: in the row over the composer nothing else floats. */
function RowFill(props: {
  readonly radius: number;
  readonly style: StyleProp<ViewStyle>;
  readonly overlay?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <View style={[props.style, { borderRadius: props.radius, backgroundColor: MatterColors.fill }]}>
      {props.children}
      {props.overlay}
    </View>
  );
}

/**
 * Mounts whole and grows into place: UIKit skips glass under a fading parent, so a pill that faded
 * in was bare words over the reply until its fade ended. Leaving, it fades with its glass.
 */
export function Presence(props: {
  readonly visible: boolean;
  readonly onGone: () => void;
  /** It carries glass, or it has none and fades in: `line` in place, `disc` growing. */
  readonly look?: "glass" | "disc" | "line";
  readonly children: ReactNode;
}) {
  const { visible, look = "glass" } = props;
  const { reduced } = useMatterMotion();
  const onGone = useRef(props.onGone);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the fade's end calls back from the UI thread, long after this render
  useEffect(() => {
    onGone.current = props.onGone;
  });
  const [gone] = useState(() => () => onGone.current());
  const small = reduced || look === "line" ? 1 : 0.9;
  const opacity = useSharedValue(look === "glass" ? 1 : 0);
  const scale = useSharedValue(small);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the pill's native scale and fade when it shows or leaves
  useEffect(() => {
    opacity.set(
      withTiming(visible ? 1 : 0, JUMP_FADE, (finished) => {
        "worklet";
        if (finished && !visible) scheduleOnRN(gone);
      }),
    );
    scale.set(
      reduced
        ? 1
        : withSpring(visible ? 1 : small, { ...MATTER_SPRING, reduceMotion: ReduceMotion.Never }),
    );
  }, [gone, opacity, reduced, scale, small, visible]);
  const presence = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ scale: scale.get() }],
  }));
  return <Animated.View style={presence}>{props.children}</Animated.View>;
}

/**
 * Words that cross-fade while the capsule's width glides to the new ones. Driven by shared values:
 * an exit animation here would keep the whole dock on screen as its chat closes.
 */
function JumpLabel(props: { readonly label: string }) {
  const { reduced } = useMatterMotion();
  const [words, setWords] = useState<readonly string[]>([props.label]);
  if (words.at(-1) !== props.label) setWords([words.at(-1)!, props.label]);
  const widths = useRef(new Map<string, number>());
  const width = useSharedValue<number | null>(null);
  const glide = () => {
    const next = widths.current.get(props.label);
    if (next === undefined) return;
    width.set(width.get() === null || reduced ? next : matterSpring(next, false));
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- words still on screen from the last swap report no new layout when they come back
  useEffect(glide, [props.label, reduced, width]);
  const slot = useAnimatedStyle(() => ({ width: width.get() ?? undefined }));
  return (
    <Animated.View style={[styles.label, slot]}>
      {/* Sizes the capsule until the words are measured. */}
      <MText variant="footnote" weight="600" numberOfLines={1} style={styles.sizer}>
        {props.label}
      </MText>
      <View pointerEvents="none" style={styles.words}>
        {words.map((text) => (
          <JumpWord
            key={text}
            text={text}
            shown={text === props.label}
            instant={words.length === 1}
            onWidth={(measured) => {
              widths.current.set(text, measured);
              if (text === props.label) glide();
            }}
          />
        ))}
      </View>
    </Animated.View>
  );
}

function JumpWord(props: {
  readonly text: string;
  readonly shown: boolean;
  readonly instant: boolean;
  readonly onWidth: (width: number) => void;
}) {
  const { shown } = props;
  const opacity = useSharedValue(props.instant ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the word's opacity when the label changes
  useEffect(() => {
    opacity.set(withTiming(shown ? 1 : 0, JUMP_FADE));
  }, [opacity, shown]);
  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  return (
    <Animated.View
      style={[styles.word, fade]}
      onLayout={(event) => props.onWidth(event.nativeEvent.layout.width)}
    >
      <MText variant="footnote" weight="600" numberOfLines={1}>
        {props.text}
      </MText>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  label: { overflow: "hidden" },
  sizer: { opacity: 0 },
  // Wider than the capsule, so words longer than the last ones are measured whole.
  words: { position: "absolute", top: 0, bottom: 0, left: -200, right: -200 },
  word: { position: "absolute", alignSelf: "center" },
  circle: {
    flexDirection: "row",
    gap: 6,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  disc: { paddingHorizontal: 0 },
  dot: { position: "absolute", top: 1, right: 1, width: 9, height: 9, borderRadius: 5 },
  pressed: { opacity: 0.7 },
});
