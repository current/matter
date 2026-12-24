import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  groupAsideSessions,
  isAsideUnread,
  type AsideActivity,
} from "@t3tools/client-runtime/matter/aside";
import type { AsideChild, AsideSession, EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useState } from "react";
import { ActivityIndicator, PlatformColor, Pressable, StyleSheet, View } from "react-native";

import { RefreshControl } from "../../../../components/ui/RefreshControl";
import { relativeTime } from "../../relativeTime";
import { useStableCallback } from "../../../../lib/useStableCallback";
import { useMatterNavigation, useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { MachinesAway, useNoMachineConnected } from "../tasks/MachinesAway";
import { MachineNotes } from "../tasks/MachineNotes";
import { SectionHeader } from "../tasks/SectionHeader";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MChevron, MSection, useMatterRowTextEdge } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MStateMark, type MatterState } from "../ui/MStateMark";
import { MText } from "../ui/MText";
import { MatterColors, useAccessibilityTextSize, useMatterGlyphScale } from "../ui/tokens";
import { ASIDE_ACTIVITY_LABELS, asideErrorMessage, asideModelLabel } from "./asideCopy";
import { useAsideSeen } from "./asideSeenStore";
import {
  refreshAsideList,
  useAsideList,
  useAsideReportedChildren,
  useRetainAsideList,
} from "./asideStore";

const PRESSED = PlatformColor("systemGray4");
const GUTTER = 12;
const DOT = 8;
const CHILD_INDENT = 20;

const MARK: Readonly<Record<AsideActivity, MatterState | null>> = {
  running: "running",
  needs_input: "needs",
  failed: "failed",
  idle: null,
};

const GROUPS = ["needs", "working", "recent"] as const;
const GROUP: Readonly<Record<AsideActivity, (typeof GROUPS)[number]>> = {
  needs_input: "needs",
  running: "working",
  failed: "recent",
  idle: "recent",
};

/**
 * Aside chats on every machine with the add-on on, in the Mac's groups: what needs you, what is
 * working, then the rest, newest first. The state sits in the gutter, unread titles are semibold
 * and a chat's running subagents nest under it. A row names its machine when several have Aside.
 */
export function AsideScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  useRetainAsideList();
  const away = useNoMachineConnected();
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
  const reported = useAsideReportedChildren(list.machines.map((machine) => machine.environmentId));
  const rows = matches
    .flatMap((machine, index) =>
      groupAsideSessions(machine.sessions ?? [], reported[index]).map((group) => ({
        ...group,
        environmentId: machine.environmentId,
        machine: several ? machine.label : null,
      })),
    )
    .sort((left, right) => right.session.updatedAt.localeCompare(left.session.updatedAt));
  const open = (environmentId: EnvironmentId, id: string) =>
    openChat({ environmentId, threadId: `aside:${id}` });
  const groupTitle = {
    needs: gt`Needs You`,
    working: gt({ context: "a group of Aside chats" })`Working`,
    recent: gt({ context: "a group of Aside chats" })`Recent`,
  };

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
    if (list.machines.length === 0 && away) {
      return (
        <MachinesAway
          none={gt`Connect a Mac with Aside to see its chats.`}
          offline={gt`It may be asleep. Its Aside chats come back when it is on.`}
        />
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
        <MEmptyState
          page
          symbol="globe"
          title={gt`No Aside Chats`}
          description={gt`Chats you start here or in Aside show up here.`}
        >
          <MButton
            size="small"
            title={gt`New Aside Chat`}
            icon="square.and.pencil"
            onPress={newChat}
          />
        </MEmptyState>
      );
    }
    if (rows.length === 0) {
      return (
        <MEmptyState page symbol="magnifyingglass" title={gt`No Results`} description={query} />
      );
    }
    return (
      <>
        <MachineNotes
          notes={failed.map((machine) => ({
            key: machine.environmentId,
            text:
              machine.sessions === null
                ? `${machine.label}: ${asideErrorMessage(machine.error, gt)}`
                : gt`${{ machine: machine.label }} couldn’t refresh. Its chats show as they last were.`,
          }))}
        />
        {GROUPS.map((id) => {
          const group = rows.filter((row) => GROUP[row.activity] === id);
          return group.length === 0 ? null : (
            <View key={id}>
              <SectionHeader title={groupTitle[id]} count={group.length} needs={id === "needs"} />
              <MSection>
                {group.flatMap((row) => [
                  <AsideRow
                    key={`${row.environmentId}:${row.session.id}`}
                    machine={row.machine}
                    session={row.session}
                    activity={row.activity}
                    onPress={() => open(row.environmentId, row.session.id)}
                  />,
                  ...row.liveChildren.map((child) => (
                    <AsideChildRow
                      key={`${row.environmentId}:${child.id}`}
                      child={child}
                      onPress={() => open(row.environmentId, child.id)}
                    />
                  )),
                ])}
              </MSection>
            </View>
          );
        })}
      </>
    );
  })();

  return (
    <MGroupedScreen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}>
      {content}
    </MGroupedScreen>
  );
}

/** A chat: its state in the gutter, the title (semibold while unread), then its state or age. */
function AsideRow(props: {
  readonly machine: string | null;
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
  const when = relativeTime(session.updatedAt, undefined, messages);
  const state = props.activity === "idle" ? null : messages(ASIDE_ACTIVITY_LABELS[props.activity]);
  const label = [
    title,
    unread ? gt`Unread` : null,
    asideModelLabel(session, messages),
    state,
    when,
    props.machine,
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
        <MStateMark
          state={props.activity === "idle" && unread ? "unread" : MARK[props.activity]}
          size={Math.round(DOT * Math.min(1.6, scale))}
        />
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
              <MText
                variant={state ? "rowState" : "rowTime"}
                color={
                  props.activity === "needs_input"
                    ? "needsInk"
                    : props.activity === "failed"
                      ? "errorInk"
                      : props.activity === "running"
                        ? "runningInk"
                        : "secondaryLabel"
                }
                numberOfLines={1}
              >
                {state ?? when}
              </MText>
            )}
            <MChevron />
          </View>
        </View>
        {props.machine || (stacked && state) ? (
          <MText variant="rowDetail" numberOfLines={stacked ? 3 : 1}>
            {[stacked ? state : null, props.machine].filter(Boolean).join("\u00a0· ")}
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
        <MStateMark state={MARK[child.activity]} size={Math.round(DOT * Math.min(1.6, scale))} />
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
