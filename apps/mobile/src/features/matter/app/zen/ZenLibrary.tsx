import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { useGT } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  ReduceMotion,
  type SharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { selectionHaptic } from "../ui/haptics";
import { MATTER_EASE_OUT, MATTER_REDUCED_FADE_MS } from "../ui/motion";
import { MText } from "../ui/MText";
import { withSteadyClock } from "../ui/steadyClock";
import { useMatterGlyphScale } from "../ui/tokens";
import { useZenChatsNotLoaded } from "./useZenChats";
import { ZenChatRow, type ChatActions } from "./ZenChatRow";
import { GroupName, ZenGroups } from "./ZenGroups";
import { ZenMenu, type ZenSort } from "./ZenMenu";
import { INSET, pageStyles, ZenFoot, ZenPage, ZenTool } from "./ZenPage";
import type { ZenChat, ZenGroup } from "./zenChats";

type Order = ZenSort | readonly string[];
let rememberedOrder: Order = "recent";
function rememberOrder(order: Order) {
  rememberedOrder = order;
}

function orderedGroups(groups: readonly ZenGroup[], order: Order) {
  const rank = new Map(typeof order === "string" ? [] : order.map((key, i) => [key, i]));
  return [...groups].sort((a, b) => {
    if (order === "name") return a.name.localeCompare(b.name);
    if (order === "recent") return (b.chats[0]?.time ?? 0) - (a.chats[0]?.time ?? 0);
    return (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity);
  });
}

