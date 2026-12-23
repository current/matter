import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  groupAsideSessions,
  isAsideUnread,
  type AsideActivity,
} from "@t3tools/client-runtime/matter/aside";
import type {
  AsideChild,
  AsideSession,
  EnvironmentId,
  MatterBotActivity,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, PlatformColor, Pressable, StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { relativeTime } from "../../../../lib/time";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { BotStatusMark } from "../bots/BotRow";
import { useMatterNavigation, useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MChevron, MSection, useMatterRowTextEdge } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MText } from "../ui/MText";
import { MatterColors, useAccessibilityTextSize, useMatterGlyphScale } from "../ui/tokens";
import { ASIDE_ACTIVITY_LABELS, asideErrorMessage, asideModelLabel } from "./asideCopy";
import { useAsideSeen } from "./asideSeenStore";
import {
  refreshAsideList,
  useAsideList,
  useAsideReportedChildren,
  useRetainAsideList,
  type AsideMachineSessions,
} from "./asideStore";

const PRESSED = PlatformColor("systemGray4");
const GUTTER = 12;
const DOT = 9;
const CHILD_INDENT = 20;

const MARK: Readonly<Record<AsideActivity, MatterBotActivity>> = {
  running: "working",
  needs_input: "needs-you",
  failed: "failed",
  idle: "idle",
};

/**
 * Aside chats on every machine with the add-on on, newest first, as Messages lists conversations:
 * the state in the gutter, unread titles in semibold, a chat's running subagents under it. One
 * section, or one per machine when several have Aside.
 */
export function AsideScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const root = useMatterRootNavigation();
  useRetainAsideList();
  const list = useAsideList();
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const canAdd = list.machines.length > 0;
  const newChat = useStableCallback(() => root.navigate("NewAsideChat"));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- New Chat is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      headerSearchBarOptions: {
        placement: "stacked",
        placeholder: gt`Search Chats`,
        hideWhenScrolling: true,
        allowToolbarIntegration: false,
        onChangeText: (event) => setQuery(event.nativeEvent.text),
        onCancelButtonPress: () => setQuery(""),
      },
      unstable_headerRightItems: (): NativeStackHeaderItem[] =>
        canAdd
          ? [
              {
                type: "button",
                label: gt`New Aside Chat`,
                icon: { type: "sfSymbol", name: "square.and.pencil" },
                onPress: () => newChat(),
              },
            ]
          : [],
    });
  }, [navigation, gt, canAdd, newChat]);

  const refresh = () => {
    setRefreshing(true);
    void refreshAsideList().finally(() => setRefreshing(false));
  };

  const search = query.trim().toLocaleLowerCase();
  const matches = list.machines.map((machine) =>
    search
      ? {
          ...machine,
          sessions:
            machine.sessions?.filter((session) =>
              session.title.toLocaleLowerCase().includes(search),
            ) ?? null,
        }
      : machine,
  );
  const several = list.machines.length > 1;
  const loading = list.machines.length > 0 && list.machines.every((m) => m.sessions === null);
  const count = list.machines.reduce((sum, m) => sum + (m.sessions?.length ?? 0), 0);
  const failed = list.machines.filter((m) => m.error !== null);

  const content = (() => {
    if (loading && failed.length < list.machines.length) {
      return (
        <View accessible accessibilityLabel={gt`Loading Aside chats…`} style={styles.loading}>
          <ActivityIndicator color={MatterColors.secondaryLabel} />
        </View>
      );
    }
    if (count === 0 && failed.length > 0) {
      return (
        <MEmptyState
          page
          symbol="exclamationmark.triangle"
          title={gt`Couldn’t Load Aside Chats`}
          description={asideErrorMessage(failed[0]!.error, gt)}
        >
          <MButton
            size="small"
            variant="tinted"
            title={gt`Try Again`}
            loading={refreshing}
            onPress={refresh}
          />
        </MEmptyState>
      );
    }
    if (list.machines.length === 0) {
      return (
        <MEmptyState
          page
          symbol="globe"
          title={gt`No Mac with Aside`}
          description={gt`Connect to a Mac running Matter with Aside installed, then turn on the Aside add-on there in Settings → Bots and add-ons.`}
        />
      );
    }
    if (count === 0) {
      return (
        <MEmptyState page symbol="globe" title={gt`No Aside Chats`}>
          <MButton
            size="small"
            title={gt`New Aside Chat`}
            icon="square.and.pencil"
            onPress={newChat}
          />
        </MEmptyState>
      );
    }
    if (search && !matches.some((machine) => machine.sessions?.length)) {
      return (
        <MEmptyState page symbol="magnifyingglass" title={gt`No Results`} description={query} />
      );
    }
    return matches.map((machine) => (
      <MachineSection key={machine.environmentId} machine={machine} named={several} />
    ));
  })();

  return (
    <MGroupedScreen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      {content}
    </MGroupedScreen>
  );
}

