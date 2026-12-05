import type { MenuAction } from "@react-native-menu/menu";
import { MenuView } from "@react-native-menu/menu";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import Animated, { FadeInDown, FadeOutDown, useReducedMotion } from "react-native-reanimated";

import {
  dismissThreadUndoNotice,
  readThreadUndoNotice,
  useThreadUndoNotice,
} from "../../../home/thread-undo-notice";
import { matterTimelineSectionLabel } from "../../timeline/matterTimelineCopy";
import { setMatterTimelineFold } from "../../timeline/matterTimelineFolds";
import { GlassSurface } from "../ui/GlassSurface";
import { selectionHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { NeedsYouBadge } from "../ui/NeedsYouBadge";
import { MatterColors, MatterSpace, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import { chatRowTextInset } from "./ChatRow";
import type { ChatsListEntry } from "./chatsTimeline";
import type { useChatsFilter } from "./useChatsTimeline";

/** A section's title, its chat count while folded (Needs you always counts), and its fold. */
export function ChatsSectionHeader(props: {
  readonly entry: Extract<ChatsListEntry, { type: "section" }>;
  readonly margin: number;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const glyph = useMatterGlyphScale();
  const { section, open, hiddenUnread, count } = props.entry;
  const showYear =
    section.monthStartMs !== null &&
    new Date(section.monthStartMs).getFullYear() !== new Date(props.nowMs).getFullYear();
  const title = matterTimelineSectionLabel(
    { kind: section.kind, monthStartMs: section.monthStartMs, showYear },
    locale,
    m,
  );
  const needs = section.kind === "needs";
  const showCount = needs || (section.foldable && !open);
  const content = (
    <>
      <MText variant="headline" style={styles.fill} accessibilityRole="header">
        {title}
      </MText>
      {hiddenUnread ? (
        <View
          accessibilityLabel={gt`Unread chats inside`}
          style={[styles.sectionUnread, { width: 8 * glyph, height: 8 * glyph }]}
        />
      ) : null}
      {needs ? (
        <NeedsYouBadge count={count} />
      ) : showCount ? (
        <MText variant="subheadline" color="secondaryLabel" tabular>
          {String(count)}
        </MText>
      ) : null}
      {section.foldable ? (
        <MSymbol
          name={open ? "chevron.down" : "chevron.forward"}
          size={13 * glyph}
          weight="semibold"
          color="tertiaryLabel"
        />
      ) : null}
    </>
  );
  const style = [styles.section, { paddingHorizontal: props.margin }];
  if (!section.foldable) return <View style={style}>{content}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityValue={{ text: String(count) }}
      accessibilityState={{ expanded: open }}
      onPress={() => {
        selectionHaptic();
        setMatterTimelineFold(section.id, !open);
      }}
      style={style}
    >
      {content}
    </Pressable>
  );
}

/** Archived's last row while the machines hold older chats: Mail's "Load more" at a list's end. */
export function ShowMoreRow(props: {
  readonly hidden: number;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly margin: number;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: props.loading }}
      disabled={props.loading}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.more,
        {
          paddingLeft: chatRowTextInset(props.margin),
          paddingRight: props.margin,
          opacity: pressed ? 0.6 : 1,
        },
      ]}
    >
      {props.loading ? (
        <ActivityIndicator />
      ) : (
        <MText style={{ color: props.failed ? MatterColors.red : tint }}>
          {props.failed
            ? gt`Couldn’t Load Older Chats. Try Again.`
            : gt`${plural(
                { count: props.hidden },
                {
                  one: part`Show ${{ count: props.hidden }} More Chat`,
                  other: part`Show ${{ count: props.hidden }} More Chats`,
                },
              )}`}
        </MText>
      )}
    </Pressable>
  );
}

type ChatsFilter = ReturnType<typeof useChatsFilter>;

/** The filter's name, as the list's filter line and empty state say it. */
export function chatsFilterName(filter: ChatsFilter): string {
  const machine = filter.environments.find(
    (environment) => environment.environmentId === filter.environmentId,
  )?.label;
  return [filter.project?.title, machine].filter(Boolean).join(" · ");
}

