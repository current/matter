import { useLayoutEffect, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { SettingsDragHandle } from "../../../settings/components/SettingsDragHandle";
import { selectionHaptic } from "../ui/haptics";
import { MATTER_EASE_OUT, MATTER_REDUCED_TIMING } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { faint, INSET, pageStyles, paper } from "./ZenPage";
import type { ZenGroup } from "./zenChats";

const EDIT_MARK_SHIFT = 36;
const HANDLE_IN = FadeIn.duration(160).reduceMotion(ReduceMotion.Never);
const HANDLE_OUT = FadeOut.duration(130).reduceMotion(ReduceMotion.Never);

interface Drag {
  readonly from: number;
  readonly to: number;
  readonly y: number;
}

export function GroupName({ group }: { readonly group: ZenGroup }) {
  return (
    <View style={styles.name}>
      <MText
        style={[pageStyles.regular, styles.nameText]}
        variant="title1"
        weight="400"
        numberOfLines={1}
        ellipsizeMode="middle"
        maxFontSizeMultiplier={2}
      >
        {group.name}
      </MText>
      <MText
        style={[pageStyles.regular, styles.count]}
        variant="subheadline"
        maxFontSizeMultiplier={2}
      >
        {group.chats.length}
      </MText>
    </View>
  );
}

export function ZenGroups(props: {
  readonly groups: readonly ZenGroup[];
  readonly height: number;
  readonly active: string;
  readonly editing: boolean;
  readonly hidden: boolean;
  readonly focus: SharedValue<number>;
  readonly onPick: (group: ZenGroup) => void;
  readonly onMove: (from: number, to: number) => void;
}) {
  const { height, groups } = props;
  const drag = useSharedValue<Drag | null>(null);
  const origin = useSharedValue({ index: 0, offset: 0 });
  const y = useRef(0);
  const viewport = useRef(0);
  const pick = (group: ZenGroup, index: number) => {
    if (!props.editing) {
      // The chosen name moves from its actual row to the topic heading, even mid-scroll.
      const first = Math.max(0, viewport.current - groups.length * height);
      origin.set({ index, offset: y.current - first - index * height });
    }
    selectionHaptic();
    props.onPick(group);
  };
  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents={props.hidden ? "none" : "auto"}
      accessibilityElementsHidden={props.hidden}
      onLayout={(event) => {
        viewport.current = event.nativeEvent.layout.height;
      }}
    >
      <NativeScrollView
        scrollsToTop={!props.hidden}
        scrollEventThrottle={8}
        onScroll={(event) => {
          y.current = event.nativeEvent.contentOffset.y;
        }}
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={styles.groups}
        alwaysBounceVertical={false}
        showsVerticalScrollIndicator={false}
      >
        {groups.map((group, index) => (
          <GroupRow
            key={group.key}
            group={group}
            index={index}
            length={groups.length}
            height={height}
            editing={props.editing}
            selected={props.active === group.key}
            focus={props.focus}
            drag={drag}
            origin={origin}
            pick={() => pick(group, index)}
            move={props.onMove}
          />
        ))}
      </NativeScrollView>
    </View>
  );
}

