import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, useColorScheme, View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  useReducedMotion,
  withDelay,
  withTiming,
  type EntryExitAnimationFunction,
} from "react-native-reanimated";

import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { MATTER_EASE_OUT, MATTER_REDUCED_FADE_MS } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { useAccessibilityTextSize } from "../ui/tokens";
import { useScreenReaderEnabled } from "../ui/useScreenReaderEnabled";
import { INSET, pageStyles, paper, tile, ZenTool } from "./ZenPage";

const OVERLAY_IN = FadeIn.duration(130).reduceMotion(ReduceMotion.Never);
const OVERLAY_OUT = FadeOut.duration(140).reduceMotion(ReduceMotion.Never);
const CHOICE_REDUCED_IN = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const CHOICE_REDUCED_OUT = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(
  ReduceMotion.Never,
);

function choiceEntering(delayMs: number): EntryExitAnimationFunction {
  return () => {
    "worklet";
    const timing = {
      duration: 215,
      easing: MATTER_EASE_OUT,
      reduceMotion: ReduceMotion.Never,
    };
    return {
      initialValues: { opacity: 0, transform: [{ scale: 0.85 }] },
      animations: {
        opacity: withDelay(delayMs, withTiming(1, timing), ReduceMotion.Never),
        transform: [{ scale: withDelay(delayMs, withTiming(1, timing), ReduceMotion.Never) }],
      },
    };
  };
}

const CHOICE_OUT: EntryExitAnimationFunction = () => {
  "worklet";
  const timing = {
    duration: 140,
    easing: MATTER_EASE_OUT,
    reduceMotion: ReduceMotion.Never,
  };
  return {
    initialValues: { opacity: 1, transform: [{ scale: 1 }] },
    animations: {
      opacity: withTiming(0, timing),
      transform: [{ scale: withTiming(0.85, timing) }],
    },
  };
};

export type ZenSort = "recent" | "name";

interface Choice {
  readonly id: string;
  readonly title: string;
  readonly symbol: SFSymbol;
  readonly run: () => void;
  readonly selected?: boolean;
}

export function ZenMenu(props: {
  readonly sort: ZenSort | null;
  readonly onSort: (sort: ZenSort) => void;
  readonly onEdit: (() => void) | undefined;
  readonly onExit: () => void;
}) {
  const gt = useGT();
  const [state, setState] = useState<"actions" | "sort" | null>(null);
  const dark = useColorScheme() === "dark";
  const reduced = useReducedMotion();
  const screenReader = useScreenReaderEnabled();
  const large = useAccessibilityTextSize();
  const more = gt`More`;
  const close = () => setState(null);
  const actions: Choice[] = [];
  if (props.onEdit)
    actions.push({ id: "edit", title: gt`Edit`, symbol: "checkmark.circle", run: props.onEdit });
  actions.push(
    {
      id: "sort",
      title: gt`Sort`,
      symbol: "line.3.horizontal.decrease",
      run: () => setState("sort"),
    },
    {
      id: "exit",
      title: gt`Exit Zen Mode`,
      symbol: "rectangle.portrait.and.arrow.right",
      run: props.onExit,
    },
  );
  const sorts: Choice[] = [
    {
      id: "recent",
      title: gt`Recents`,
      symbol: "clock",
      selected: props.sort === "recent",
      run: () => props.onSort("recent"),
    },
    {
      id: "name",
      title: gt`Name`,
      symbol: "textformat",
      selected: props.sort === "name",
      run: () => props.onSort("name"),
    },
  ];
  if (screenReader || large) {
    return (
      <View style={styles.anchor}>
        <AccessibleMenuView
          accessible
          accessibilityRole="button"
          accessibilityLabel={more}
          themeVariant={dark ? "dark" : "light"}
          actions={actions.map(({ id, title, symbol }) => ({
            id,
            title,
            image: symbol,
            ...(id === "sort"
              ? {
                  subactions: sorts.map((sort) => ({
                    id: sort.id,
                    title: sort.title,
                    state: sort.selected ? ("on" as const) : ("off" as const),
                  })),
                }
              : {}),
          }))}
          onPressAction={({ nativeEvent }) =>
            [...actions, ...sorts].find((action) => action.id === nativeEvent.event)?.run()
          }
        >
          <View style={styles.more}>
            <MSymbol name="ellipsis" size={22} weight="medium" />
          </View>
        </AccessibleMenuView>
      </View>
    );
  }
  if (!state)
    return (
      <View style={styles.anchor}>
        <ZenTool
          symbol="ellipsis"
          label={more}
          onPress={() => setState("actions")}
          expanded={false}
        />
      </View>
    );
  const items = state === "sort" ? sorts : actions;
  return (
    <Animated.View
      style={styles.overlay}
      accessibilityViewIsModal
      onAccessibilityEscape={close}
      entering={OVERLAY_IN}
      exiting={OVERLAY_OUT}
    >
      <Pressable
        accessible={false}
        onPress={close}
        style={[StyleSheet.absoluteFill, styles.shade]}
      />
      <View style={styles.choices} pointerEvents="box-none">
        {items.map((choice, index) => (
          <Animated.View
            key={choice.id}
            entering={reduced ? CHOICE_REDUCED_IN : choiceEntering((items.length - index - 1) * 45)}
            exiting={reduced ? CHOICE_REDUCED_OUT : CHOICE_OUT}
            style={styles.pivot}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={
                choice.selected === undefined ? {} : { selected: choice.selected }
              }
              onPress={() => {
                close();
                choice.run();
              }}
              style={({ pressed }) => [styles.choice, { opacity: pressed ? 0.55 : 1 }]}
            >
              <MText style={pageStyles.regular} numberOfLines={1}>
                {choice.title}
              </MText>
              <MSymbol name={choice.selected ? "checkmark" : choice.symbol} size={18} />
            </Pressable>
          </Animated.View>
        ))}
        <ZenTool symbol="xmark" label={gt`Close`} expanded onPress={close} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  anchor: { position: "absolute", bottom: 8, right: INSET },
  more: { width: 50, height: 50, justifyContent: "center", alignItems: "center" },
  overlay: { ...StyleSheet.absoluteFill, zIndex: 2 },
  shade: { backgroundColor: paper, opacity: 0.58 },
  choices: {
    position: "absolute",
    bottom: 8,
    right: INSET,
    left: INSET,
    gap: 8,
    alignItems: "flex-end",
  },
  choice: {
    borderRadius: 26,
    minHeight: 48,
    paddingHorizontal: 17,
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    backgroundColor: tile,
  },
  pivot: { transformOrigin: "right bottom" },
});