/** The filter's pull-down: Project, then Machine while there is more than one. */
export function useChatsFilterMenu(filter: ChatsFilter) {
  const gt = useGT();
  const choice = (id: string, title: string, on: boolean, subtitle?: string): MenuAction => ({
    id,
    title,
    state: on ? "on" : "off",
    ...(subtitle ? { subtitle } : {}),
  });
  // A project name on several machines says which machine each one is on.
  const titles = new Map<string, number>();
  for (const scope of filter.projectScopes) {
    titles.set(scope.title, (titles.get(scope.title) ?? 0) + 1);
  }
  const machineOf = (scope: ChatsFilter["projectScopes"][number]) =>
    (titles.get(scope.title) ?? 0) > 1
      ? filter.environments.find(
          (environment) => environment.environmentId === scope.representative.environmentId,
        )?.label
      : undefined;
  const actions: MenuAction[] = [
    {
      id: "projects",
      title: gt`Project`,
      displayInline: true,
      subactions: [
        choice("project:", gt`All Projects`, filter.project === null),
        ...filter.projectScopes.map((scope) =>
          choice(
            `project:${scope.key}`,
            scope.title,
            scope.key === filter.project?.key,
            machineOf(scope),
          ),
        ),
      ],
    },
    // One machine needs no machine filter.
    ...(filter.environments.length > 1 || filter.environmentId !== null
      ? [
          {
            id: "machines",
            title: gt`Machine`,
            displayInline: true,
            subactions: [
              choice("machine:", gt`All Machines`, filter.environmentId === null),
              ...filter.environments.map((environment) =>
                choice(
                  `machine:${environment.environmentId}`,
                  environment.label,
                  environment.environmentId === filter.environmentId,
                ),
              ),
            ],
          },
        ]
      : []),
  ];
  const onPick = (id: string) => {
    selectionHaptic();
    if (id.startsWith("project:")) filter.setProject(id.slice("project:".length) || null);
    else if (id.startsWith("machine:")) {
      const environment = filter.environments.find(
        (candidate) => candidate.environmentId === id.slice("machine:".length),
      );
      filter.setEnvironment(environment?.environmentId ?? null);
    }
  };
  return { actions, onPick };
}

/**
 * Which chats the list shows, as a native pull-down: every chat, one project, one machine.
 * Mail's "Filtered by" in words, so the list says what it leaves out.
 */
