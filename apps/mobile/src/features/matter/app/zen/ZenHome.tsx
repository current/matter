import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { DynamicColorIOS, Image, Pressable, StyleSheet, useColorScheme, View } from "react-native";
import Animated from "react-native-reanimated";

import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { readEnvironmentScope } from "../../../../state/session";
import type { MachineBot } from "../api/matterBots";
import { ComposerFold } from "../composer/ComposerFold";
import { useLatestReplies } from "../drawer/latestReplies";
import { preloadChat, useOpenChat } from "../navigation/useOpenChat";
import { ZenSymbols } from "../navigation/zenSymbols";
import { LiveCallLane } from "../phone/LiveCallLane";
import { AccessibleMenuView } from "../ui/AccessibleMenuView";
import { selectionHaptic, tapHaptic } from "../ui/haptics";
import { usePressScale } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { useMachinesReach } from "../tasks/MachinesAway";
import { MText } from "../ui/MText";
import { MatterColors, useMatterGlyphScale } from "../ui/tokens";
import { ZenChatRow, ZenPreview, type ChatActions } from "./ZenChatRow";
import { ZenLibrary } from "./ZenLibrary";
import { faint, INSET, pageStyles, tile, ZenFoot, ZenPage } from "./ZenPage";
import { useZenChats, useZenChatsNotLoaded } from "./useZenChats";
import { CHATS, type ZenChat, type ZenGroup } from "./zenChats";

export interface ZenHomeProps {
  readonly onNewChat: (bot: MachineBot | null) => void;
  readonly onSettings: () => void;
  readonly onArchived: () => void;
  readonly onExit: () => void;
}

// A chat replaces Home in the shell. Keep only the choice, never a roster entry or permission.
let lastChoice: string | null = null;
function rememberChoice(key: string | null) {
  lastChoice = key;
}

export function ZenHome(props: ZenHomeProps) {
  const gt = useGT();
  const openChat = useOpenChat();
  const { groups, recent, nowMs, canAddBot, offline } = useZenChats();
  const [choice, setChoice] = useState(() => lastChoice);
  const [library, setLibrary] = useState(false);
  const [preview, setPreview] = useState<Pick<ZenChat, "key" | "group"> | null>(null);
  const replies = useLatestReplies();
  const selected = groups.find((group) => group.key === choice);
  const active =
    selected ??
    groups.find((group) => group.owner && group.key === recent[0]?.group && group.writable) ??
    groups.find((group) => group.owner !== null && group.writable) ??
    groups[0]!;
  const choose = (key: string | null) => {
    rememberChoice(key);
    setChoice(key);
  };
  const start = (group: ZenGroup) => {
    if (
      !group.writable ||
      (group.owner &&
        (!readEnvironmentScope(group.owner.environmentId, AuthOrchestrationReadScope) ||
          !readEnvironmentScope(group.owner.environmentId, AuthOrchestrationOperateScope)))
    )
      return;
    tapHaptic();
    props.onNewChat(group.owner);
  };
  const actions: ChatActions = {
    nowMs,
    open: (chat) => {
      if (!readEnvironmentScope(chat.ref.environmentId, AuthOrchestrationReadScope)) return;
      preloadChat(chat.ref);
      openChat(chat.ref);
    },
    preview: (chat) => {
      selectionHaptic();
      setPreview({ key: chat.key, group: chat.group });
    },
  };
  const current =
    preview &&
    groups
      .find((group) => group.key === preview.group)
      ?.chats.find((chat) => chat.key === preview.key);
  const reply = current ? replies.get(current.key) : undefined;
  const picker = () => setLibrary(true);
  return (
    <View style={pageStyles.fill}>
      <ZenPage covered={library || !!current}>
        <Switcher
          active={active}
          offline={offline}
          filtered={!!selected}
          groups={groups}
          onChoose={choose}
          onExit={props.onExit}
        />
        <Recents
          key={selected?.key ?? "recent"}
          offline={offline}
          owner={selected?.owner ?? null}
          chats={selected?.chats.filter((chat) => !chat.snoozed) ?? recent}
          actions={actions}
          active={active}
          onPicker={picker}
        />
        <ZenFoot>
          <LiveCallLane thread={null} />
          <View accessibilityRole="toolbar" style={styles.discs}>
            <Disc
              icon="plus"
              label={active.owner ? gt`New chat with ${{ name: active.identity }}` : gt`New chat`}
              disabled={!active.writable}
              onPress={() => start(active)}
            />
            <Disc icon="list" label={gt`Chats and Bots`} onPress={picker} />
            <Disc icon="settings" label={gt`Settings`} onPress={props.onSettings} />
            <Disc
              icon="archivebox"
              label={gt({ context: "page title, settled chats" })`Settled`}
              onPress={props.onArchived}
            />
          </View>
        </ZenFoot>
      </ZenPage>
      {library ? (
        <ZenLibrary
          groups={groups}
          canAddBot={canAddBot}
          active={active.key}
          actions={actions}
          covered={!!current}
          onBack={() => setLibrary(false)}
          onChoose={choose}
          onNewChat={start}
          onExit={props.onExit}
        />
      ) : null}
      {current ? (
        <ZenPreview
          chat={current}
          reply={reply && reply.runId === current.completedRunId ? reply.text : undefined}
          actions={actions}
          onBack={() => setPreview(null)}
        />
      ) : null}
    </View>
  );
}