function MachineSection(props: {
  readonly machine: AsideMachineSessions;
  readonly named: boolean;
}) {
  const gt = useGT();
  const openChat = useOpenChat();
  const reported = useAsideReportedChildren(props.machine.environmentId);
  const { machine } = props;
  if (machine.sessions === null) {
    return props.named && machine.error !== null ? (
      <MSection header={machine.label} footer={asideErrorMessage(machine.error, gt)}>
        {null}
      </MSection>
    ) : null;
  }
  const groups = groupAsideSessions(machine.sessions, reported);
  if (groups.length === 0) return null;
  const open = (id: string) =>
    openChat({ environmentId: machine.environmentId, threadId: `aside:${id}` });
  return (
    <MSection
      header={machine.label}
      footer={
        machine.error !== null
          ? gt`Couldn’t refresh. These chats show as they last were.`
          : undefined
      }
    >
      {groups.flatMap((group) => [
        <AsideRow
          key={group.session.id}
          environmentId={machine.environmentId}
          session={group.session}
          activity={group.activity}
          onPress={() => open(group.session.id)}
        />,
        ...group.liveChildren.map((child) => (
          <AsideChildRow key={child.id} child={child} onPress={() => open(child.id)} />
        )),
      ])}
    </MSection>
  );
}

function useActivityWords(activity: AsideActivity): string | null {
  const gt = useGT();
  switch (activity) {
    case "running":
      return gt({ context: "an Aside chat is busy" })`Working…`;
    case "needs_input":
      return gt`Has a question for you`;
    case "failed":
      return gt`Stopped with an error`;
    case "idle":
      return null;
  }
}

/** A chat: its state in the gutter, the title (semibold while unread) and time, then its state. */
function AsideRow(props: {
  readonly environmentId: EnvironmentId;
  readonly session: AsideSession;
  readonly activity: AsideActivity;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const onTextLayout = useMatterRowTextEdge();
  const { session } = props;
  const unread = isAsideUnread(
    { ...session, activity: props.activity },
    useAsideSeen()[session.id] ?? null,
  );
  const title = session.title.trim() || gt`Untitled Aside Chat`;
  const lineTwo = useActivityWords(props.activity);
  const when = relativeTime(session.updatedAt);
  const label = [
    title,
    unread ? gt`Unread` : null,
    asideModelLabel(session, messages),
    props.activity === "idle" ? null : messages(ASIDE_ACTIVITY_LABELS[props.activity]),
    when,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: PRESSED } : null]}
    >
      <View style={[styles.gutter, { width: Math.round(GUTTER * Math.min(1.6, scale)) }]}>
        {props.activity === "idle" && unread ? (
          // Unread and finished: the blue dot the chat list gives a chat with a new reply.
          <View
            style={{
              width: Math.round(DOT * Math.min(1.6, scale)),
              height: Math.round(DOT * Math.min(1.6, scale)),
              borderRadius: DOT,
              backgroundColor: MatterColors.blue,
            }}
          />
        ) : (
          <BotStatusMark
            activity={MARK[props.activity]}
            size={Math.round(DOT * Math.min(1.6, scale))}
          />
        )}
      </View>
      <View style={styles.text} onLayout={onTextLayout}>
        <View style={styles.titleLine}>
          <MText
            weight={unread ? "600" : "400"}
            numberOfLines={stacked ? 3 : 2}
            style={styles.title}
          >
            {title}
          </MText>
          <View style={styles.trailing}>
            {stacked ? null : (
              <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
                {when}
              </MText>
            )}
            <MChevron />
          </View>
        </View>
        {lineTwo ? (
          <MText variant="subheadline" color="secondaryLabel" numberOfLines={stacked ? 3 : 1}>
            {lineTwo}
          </MText>
        ) : null}
      </View>
    </Pressable>
  );
}

/** A running subagent under its chat, stepped in as an outline indents a child. */
function AsideChildRow(props: { readonly child: AsideChild; readonly onPress: () => void }) {
  const gt = useGT();
  const messages = useMessages();
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const onTextLayout = useMatterRowTextEdge();
  const { child } = props;
  const title = child.title.trim() || gt`Subagent`;
  const state = messages(ASIDE_ACTIVITY_LABELS[child.activity]);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Subagent: ${{ title }}, ${{ state }}`}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.row,
        styles.childRow,
        { paddingLeft: 6 + CHILD_INDENT * Math.min(1.6, scale) },
        pressed ? { backgroundColor: PRESSED } : null,
      ]}
    >
      <View style={[styles.gutter, { width: Math.round(GUTTER * Math.min(1.6, scale)) }]}>
        <BotStatusMark
          activity={MARK[child.activity]}
          size={Math.round(DOT * Math.min(1.6, scale))}
        />
      </View>
      <View style={styles.text} onLayout={onTextLayout}>
        <MText variant="subheadline" numberOfLines={stacked ? 3 : 1}>
          {title}
        </MText>
      </View>
      <MChevron />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  loading: { paddingVertical: 96, alignItems: "center" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 6,
    paddingRight: 16,
    paddingVertical: 10,
    gap: 10,
    minHeight: 50,
  },
  childRow: { minHeight: 44, paddingVertical: 8 },
  gutter: { alignItems: "center", justifyContent: "center", marginRight: -4 },
  text: { flex: 1, minWidth: 0, gap: 1 },
  titleLine: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  trailing: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 22 },
  title: { flex: 1, minWidth: 0 },
});