function GroupRow({
  group,
  index,
  length,
  height,
  focus,
  origin,
  editing,
  selected,
  drag,
  pick,
  move,
}: {
  readonly group: ZenGroup;
  readonly index: number;
  readonly length: number;
  readonly height: number;
  readonly focus: SharedValue<number>;
  readonly origin: SharedValue<{ index: number; offset: number }>;
  readonly editing: boolean;
  readonly selected: boolean;
  readonly drag: SharedValue<Drag | null>;
  readonly pick: () => void;
  readonly move: (from: number, to: number) => void;
}) {
  const reduced = useReducedMotion();
  const editProgress = useSharedValue(editing ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives GPU translateX/opacity for the edit selection slot on the UI thread
  useLayoutEffect(() => {
    const target = editing ? 1 : 0;
    editProgress.set(
      reduced
        ? withTiming(target, MATTER_REDUCED_TIMING)
        : withTiming(target, {
            duration: 200,
            easing: MATTER_EASE_OUT,
            reduceMotion: ReduceMotion.Never,
          }),
    );
  }, [editing, reduced, editProgress]);
  const position = useAnimatedStyle(() => {
    const held = drag.get();
    const lifted = held?.from === index;
    const shift =
      held === null
        ? 0
        : held.from < index && index <= held.to
          ? -height
          : held.from > index && index >= held.to
            ? height
            : 0;
    const p = focus.get();
    const chosen = origin.get();
    const distance =
      index === chosen.index
        ? chosen.offset * Math.min(1, p / 0.83)
        : (index < chosen.index ? -1 : 1) * height * 2.5 * p;
    return {
      zIndex: lifted || (p > 0 && index === chosen.index) ? 1 : 0,
      shadowOpacity: lifted ? 0.12 : 0,
      opacity: index === chosen.index ? Math.min(1, (1 - p) / 0.17) : Math.max(0, 1 - p * 1.5),
      transform: [
        {
          translateY: lifted
            ? held.y
            : !reduced && held
              ? withTiming(shift, {
                  duration: 165,
                  easing: MATTER_EASE_OUT,
                  reduceMotion: ReduceMotion.Never,
                })
              : reduced
                ? 0
                : distance,
        },
      ],
    };
  });
  const mark = useAnimatedStyle(() => {
    const t = editProgress.get();
    return {
      opacity: t,
      transform: [{ translateX: reduced ? 0 : -12 * (1 - t) }],
    };
  });
  const nameShift = useAnimatedStyle(() => ({
    transform: [
      {
        translateX: reduced
          ? editing
            ? EDIT_MARK_SHIFT
            : 0
          : EDIT_MARK_SHIFT * editProgress.get(),
      },
    ],
  }));
  const destination = (dy: number) =>
    Math.max(0, Math.min(length - 1, index + Math.round(dy / height)));
  return (
    <Animated.View style={[styles.group, position, { height, paddingRight: editing ? 8 : INSET }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={group.identity}
        accessibilityShowsLargeContentViewer
        accessibilityLargeContentTitle={group.identity}
        accessibilityValue={{ text: String(group.chats.length) }}
        accessibilityState={editing ? { selected } : {}}
        onPress={pick}
        style={({ pressed }) => [styles.select, { opacity: pressed ? 0.4 : 1 }]}
      >
        <Animated.View pointerEvents="none" style={[styles.selection, mark]}>
          <MSymbol
            name={selected ? "checkmark.circle.fill" : "circle"}
            color={selected ? "label" : "secondaryLabel"}
            size={21}
          />
        </Animated.View>
        <Animated.View
          style={[styles.nameWrap, editing ? { paddingRight: EDIT_MARK_SHIFT } : null, nameShift]}
        >
          <GroupName group={group} />
        </Animated.View>
      </Pressable>
      {editing ? (
        <Animated.View style={styles.handle} entering={HANDLE_IN} exiting={HANDLE_OUT}>
          <SettingsDragHandle
            title={group.identity}
            canMoveUp={index > 0}
            canMoveDown={index < length - 1}
            onStart={() => {
              drag.set({ from: index, to: index, y: 0 });
              selectionHaptic();
            }}
            onMove={(dy) =>
              drag.set({
                from: index,
                to: destination(dy),
                y: Math.min((length - 1 - index) * height, Math.max(-index * height, dy)),
              })
            }
            onEnd={(dy, cancelled) => {
              drag.set(null);
              if (!cancelled) move(index, destination(dy));
            }}
            onStep={(direction) => move(index, index + (direction === "up" ? -1 : 1))}
          />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  groups: { flexGrow: 1, justifyContent: "flex-end" },
  group: {
    flexDirection: "row",
    paddingLeft: INSET,
    backgroundColor: paper,
    shadowColor: "#000",
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
  },
  name: { flexDirection: "row", alignItems: "flex-start", flexShrink: 1, gap: 2 },
  nameText: { fontSize: 27, lineHeight: 34, letterSpacing: -0.55, flexShrink: 1 },
  count: { color: faint },
  select: { flex: 1, alignItems: "center", flexDirection: "row", overflow: "hidden" },
  nameWrap: { flexShrink: 1 },
  handle: { flexDirection: "row" },
  selection: { position: "absolute", left: 0, width: EDIT_MARK_SHIFT },
});