export function ChatsFilterLine(props: { readonly filter: ChatsFilter; readonly margin: number }) {
  const gt = useGT();
  const tint = useMatterTint();
  const glyph = useMatterGlyphScale();
  const dark = useColorScheme() === "dark";
  const { filter } = props;
  const { actions, onPick } = useChatsFilterMenu(filter);
  const name = filter.active ? chatsFilterName(filter) : gt`All Chats`;
  const color = filter.active ? tint : MatterColors.secondaryLabel;
  return (
    <View style={[styles.filterLine, { paddingHorizontal: props.margin }]}>
      <MenuView
        actions={actions}
        title={gt`Show Chats From`}
        themeVariant={dark ? "dark" : "light"}
        onPressAction={({ nativeEvent }) => onPick(nativeEvent.event)}
        style={styles.filterMenu}
      >
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`Filter chats`}
          accessibilityValue={{ text: name }}
          style={styles.filterButton}
        >
          <MSymbol
            name={
              filter.active
                ? "line.3.horizontal.decrease.circle.fill"
                : "line.3.horizontal.decrease.circle"
            }
            size={17 * glyph}
            tintColor={color}
          />
          <MText variant="subheadline" weight="600" style={[styles.shrink, { color }]}>
            {name}
          </MText>
          <MSymbol name="chevron.down" size={11 * glyph} weight="semibold" tintColor={color} />
        </View>
      </MenuView>
      {filter.active ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Show All Chats`}
          onPress={() => {
            selectionHaptic();
            filter.clear();
          }}
          style={styles.clear}
        >
          <MSymbol name="xmark.circle.fill" size={17 * glyph} color="tertiaryLabel" />
        </Pressable>
      ) : null}
    </View>
  );
}

function undoMessage(
  gt: ReturnType<typeof useGT>,
  action: NonNullable<ReturnType<typeof useThreadUndoNotice>>["action"],
) {
  return action === "Settled"
    ? gt`Settled chat`
    : action === "Snoozed"
      ? gt`Snoozed chat`
      : gt`Unpinned chat`;
}

/**
 * The undo for an archive, snooze or unpin: a glass capsule over the list's foot for five
 * seconds, as Mail offers Undo after a swipe.
 */
export function ChatsUndoNotice(props: { readonly bottom: number; readonly margin: number }) {
  const gt = useGT();
  const tint = useMatterTint();
  const reduceMotion = useReducedMotion();
  const notice = useThreadUndoNotice();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- iOS doesn't read an alert role aloud, so VoiceOver is told when the notice appears
  useEffect(() => {
    if (notice !== null) AccessibilityInfo.announceForAccessibility(undoMessage(gt, notice.action));
  }, [notice, gt]);
  if (notice === null) return null;
  const message = undoMessage(gt, notice.action);
  return (
    <Animated.View
      entering={reduceMotion ? undefined : FadeInDown.springify().damping(30).stiffness(320)}
      exiting={reduceMotion ? undefined : FadeOutDown.duration(180)}
      pointerEvents="box-none"
      style={[styles.noticeSlot, { bottom: props.bottom, paddingHorizontal: props.margin }]}
    >
      {/* Glass alone vanishes on the drawer's light ground; a soft shadow lifts it off the list. */}
      <View style={styles.undoLift}>
        <GlassSurface style={styles.undo} interactive>
          {/* Clear glass over rows of text reads as more text, so the capsule is opaque inside its rim. */}
          <View pointerEvents="none" style={styles.undoBacking} />
          <View accessible accessibilityLabel={message} style={styles.undoText}>
            <MText variant="subheadline" weight="600" numberOfLines={2}>
              {message}
            </MText>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => void notice.undo()}
            style={({ pressed }) => [styles.undoButton, { opacity: pressed ? 0.6 : 1 }]}
          >
            <MText variant="subheadline" weight="600" style={{ color: tint }}>
              {gt`Undo`}
            </MText>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Dismiss`}
            onPress={() => {
              if (readThreadUndoNotice() === notice) dismissThreadUndoNotice();
            }}
            style={styles.undoClose}
          >
            <MSymbol name="xmark" size={13} weight="semibold" color="secondaryLabel" />
          </Pressable>
        </GlassSurface>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  section: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 18,
    paddingBottom: 4,
    minHeight: MatterSpace.hit,
  },
  sectionUnread: { borderRadius: 999, backgroundColor: MatterColors.blue },
  more: { minHeight: MatterSpace.hit, justifyContent: "center", paddingVertical: 11 },
  filterLine: { flexDirection: "row", alignItems: "center", gap: 4, paddingTop: 6 },
  filterMenu: { flexShrink: 1 },
  filterButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: MatterSpace.hit,
  },
  clear: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
  noticeSlot: { position: "absolute", left: 0, right: 0 },
  undoLift: {
    borderRadius: 25,
    borderCurve: "continuous",
    boxShadow: "0 8px 24px rgba(0, 0, 0, 0.16), 0 1px 3px rgba(0, 0, 0, 0.1)",
  },
  undo: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 50,
    paddingLeft: 20,
    paddingRight: 4,
    borderRadius: 25,
    borderCurve: "continuous",
  },
  undoBacking: {
    ...StyleSheet.absoluteFill,
    backgroundColor: MatterColors.groupedCell,
  },
  undoText: { flex: 1, minWidth: 0, paddingVertical: 8 },
  undoButton: { minHeight: MatterSpace.hit, justifyContent: "center", paddingHorizontal: 12 },
  undoClose: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
});
