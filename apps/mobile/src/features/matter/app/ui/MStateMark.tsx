import { ActivityIndicator, StyleSheet, View, type ColorValue } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

import { type MatterColorName, MatterColors } from "./tokens";

/** The states a chat or a bot shows, each with one mark. Resting shows none. */
export type MatterState = "needs" | "failed" | "running" | "background" | "quiet" | "unread";

export const MATTER_STATE_COLOR = {
  needs: MatterColors.orange,
  failed: MatterColors.red,
  running: MatterColors.green,
  background: MatterColors.secondaryInk,
  quiet: MatterColors.needsInk,
  unread: MatterColors.ink,
} as const satisfies Record<MatterState, ColorValue>;

/** UIKit's small spinner is 20pt. */
const UIKIT_SPINNER = 20;
const BADGE = 16;

/** The ink of the word that says a state. */
export const MATTER_STATE_INK = {
  needs: "needsInk",
  failed: "errorInk",
  running: "runningInk",
  background: "secondaryLabel",
  quiet: "secondaryLabel",
  unread: "label",
} as const satisfies Record<MatterState, MatterColorName>;

/**
 * One mark per state, with the Mac's meanings, in one box for every state so a change never moves the words beside
 * it. The spinner is UIKit's: the render server turns it, so it never stalls in a busy frame. The row
 * says the state in words; VoiceOver never reads the mark.
 */
export function MStateMark(props: {
  readonly state: MatterState | null;
  /** A light's diameter; the spinner and the rings take 6pt more. */
  readonly size?: number;
  /** The row's ground, for a 16pt badge on an icon's corner: the mark stands on a disc of it. */
  readonly ground?: ColorValue;
}) {
  const { state, ground } = props;
  if (state === null) return null;
  const size = props.size ?? 8;
  const light = state === "needs" || state === "failed" || state === "unread";
  if (ground !== undefined) {
    return (
      <View {...HIDDEN} style={styles.badge}>
        <View style={[light ? styles.lightDisc : styles.workDisc, { backgroundColor: ground }]}>
          {light ? <Light state={state} size={13} /> : <Work state={state} size={16} />}
        </View>
      </View>
    );
  }
  const box = size + 6;
  return (
    <View {...HIDDEN} style={[styles.centred, { width: box, height: box }]}>
      {light ? (
        // Beside a bold title the ink light is the heaviest mark, so it is a step smaller.
        <Light state={state} size={state === "unread" ? size - 1 : size} />
      ) : (
        <Work state={state} size={box} />
      )}
    </View>
  );
}

function Light(props: { readonly state: MatterState; readonly size: number }) {
  const { size } = props;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: MATTER_STATE_COLOR[props.state],
      }}
    />
  );
}

function Work(props: { readonly state: MatterState; readonly size: number }) {
  const { state, size } = props;
  const color = MATTER_STATE_COLOR[state];
  if (state === "running") {
    return (
      <ActivityIndicator
        size="small"
        color={color}
        style={{ transform: [{ scale: size / UIKIT_SPINNER }] }}
      />
    );
  }
  if (state === "background") {
    // The Mac's dotted ring: at this size `circle.dotted` is too faint to read as a mark.
    return (
      <Svg width={size} height={size} viewBox="0 0 16 16" fill="none">
        <Circle
          cx={8}
          cy={8}
          r={5.5}
          stroke={color}
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeDasharray="0.01 2.87"
        />
      </Svg>
    );
  }
  // A spinner held still, as the Mac draws a run gone quiet; SF Symbols has no such arc.
  return (
    <Svg width={size} height={size} viewBox="0 0 16 16" fill="none">
      <Circle cx={8} cy={8} r={5.5} stroke={color} strokeWidth={1.5} strokeOpacity={0.2} />
      <Path
        d="M8 2.5A5.5 5.5 0 0 1 13.5 8"
        stroke={color}
        strokeWidth={1.65}
        strokeLinecap="round"
      />
    </Svg>
  );
}

const HIDDEN = {
  pointerEvents: "none",
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

const styles = StyleSheet.create({
  centred: { alignItems: "center", justifyContent: "center" },
  // The disc overhangs the box, so every state centres on one point.
  badge: { width: BADGE, height: BADGE, alignItems: "center", justifyContent: "center" },
  lightDisc: {
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  workDisc: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
});