function Switcher(props: {
  readonly active: ZenGroup;
  readonly offline: boolean;
  readonly groups: readonly ZenGroup[];
  readonly filtered: boolean;
  readonly onChoose: (key: string | null) => void;
  readonly onExit: () => void;
}) {
  const gt = useGT();
  const dark = useColorScheme() === "dark";
  const scale = useMatterGlyphScale();
  const label = (name: string) =>
    props.offline || props.active.writable ? name : [name, gt`Read only`].join(" · ");
  return (
    <View style={styles.center}>
      <AccessibleMenuView
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`Chats and Bots`}
        accessibilityValue={{ text: label(props.active.identity) }}
        themeVariant={dark ? "dark" : "light"}
        actions={[
          ...(props.groups.length > 1
            ? [
                {
                  id: "recent",
                  title: gt`Recents`,
                  image: "clock",
                  state: props.filtered ? ("off" as const) : ("on" as const),
                },
              ]
            : []),
          ...props.groups.map((group) => ({
            id: group.key,
            title: group.name,
            ...(group.owner
              ? { subtitle: ["@" + group.owner.bot.handle, group.machine].join(" · ") }
              : {}),
            state:
              (props.filtered || props.groups.length === 1) && group.key === props.active.key
                ? ("on" as const)
                : ("off" as const),
          })),
          { id: "exit", title: gt`Exit Zen Mode`, image: "rectangle.portrait.and.arrow.right" },
        ]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "exit") return props.onExit();
          selectionHaptic();
          props.onChoose(nativeEvent.event === "recent" ? null : nativeEvent.event);
        }}
      >
        <View style={styles.switcher}>
          <MSymbol
            name={
              props.active.key === CHATS
                ? "bubble.left.and.bubble.right.fill"
                : "person.crop.circle.fill"
            }
            size={14 * scale}
            tintColor={faint}
          />
          <MText
            variant="footnote"
            weight="500"
            numberOfLines={1}
            style={[pageStyles.regular, styles.hint]}
          >
            {label(props.active.name)}
          </MText>
          <MSymbol name="chevron.down" size={10 * scale} tintColor={faint} weight="semibold" />
        </View>
      </AccessibleMenuView>
    </View>
  );
}

