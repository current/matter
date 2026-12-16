import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { useNavigation } from "@react-navigation/native";
import {
  deriveMatterWhisperRows,
  deriveMatterWhisperSegments,
  isMatterWhisperActive,
  oldestMatterWhisperStart,
  uniqueMatterWhisperAgents,
  type MatterWhisperRow,
  type MatterWhisperSegmentKind,
  type MatterWhisperSegments,
} from "@t3tools/client-runtime/matter/whisper";
import type {
  EnvironmentId,
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2Subagent,
  ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import type { SFSymbol } from "expo-symbols";
import { useGT, useMessages, plural, part } from "gt-react-native";
import { useState, type ReactNode } from "react";
import {
  Keyboard,
  ScrollView,
  Pressable,
  StyleSheet,
  useColorScheme,
  View,
  type ColorValue,
} from "react-native";
import Animated, {
  LinearTransition,
  ReduceMotion,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

import { ProviderIcon } from "../../../../components/ProviderIcon";
import { useDescendantSubagentShells, useSideChats } from "../../../../state/entities";
import { useEnvironmentQuery } from "../../../../state/query";
import { previewEnvironment } from "../../../../state/preview";
import { serverEnvironment } from "../../../../state/server";
import { openSettings } from "../../../settings/settings-navigation";
import { ThreadSideChatButtons } from "../../../threads/ThreadSideChatsRow";
import { useVisibleSecondClock } from "../../../threads/use-visible-second-clock";
import { ComposerFold } from "../composer/ComposerFold";
import { COMPOSER_SPRING } from "../composer/composerMotion";
import { composerCircleLook } from "../composer/composerLogic";
import { useComposerQuietInk } from "../composer/ComposerRow";
import { ComposerSurface } from "../composer/ComposerSurface";
import { tapHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors, MatterSpace, useLayoutMargin } from "../ui/tokens";
import { useChatGround } from "./chatColors";

// A step under the header discs' 44pt, so it reads as part of the composer, not the bar; its
// segments keep 44pt targets through their slop.
const PILL_HEIGHT = 36;
const SEGMENT_SLOP = { top: (MatterSpace.hit - PILL_HEIGHT) / 2, bottom: 4 } as const;
const STOP_DISC = 26;
const MAX_AVATARS = 3;
// A segment arriving or leaving resizes the capsule on the composer's spring.
const RESIZE = LinearTransition.springify()
  .duration(COMPOSER_SPRING.duration)
  .dampingRatio(COMPOSER_SPRING.dampingRatio)
  .reduceMotion(ReduceMotion.System);

interface PillContent {
  readonly summary: MatterWhisperSegments;
  readonly serverPorts: ReadonlyArray<number>;
  readonly canStop: boolean;
}

/**
 * It folds in and out inside the dock's measured height, so the transcript moves with it, and
 * keeps its last counts drawn while it folds away. What counts as running is decided in
 * `@t3tools/client-runtime/matter/whisper`.
 */
export function ChatWorkPill(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly backgroundTasks: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
  /** Upstream's background-work Stop: interrupts the thread's pending background tasks. */
  readonly stop: { readonly enabled: boolean; readonly pending: boolean; readonly run: () => void };
}) {
  const gt = useGT();
  const margin = useLayoutMargin();
  const linked = useSideChats({ environmentId: props.environmentId, threadId: props.threadId });
  const sideChats = [...new Map(linked.map((chat) => [chat.id, chat])).values()];
  const hasSideChats = sideChats.length > 0;
  const serversQuery = useEnvironmentQuery(
    previewEnvironment.discoveredServers({ environmentId: props.environmentId, input: {} }),
  );
  const tasksQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} }),
  );
  const servers = (serversQuery.data?.servers ?? []).filter(
    (server) =>
      server.terminal?.threadId === props.threadId || server.agent?.threadId === props.threadId,
  );
  const runningAutomations = (tasksQuery.data?.tasks ?? []).filter(
    (task) => task.threadId === props.threadId && task.lastRunStatus === "running",
  ).length;
  const rows = deriveMatterWhisperRows({
    childShells: useDescendantSubagentShells({
      environmentId: props.environmentId,
      threadId: props.threadId,
    }),
    subagents: props.subagents,
    backgroundTasks: props.backgroundTasks,
    fallbackTitle: gt`Subagent`,
  });
  const active = isMatterWhisperActive({
    rowCount: rows.length,
    serverCount: servers.length,
    runningAutomationCount: runningAutomations,
  });
  const current: PillContent | null = active
    ? {
        summary: deriveMatterWhisperSegments({
          rows,
          serverCount: servers.length,
          runningAutomationCount: runningAutomations,
        }),
        serverPorts: servers.map((server) => server.port),
        canStop: props.backgroundTasks.length > 0,
      }
    : null;
  // The last work stays drawn while the capsule folds away.
  const [shown, setShown] = useState(current);
  if (current !== null && (shown === null || pillKey(current) !== pillKey(shown))) {
    setShown(current);
  }
  if (hasSideChats && current === null && shown !== null) setShown(null);
  const content = current ?? shown;
  const work = content === null ? null : <PillCapsule {...props} content={content} />;

  return (
    <ComposerFold open={active || hasSideChats} anchor="bottom" fade={false}>
      {hasSideChats ? (
        <SideChatLane
          key={JSON.stringify([props.environmentId, props.threadId])}
          margin={margin}
          chats={sideChats}
        >
          {work}
        </SideChatLane>
      ) : work === null ? null : (
        <View style={[styles.lane, { paddingHorizontal: margin }]} pointerEvents="box-none">
          {work}
        </View>
      )}
    </ComposerFold>
  );
}

