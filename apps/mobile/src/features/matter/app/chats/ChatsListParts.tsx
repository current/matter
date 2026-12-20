import type { MenuAction } from "@react-native-menu/menu";
import { MenuView } from "@react-native-menu/menu";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import { use, useEffect, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
} from "react-native";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutDown,
  ReduceMotion,
  runOnJS,
  useReducedMotion,
} from "react-native-reanimated";

import { HostPressurePill, type OpenThread } from "../../../home/HostPressurePill";
import {
  dismissThreadUndoNotice,
  readThreadUndoNotice,
  useThreadUndoNotice,
} from "../../../home/thread-undo-notice";
import { matterTimelineSectionLabel } from "../../timeline/matterTimelineCopy";
import { setMatterTimelineFold } from "../../timeline/matterTimelineFolds";
import { DisclosureChevron } from "../chat/DisclosureChevron";
import { GlassControl } from "../ui/GlassMaterial";
import { GlassOpaqueContext } from "../ui/GlassSurface";
import { selectionHaptic, tapHaptic } from "../ui/haptics";
import { MATTER_EASE_OUT, MATTER_REDUCED_FADE_MS, MATTER_SPRING } from "../ui/motion";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { NeedsYouBadge } from "../ui/NeedsYouBadge";
import {
  MatterColors,
  MatterSpace,
  useMatterGlyphScale,
  useMatterTint,
  type PageMargins,
} from "../ui/tokens";
import { chatRowTextInset } from "./ChatRow";
import type { ChatsListEntry } from "./chatsTimeline";
import type { useChatsFilter } from "./useChatsTimeline";

/** A section's title, its chat count while folded (Needs you always counts), and its fold. */
export function ChatsSectionHeader(props: {
  readonly entry: Extract<ChatsListEntry, { type: "section" }>;
  readonly margins: PageMargins;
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
        <MText variant="subheadline" color="secondaryInk" tabular>
          {String(count)}
        </MText>
      ) : null}
      {section.foldable ? <DisclosureChevron open={open} /> : null}
    </>
  );
  const style = [
    styles.section,
    { paddingLeft: props.margins.left, paddingRight: props.margins.right },
  ];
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
      style={({ pressed }) => [...style, pressed ? styles.sectionPressed : null]}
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
  readonly margins: PageMargins;
  readonly onPress: () => void;
  /** Where the rows' text starts, when it isn't the chat rows' own. */
  readonly textInset?: number;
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
          paddingLeft: props.textInset ?? chatRowTextInset(props.margins.left),
          paddingRight: props.margins.right,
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

/** The filter's pull-down: Show (all projects or one), then Machine while there is more than one. */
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
      title: gt`Show`,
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
export function ChatsFilterLine(props: {
  readonly filter: ChatsFilter;
  readonly margins: PageMargins;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const glyph = useMatterGlyphScale();
  const dark = useColorScheme() === "dark";
  const { filter } = props;
  const { actions, onPick } = useChatsFilterMenu(filter);
  const name = filter.active ? chatsFilterName(filter) : gt`All Chats`;
  const color = filter.active ? tint : MatterColors.secondaryInk;
  return (
    <View
      style={[
        styles.filterLine,
        { paddingLeft: props.margins.left, paddingRight: props.margins.right },
      ]}
    >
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

const UNDO_HEIGHT = 50;
const NOOP_HEIGHT = () => {};

/**
 * The undo for an archive, snooze or unpin: a glass capsule over the list's foot for five
 * seconds, as Mail offers Undo after a swipe. While no undo is active and `onOpenThread` is
 * given, shows the machine overload pill when any connected machine is strained.
 */
export function ChatsUndoNotice(props: {
  readonly bottom: number;
  readonly margin: number;
  readonly onOpenThread?: OpenThread;
  readonly onHostPressureHeightChange?: (height: number) => void;
}) {
  const gt = useGT();
  const notice = useThreadUndoNotice();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- iOS doesn't read an alert role aloud, so VoiceOver is told when the notice appears
  useEffect(() => {
    if (notice !== null) AccessibilityInfo.announceForAccessibility(undoMessage(gt, notice.action));
  }, [notice, gt]);
  if (notice === null) {
    if (props.onOpenThread === undefined) return null;
    return (
      <View
        pointerEvents="box-none"
        style={[styles.noticeSlot, { bottom: props.bottom, paddingHorizontal: props.margin }]}
        onLayout={(event) => {
          if (event.nativeEvent.layout.height === 0) props.onHostPressureHeightChange?.(0);
        }}
      >
        <HostPressurePill
          onOpenThread={props.onOpenThread}
          onCollapsedHeightChange={props.onHostPressureHeightChange ?? NOOP_HEIGHT}
        />
      </View>
    );
  }
  return (
    <UndoNoticeCapsule
      notice={notice}
      message={undoMessage(gt, notice.action)}
      bottom={props.bottom}
      margin={props.margin}
    />
  );
}

function UndoNoticeCapsule(props: {
  readonly notice: NonNullable<ReturnType<typeof useThreadUndoNotice>>;
  readonly message: string;
  readonly bottom: number;
  readonly margin: number;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const reduceMotion = useReducedMotion();
  const parentOpaque = use(GlassOpaqueContext);
  const [opaque, setOpaque] = useState(false);
  const entering = reduceMotion
    ? FadeIn.duration(MATTER_REDUCED_FADE_MS)
        .reduceMotion(ReduceMotion.Never)
        .withCallback((finished) => {
          "worklet";
          if (finished) runOnJS(setOpaque)(true);
        })
    : FadeInDown.springify()
        .duration(MATTER_SPRING.duration)
        .dampingRatio(MATTER_SPRING.dampingRatio)
        .reduceMotion(ReduceMotion.Never)
        .withCallback((finished) => {
          "worklet";
          if (finished) runOnJS(setOpaque)(true);
        });
  const exiting = reduceMotion
    ? FadeOut.duration(MATTER_REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never)
    : FadeOutDown.duration(180).easing(MATTER_EASE_OUT).reduceMotion(ReduceMotion.Never);
  return (
    <Animated.View
      entering={entering}
      exiting={exiting}
      pointerEvents="box-none"
      style={[styles.noticeSlot, { bottom: props.bottom, paddingHorizontal: props.margin }]}
    >
      <GlassOpaqueContext value={parentOpaque && opaque}>
        <GlassControl radius={UNDO_HEIGHT / 2} style={styles.undo}>
          <View accessible accessibilityLabel={props.message} style={styles.undoText}>
            <MText variant="subheadline" weight="600" numberOfLines={2}>
              {props.message}
            </MText>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              tapHaptic();
              void props.notice.undo();
            }}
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
              tapHaptic();
              if (readThreadUndoNotice() === props.notice) dismissThreadUndoNotice();
            }}
            style={({ pressed }) => [styles.undoClose, { opacity: pressed ? 0.55 : 1 }]}
          >
            <MSymbol name="xmark" size={13} weight="semibold" color="secondaryLabel" />
          </Pressable>
        </GlassControl>
      </GlassOpaqueContext>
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
  sectionPressed: { opacity: 0.6 },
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
  undo: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: UNDO_HEIGHT,
    paddingLeft: 20,
    paddingRight: 4,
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