function Recents(props: {
  readonly offline: boolean;
  /** Whose chats these are; null for everyone's. */
  readonly owner: ZenGroup["owner"];
  readonly chats: readonly ZenChat[];
  readonly actions: ChatActions;
  readonly active: ZenGroup;
  readonly onPicker: () => void;
}) {
  const gt = useGT();
  const reach = useMachinesReach();
  const notLoaded = useZenChatsNotLoaded(props.owner);
  const [expanded, setExpanded] = useState(false);
  const scale = useMatterGlyphScale();
  const more = props.chats.length > 3;
  const toggle = () => {
    if (!more) return props.onPicker();
    selectionHaptic();
    setExpanded(!expanded);
  };
  const row = (chat: ZenChat) => <ZenChatRow key={chat.key} chat={chat} actions={props.actions} />;
  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior="never"
      alwaysBounceVertical={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.recent}
    >
      <View accessible accessibilityRole="header" style={styles.heading}>
        <MSymbol name="clock.fill" size={16 * scale} tintColor={faint} />
        <MText
          variant="subheadline"
          weight="500"
          style={[pageStyles.regular, styles.headingText]}
        >{gt`Recents`}</MText>
      </View>
      {props.chats.length ? (
        props.chats.slice(0, 3).map(row)
      ) : (
        <View style={styles.empty}>
          <MText style={pageStyles.regular}>
            {props.offline
              ? gt`Not Connected`
              : notLoaded.length > 0
                ? gt`Couldn’t Load Chats`
                : gt`No Chats Yet`}
          </MText>
          <MText color="secondaryInk" variant="subheadline" style={pageStyles.regular}>
            {props.offline
              ? gt`Your chats show up once a machine connects.`
              : notLoaded.length > 0
                ? reach.missing(new Set(notLoaded))
                : props.active.writable
                  ? gt`Tap + to start a chat.`
                  : props.active.owner && !props.active.owner.bot.enabled
                    ? gt`This bot is paused.`
                    : gt`Read only`}
          </MText>
        </View>
      )}
      <ComposerFold open={expanded && more}>
        {props.chats.slice(3, 10).map(row)}
        {props.chats.length > 10 ? (
          <Pressable accessibilityRole="button" onPress={props.onPicker} style={styles.allChats}>
            <MText style={pageStyles.regular}>{gt`Chats and Bots`}</MText>
            <MSymbol name="arrow.right" size={16} />
          </Pressable>
        ) : null}
      </ComposerFold>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={more ? (expanded ? gt`Show Less` : gt`Show More`) : gt`Chats and Bots`}
        accessibilityState={more ? { expanded } : {}}
        onPress={toggle}
        style={({ pressed }) => [styles.more, { opacity: pressed ? 0.44 : 1 }]}
      >
        <View style={styles.pill}>
          <MSymbol name={expanded && more ? "chevron.up" : "ellipsis"} size={16} weight="medium" />
        </View>
      </Pressable>
    </NativeScrollView>
  );
}

function Disc({
  icon,
  label,
  onPress,
  disabled,
}: {
  readonly icon: keyof typeof ZenSymbols | "archivebox";
  readonly label: string;
  readonly onPress: () => void;
  readonly disabled?: boolean;
}) {
  const plus = icon === "plus";
  const press = usePressScale({ scale: 0.94, disabled });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      accessibilityShowsLargeContentViewer
      accessibilityLargeContentTitle={label}
      disabled={disabled}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[styles.disc, { opacity: disabled ? 0.4 : 1 }]}
    >
      <Animated.View style={[styles.face, plus ? null : styles.neutral, press.style]}>
        {icon === "archivebox" ? (
          <MSymbol name={icon} size={22} color="label" />
        ) : (
          <Image
            accessible={false}
            source={ZenSymbols[icon]}
            resizeMode="contain"
            style={plus ? styles.plus : styles.icon}
          />
        )}
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", paddingHorizontal: INSET },
  switcher: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 8,
    gap: 5,
  },
  hint: { color: faint, flexShrink: 1 },
  recent: { flexGrow: 1, justifyContent: "flex-end", paddingBottom: 48 },
  heading: {
    marginHorizontal: INSET,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 6,
  },
  headingText: { color: faint },
  empty: { paddingHorizontal: INSET, paddingVertical: 12, gap: 4 },
  allChats: {
    paddingHorizontal: INSET,
    flexDirection: "row",
    minHeight: 48,
    alignItems: "center",
    gap: 8,
  },
  more: {
    alignSelf: "flex-start",
    marginLeft: INSET,
    marginTop: 8,
    minWidth: 44,
    minHeight: 44,
    justifyContent: "center",
  },
  pill: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 18,
    width: 44,
    height: 32,
    backgroundColor: DynamicColorIOS({ light: "#F8F8F8", dark: "#19191B" }),
  },
  discs: { flexDirection: "row", gap: 8, paddingHorizontal: INSET },
  disc: { flex: 1, aspectRatio: 1, minWidth: 44, minHeight: 44 },
  face: { flex: 1, borderRadius: 200, alignItems: "center", justifyContent: "center" },
  neutral: { backgroundColor: tile },
  plus: { width: "100%", height: "100%" },
  icon: { width: 24, height: 24, tintColor: MatterColors.label },
});