function SideChatLane(props: {
  readonly margin: number;
  readonly children: ReactNode;
  readonly chats: ReturnType<typeof useSideChats>;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const multiple = props.chats.length > 1;
  if (!multiple && expanded) setExpanded(false);
  const titles = new Map<string, number>();
  if (expanded) {
    for (const { title } of props.chats) titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  const needs = props.chats.map(resolveThreadRequest);
  const attention = needs.includes("approval")
    ? MatterColors.orange
    : needs.some((request) => request !== null)
      ? MatterColors.blue
      : null;
  const label = gt`Side chats`;

  const ground = useChatGround().rgb;
  const width = useSharedValue(0);
  const content = useSharedValue(0);
  const offset = useSharedValue(0);
  const scroll = useAnimatedScrollHandler((event) => {
    offset.set(event.contentOffset.x);
  });
  const left = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.max(0, offset.get() / 16)) }));
  const right = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, (content.get() - width.get() - offset.get()) / 16)),
  }));
  if (!multiple && props.children === null) {
    return (
      <View
        style={{ flexDirection: "row", paddingHorizontal: props.margin, paddingBottom: 4 }}
        pointerEvents="box-none"
      >
        <ThreadSideChatButtons sideChats={props.chats} renderPill={renderSideChatPill} />
      </View>
    );
  }
  const fade = {
    experimental_backgroundImage: `linear-gradient(to right, rgb(${ground}), rgba(${ground}, 0))`,
  };
  return (
    <>
      <View style={{ marginHorizontal: props.margin - 6 }}>
        <Animated.ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.pills}
          onLayout={(event) => width.set(event.nativeEvent.layout.width)}
          onContentSizeChange={(size) => content.set(size)}
          onScroll={scroll}
          scrollEventThrottle={16}
        >
          {props.children}
          {multiple ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              accessibilityLabel={label}
              accessibilityValue={{ text: String(props.chats.length) }}
              onPress={() => {
                tapHaptic();
                setExpanded(!expanded);
              }}
              style={styles.toggle}
            >
              <PillGlass>
                <View style={styles.sideChat}>
                  {attention ? (
                    <View
                      style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: attention }}
                    />
                  ) : null}
                  <MText variant="subheadline" weight="500" numberOfLines={1} style={styles.title}>
                    {label}
                  </MText>
                  <MText variant="footnote" tabular color="secondaryLabel">
                    {props.chats.length}
                  </MText>
                  <Glyph name={expanded ? "chevron.up" : "chevron.down"} size={11} />
                </View>
              </PillGlass>
            </Pressable>
          ) : (
            <ThreadSideChatButtons sideChats={props.chats} renderPill={renderSideChatPill} />
          )}
        </Animated.ScrollView>
        <Animated.View pointerEvents="none" style={[styles.edge, { left: 0 }, fade, left]} />
        <Animated.View pointerEvents="none" style={[styles.edge, styles.rightEdge, fade, right]} />
      </View>
      {expanded && multiple ? (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={[styles.chatList, { marginHorizontal: props.margin }]}
        >
          <ThreadSideChatButtons
            sideChats={props.chats.map((chat, index) =>
              (titles.get(chat.title) ?? 0) > 1
                ? { ...chat, title: chat.title + " · " + (index + 1) }
                : chat,
            )}
            onClose={() => setExpanded(false)}
            renderPill={(title, indicator) => (
              <View style={styles.chatChoice}>
                {indicator}
                <MText variant="subheadline" numberOfLines={2} style={styles.choiceTitle}>
                  {title}
                </MText>
                <Glyph name="chevron.right" size={11} />
              </View>
            )}
          />
        </ScrollView>
      ) : null}
    </>
  );
}