export function ZenLibrary(props: {
  readonly groups: readonly ZenGroup[];
  readonly active: string;
  readonly actions: ChatActions;
  readonly covered: boolean;
  readonly canAddBot: boolean;
  readonly onBack: () => void;
  readonly onChoose: (key: string) => void;
  readonly onNewChat: (group: ZenGroup) => void;
  readonly onExit: () => void;
}) {
  const gt = useGT();
  const navigation = useMatterRootNavigation();
  const height = Math.round(54 * useMatterGlyphScale());
  const reduced = useReducedMotion();
  const [order, setOrder] = useState<Order>(() => rememberedOrder);
  const [topicSort, setTopicSort] = useState<ZenSort>("recent");
  const [edit, setEdit] = useState<{ key: string; order: Order } | null>(null);
  const [key, setKey] = useState(() =>
    props.groups.length === 1 && !props.canAddBot ? props.groups[0]!.key : null,
  );
  const groups = orderedGroups(props.groups, edit?.order ?? order);
  const group = groups.find((item) => item.key === key);
  const opened = !!group;
  const focus = useSharedValue(opened ? 1 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the heading and the rows around it share one reversible UI-thread transition
  useLayoutEffect(() => {
    const end = opened ? 1 : 0;
    focus.set(
      reduced
        ? end
        : withSteadyClock(
            withTiming(end, {
              duration: opened ? 435 : 380,
              easing: Easing.bezier(0.24, 0.75, 0.17, 1),
            }),
          ),
    );
  }, [focus, opened, reduced]);
  const back = () => {
    if (edit) setEdit(null);
    else if (group && (props.groups.length > 1 || props.canAddBot)) setKey(null);
    else props.onBack();
  };
  const select = (picked: ZenGroup) => {
    if (edit) return setEdit({ ...edit, key: picked.key });
    props.onChoose(picked.key);
    setKey(picked.key);
  };
  const arrange = (from: number, to: number) => {
    if (!edit || from === to || from < 0 || to < 0 || from >= groups.length || to >= groups.length)
      return;
    const keys = groups.map((item) => item.key);
    const [moved] = keys.splice(from, 1);
    keys.splice(to, 0, moved!);
    selectionHaptic();
    setEdit({ ...edit, order: keys });
  };
  const save = (next: Order) => {
    rememberOrder(next);
    setOrder(next);
  };
  const done = () => {
    if (!edit) return;
    save(edit.order);
    if (groups.some((candidate) => candidate.key === edit.key)) props.onChoose(edit.key);
    setEdit(null);
    selectionHaptic();
  };
  const current = group ?? groups.find((item) => item.key === props.active) ?? props.groups[0]!;
  return (
    <ZenPage covered={props.covered} onBack={back}>
      <View style={styles.reader}>
        <View style={{ height: height * 6, flexShrink: 1 }}>
          <ZenGroups
            groups={groups}
            height={height}
            active={edit?.key ?? props.active}
            editing={!!edit}
            hidden={opened}
            focus={focus}
            onPick={select}
            onMove={arrange}
          />
          {group ? (
            <Topics
              focus={focus}
              group={group}
              actions={props.actions}
              height={height}
              sort={topicSort}
            />
          ) : null}
        </View>
      </View>
      <ZenFoot>
        <View style={pageStyles.toolbar}>
          {edit ? (
            <ZenTool
              symbol="arrow.uturn.backward"
              label={gt`Reset`}
              onPress={() => setEdit({ key: props.active, order })}
            />
          ) : (
            <ZenTool
              symbol={group ? "arrow.down.right.and.arrow.up.left" : "arrow.left"}
              label={gt`Back`}
              onPress={back}
            />
          )}
          {edit ? (
            <ZenTool symbol="checkmark" label={gt`Done`} onPress={done} />
          ) : !group && props.canAddBot ? (
            <ZenTool
              symbol="rectangle.stack.badge.plus"
              label={gt`New Bot`}
              onPress={() => navigation.navigate("NewBot")}
            />
          ) : (
            <ZenTool
              symbol="plus"
              label={current.owner ? gt`New chat with ${{ name: current.identity }}` : gt`New chat`}
              disabled={!current.writable}
              onPress={() => props.onNewChat(current)}
            />
          )}
          {edit ? (
            <ZenTool symbol="xmark" label={gt`Cancel`} onPress={back} />
          ) : (
            <View style={{ width: 50 }} />
          )}
        </View>
      </ZenFoot>
      {!edit ? (
        <ZenMenu
          sort={group ? topicSort : typeof order === "string" ? order : null}
          onSort={group ? setTopicSort : save}
          onEdit={
            group || groups.length < 2 ? undefined : () => setEdit({ key: props.active, order })
          }
          onExit={props.onExit}
        />
      ) : null}
    </ZenPage>
  );
}

const TOPICS_REDUCED_IN = FadeIn.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
const TOPICS_REDUCED_OUT = FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(
  ReduceMotion.Never,
);
const TOPICS_OUT = FadeOut.duration(130).easing(MATTER_EASE_OUT).reduceMotion(ReduceMotion.Never);
const TOPICS_LIST_IN = FadeInDown.delay(220)
  .duration(280)
  .easing(MATTER_EASE_OUT)
  .reduceMotion(ReduceMotion.Never);
const TOPICS_LIST_OUT = FadeOutDown.duration(155)
  .easing(MATTER_EASE_OUT)
  .reduceMotion(ReduceMotion.Never);

function Topics(props: {
  readonly focus: SharedValue<number>;
  readonly group: ZenGroup;
  readonly actions: ChatActions;
  readonly height: number;
  readonly sort: ZenSort;
}) {
  const gt = useGT();
  const reduced = useReducedMotion();
  const color = useColorScheme() === "dark" ? "0,0,0" : "255,255,255";
  const { group, sort, actions, focus } = props;
  const notLoaded = useZenChatsNotLoaded(group.owner).length > 0;
  const heading = useAnimatedStyle(() => ({ opacity: Math.max(0, (focus.get() - 0.83) / 0.17) }));
  const chats =
    sort === "name" ? [...group.chats].sort((a, b) => a.title.localeCompare(b.title)) : group.chats;
  const fade = useSharedValue(0);
  const edge = useAnimatedStyle(() => ({ opacity: fade.get() }));
  const size = useSharedValue(0);
  const viewport = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((event) => {
    fade.set(
      Math.max(
        0,
        Math.min(
          1,
          (event.contentSize.height - event.contentOffset.y - event.layoutMeasurement.height) / 40,
        ),
      ),
    );
  });
  return (
    <Animated.View
      style={StyleSheet.absoluteFill}
      exiting={reduced ? TOPICS_REDUCED_OUT : TOPICS_OUT}
    >
      <Animated.View
        accessible
        accessibilityRole="header"
        accessibilityLabel={group.identity}
        style={[styles.heading, heading, { height: props.height }]}
      >
        <GroupName group={group} />
      </Animated.View>
      <Animated.View
        style={pageStyles.fill}
        onLayout={(event) => {
          viewport.set(event.nativeEvent.layout.height);
          fade.set(size.get() > event.nativeEvent.layout.height ? 1 : 0);
        }}
        entering={reduced ? TOPICS_REDUCED_IN : TOPICS_LIST_IN}
        exiting={reduced ? TOPICS_REDUCED_OUT : TOPICS_LIST_OUT}
      >
        <AnimatedLegendList
          data={chats}
          keyExtractor={(item) => item.key}
          renderScrollComponent={NativeScrollView}
          estimatedItemSize={66}
          contentInsetAdjustmentBehavior="never"
          showsVerticalScrollIndicator={false}
          onContentSizeChange={(_width, h) => {
            size.set(h);
            fade.set(h > viewport.get() ? 1 : 0);
          }}
          onScroll={onScroll}
          ListEmptyComponent={
            <MText style={[pageStyles.regular, styles.empty]} color="secondaryInk">
              {group.owner && !group.owner.bot.enabled
                ? gt`This bot is paused.`
                : notLoaded
                  ? gt`Couldn’t Load Chats`
                  : gt`No Chats Yet`}
            </MText>
          }
          renderItem={({ item }: { item: ZenChat }) => (
            <ZenChatRow card chat={item} actions={actions} />
          )}
        />
        <Animated.View
          pointerEvents="none"
          style={[
            styles.fade,
            {
              experimental_backgroundImage: `linear-gradient(to bottom, rgba(${color},0), rgb(${color}))`,
            },
            edge,
          ]}
        />
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  reader: { flex: 1, justifyContent: "flex-end" },
  heading: { paddingHorizontal: INSET, justifyContent: "center" },
  empty: { marginHorizontal: INSET, marginTop: 12 },
  fade: { position: "absolute", bottom: 0, left: 0, right: 0, height: 64 },
});