function PillGlass({ children }: { readonly children: ReactNode }) {
  return <ComposerSurface radius={PILL_HEIGHT / 2}>{children}</ComposerSurface>;
}

function renderSideChatPill(title: string, indicator: ReactNode) {
  return (
    <PillGlass>
      <View style={styles.sideChat}>
        {indicator}
        <MText
          variant="subheadline"
          weight="500"
          numberOfLines={1}
          maxFontSizeMultiplier={1.6}
          style={styles.title}
        >
          {title}
        </MText>
      </View>
    </PillGlass>
  );
}

/** What the capsule draws; equal keys draw the same capsule. */
function pillKey(content: PillContent): string {
  const { summary } = content;
  return JSON.stringify([
    summary.segments,
    summary.agents.map((row) => [row.key, row.driver, row.providerInstanceId, row.startedAtMs]),
    summary.commands.length,
    summary.runningAutomationCount,
    content.serverPorts,
    content.canStop,
  ]);
}

function PillCapsule(
  props: Parameters<typeof ChatWorkPill>[0] & { readonly content: PillContent },
) {
  const gt = useGT();
  const navigation = useNavigation();
  const dark = useColorScheme() === "dark";
  const { summary, serverPorts, canStop } = props.content;
  const target = { environmentId: props.environmentId, threadId: props.threadId };
  const open = (segment: MatterWhisperSegmentKind) => {
    Keyboard.dismiss();
    if (segment === "agents" && props.subagents.length > 0) {
      navigation.navigate("ThreadAgents", target);
    } else if (segment === "agents" || segment === "commands") {
      navigation.navigate("ThreadBackgroundWork", target);
    } else if (segment === "servers") {
      navigation.navigate("ThreadBrowserPreview", target);
    } else {
      openSettings(navigation, "SettingsScheduledTasks");
    }
  };
  const oldestAgent = oldestMatterWhisperStart(summary.agents);
  const solo = summary.segments.length === 1;
  const stopLook = composerCircleLook({
    kind: "stop",
    disabled: props.stop.pending,
    busy: false,
    dark,
  });

  const segment = (kind: MatterWhisperSegmentKind, index: number) => {
    const divided = index > 0;
    if (kind === "agents") {
      const count = summary.agents.length;
      const queued = summary.agents.filter((row) => row.waitingForAccount).length;
      const agentLabel = gt`${plural(
        { count },
        { one: part`${{ count }} agent`, other: part`${{ count }} agents` },
      )}`;
      return (
        <Segment
          key={kind}
          divided={divided}
          accessibilityLabel={
            queued > 0
              ? `${agentLabel} · ${gt`${{ count: queued }} queued`}`
              : gt`${plural(
                  { count },
                  {
                    one: part`${{ count }} agent running`,
                    other: part`${{ count }} agents running`,
                  },
                )}`
          }
          accessibilityHint={gt`Opens this thread's agents`}
          onPress={() => open(kind)}
        >
          <AgentStack rows={summary.agents} providers={props.providers} />
          <Count>{queued === count ? gt`${{ count }} queued` : agentLabel}</Count>
          {oldestAgent === null ? null : <Elapsed startedAtMs={oldestAgent} />}
        </Segment>
      );
    }
    if (kind === "commands") {
      const count = summary.commands.length;
      return (
        <Segment
          key={kind}
          divided={divided}
          accessibilityLabel={gt`${plural(
            { count },
            {
              one: part`${{ count }} background command`,
              other: part`${{ count }} background commands`,
            },
          )}`}
          accessibilityHint={gt`Opens this thread's background work`}
          onPress={() => open(kind)}
        >
          <Glyph name="terminal" />
          <Count>{solo ? gt`${{ count }} running` : String(count)}</Count>
        </Segment>
      );
    }
    if (kind === "servers") {
      const count = serverPorts.length;
      return (
        <Segment
          key={kind}
          divided={divided}
          accessibilityLabel={gt`Servers on ports ${{ ports: serverPorts.join(", ") }}`}
          accessibilityHint={gt`Opens the browser preview`}
          onPress={() => open(kind)}
        >
          <Glyph name="network" />
          <Count>
            {solo
              ? gt`${plural(
                  { count },
                  { one: part`${{ count }} server`, other: part`${{ count }} servers` },
                )}`
              : String(count)}
          </Count>
        </Segment>
      );
    }
    const count = summary.runningAutomationCount;
    return (
      <Segment
        key={kind}
        divided={divided}
        accessibilityLabel={gt`${plural(
          { count },
          {
            one: part`${{ count }} automation running`,
            other: part`${{ count }} automations running`,
          },
        )}`}
        accessibilityHint={gt`Opens scheduled tasks`}
        onPress={() => open(kind)}
      >
        <Glyph name="calendar.badge.clock" />
        <Count>{String(count)}</Count>
      </Segment>
    );
  };

  return (
    <Animated.View layout={RESIZE}>
      <PillGlass>
        <View style={styles.row}>
          {summary.segments.map(segment)}
          {canStop && props.stop.enabled ? (
            <Animated.View layout={RESIZE} style={styles.stopSlot}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={props.stop.pending ? gt`Stopping...` : gt`Stop background work`}
                accessibilityState={{ disabled: props.stop.pending, busy: props.stop.pending }}
                disabled={props.stop.pending}
                hitSlop={{ top: 9, bottom: 9, left: 6, right: 9 }}
                onPress={() => {
                  tapHaptic();
                  props.stop.run();
                }}
                style={({ pressed }) => [
                  styles.stop,
                  { backgroundColor: stopLook.fill, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <MSymbol name="stop.fill" size={10} tintColor={stopLook.ink} />
              </Pressable>
            </Animated.View>
          ) : null}
        </View>
      </PillGlass>
    </Animated.View>
  );
}

function Segment(props: {
  readonly divided: boolean;
  readonly accessibilityLabel: string;
  readonly accessibilityHint?: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Animated.View layout={RESIZE} style={styles.segmentSlot}>
      {props.divided ? <View style={styles.divider} /> : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityHint={props.accessibilityHint}
        hitSlop={SEGMENT_SLOP}
        onPress={props.onPress}
        style={({ pressed }) => [styles.segment, { opacity: pressed ? 0.55 : 1 }]}
      >
        {props.children}
      </Pressable>
    </Animated.View>
  );
}

function Glyph(props: {
  readonly name: SFSymbol;
  readonly color?: ColorValue;
  readonly size?: number;
}) {
  const quietInk = useComposerQuietInk();
  return (
    <MSymbol
      name={props.name}
      size={props.size ?? 13}
      weight="medium"
      tintColor={props.color ?? quietInk}
    />
  );
}

function Count(props: { readonly children: ReactNode }) {
  return (
    <MText variant="subheadline" weight="500" tabular numberOfLines={1} maxFontSizeMultiplier={1.6}>
      {props.children}
    </MText>
  );
}

/** Ticks alone, so the capsule around it doesn't re-render every second. */
function Elapsed(props: { readonly startedAtMs: number }) {
  const messages = useMessages();
  const quietInk = useComposerQuietInk();
  const nowMs = useVisibleSecondClock(true);
  const elapsed = Math.max(0, nowMs - props.startedAtMs);
  if (elapsed < 1000) return null;
  return (
    <MText
      variant="footnote"
      tabular
      numberOfLines={1}
      maxFontSizeMultiplier={1.6}
      // Centred beside the 15pt count, the smaller face's baseline would sit a point high.
      style={{ color: quietInk, marginTop: 1 }}
    >
      {formatDuration(elapsed, messages)}
    </MText>
  );
}

/** Who is working, one mark per agent kind, overlapping like a stack of discs. */
function AgentStack(props: {
  readonly rows: ReadonlyArray<MatterWhisperRow>;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
}) {
  const providerOf = (row: MatterWhisperRow) =>
    props.providers?.find((entry) => entry.instanceId === row.providerInstanceId);
  const driverOf = (row: MatterWhisperRow) => row.driver ?? providerOf(row)?.driver ?? null;
  const shown = uniqueMatterWhisperAgents(props.rows, (row) => driverOf(row) ?? "agent").slice(
    0,
    MAX_AVATARS,
  );
  return (
    <View style={styles.stack} accessibilityElementsHidden>
      {shown.map((row, index) => {
        const driver = driverOf(row);
        return (
          <View
            key={row.key}
            style={[styles.avatar, { zIndex: shown.length - index }, index > 0 && styles.overlap]}
          >
            {driver === null ? (
              <Glyph name="person.2" />
            ) : (
              <ProviderIcon provider={driver} iconUrl={providerOf(row)?.iconUrl} size={14} />
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  lane: { flexDirection: "row", paddingBottom: 8 },
  edge: { position: "absolute", top: 0, bottom: 4, width: 24 },
  rightEdge: { right: 0, transform: [{ scaleX: -1 }] },
  pills: { alignItems: "center", gap: 8, paddingHorizontal: 6, paddingBottom: 4 },
  toggle: { paddingVertical: 4 },
  chatList: {
    maxHeight: 176,
    marginBottom: 8,
    borderRadius: 18,
    backgroundColor: MatterColors.groupedCell,
  },
  chatChoice: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
  },
  choiceTitle: { flex: 1 },
  sideChat: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: PILL_HEIGHT,
    maxWidth: 210,
    gap: 6,
    paddingHorizontal: 12,
  },
  title: { flexShrink: 1 },
  row: { flexDirection: "row", alignItems: "center", minHeight: PILL_HEIGHT, paddingHorizontal: 4 },
  segmentSlot: { flexDirection: "row", alignItems: "center" },
  segment: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: PILL_HEIGHT,
    paddingHorizontal: 10,
  },
  divider: { width: StyleSheet.hairlineWidth, height: 16, backgroundColor: MatterColors.separator },
  stopSlot: { paddingLeft: 2, paddingRight: 1 },
  stop: {
    width: STOP_DISC,
    height: STOP_DISC,
    borderRadius: STOP_DISC / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  stack: { flexDirection: "row", alignItems: "center" },
  avatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.groupedCell,
  },
  overlap: { marginLeft: -6 },
});
