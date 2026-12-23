import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Platform, ScrollView, StyleSheet, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { voiceOrbState } from "../../../../../../../matter/voice-assistant/voiceOrbState";
import { useNativeLayoutMetrics } from "../../../../native/native-layout-metrics";
import { useQuietThreadShell } from "../../../../state/entities";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import { MatterColors } from "../ui/tokens";
import {
  VoiceCaption,
  VoiceEndButton,
  VoiceMuteButton,
  VoiceStateAction,
  VoiceStateLine,
  VoiceTranscript,
  VoiceWorkTray,
  voiceOrbStill,
  voiceSpeechStoppable,
  voiceStateNeedsYou,
} from "./VoiceControls";
import { opticalTop, voiceLayout, voiceOrbSize } from "./voiceLayout";
import { VoiceBotAvatar, useVoiceBotForChat } from "./VoiceBotAvatar";
import { resolveExpectedBotIdForThread, sameVoiceScope } from "./voiceModeScope";
import { VoiceOrb } from "./VoiceOrb";
import { useVoiceOrbStyle } from "./voiceOrbStyleStore";
import {
  endVoiceMode,
  getVoiceModeSnapshot,
  startVoiceMode,
  useVoiceMode,
  type VoiceModeSnapshot,
} from "./voiceModeStore";

export type MatterVoiceModeRouteParams = {
  readonly environmentId?: string;
  readonly threadId?: string;
  readonly threadTitle?: string;
  readonly expectedBotId?: string;
};

let pendingEnd: ReturnType<typeof setTimeout> | null = null;

/**
 * Voice Mode on its own, when there is no chat to run in (Home's empty composer): the orb, the
 * words and the controls, laid out for the Duo's posture.
 */
export function VoiceScreen(props: StaticScreenProps<MatterVoiceModeRouteParams | undefined>) {
  const navigation = useNavigation();
  const snapshot = useVoiceMode();
  // Set once this screen has rendered its session open, so the close below is the session's own.
  const seenOpen = useRef(false);
  const params = props.route.params;
  const resolvedBot = useVoiceBotForChat(params?.environmentId ?? null, params?.threadId ?? null);
  const shell = useQuietThreadShell(
    params?.environmentId && params?.threadId
      ? {
          environmentId: params.environmentId as EnvironmentId,
          threadId: params.threadId as ThreadId,
        }
      : null,
  );
  const expectedBotId = resolveExpectedBotIdForThread({
    threadId: params?.threadId ?? null,
    lineageRootThreadId: shell?.lineage.rootThreadId ?? null,
    explicitExpectedBotId: params?.expectedBotId ?? resolvedBot?.bot.id ?? null,
  });

  const botName = resolvedBot?.bot.name ?? null;
  const botVoice = resolvedBot?.bot.voice ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening this screen starts the native audio session; leaving it ends that session
  useEffect(() => {
    if (pendingEnd !== null) clearTimeout(pendingEnd);
    pendingEnd = null;
    const scope = {
      environmentId: (params?.environmentId ?? null) as EnvironmentId | null,
      threadId: params?.threadId ?? null,
      title: params?.threadTitle ?? null,
      expectedBotId,
      botName,
      botVoice,
    };
    startVoiceMode(scope);
    return () => {
      // Ends a tick later, so an effect that runs again at once (a dev remount, new params) keeps
      // the session instead of closing it, which would pop this screen. Only this screen's own
      // session ends with it; one that moved into a chat keeps going.
      pendingEnd = setTimeout(() => {
        pendingEnd = null;
        if (sameVoiceScope(getVoiceModeSnapshot().scope, scope)) endVoiceMode();
      }, 0);
    };
  }, [
    params?.environmentId,
    params?.threadId,
    params?.threadTitle,
    expectedBotId,
    botName,
    botVoice,
  ]);

  // End closes the screen.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the session closing (End, or ended elsewhere) pops this route
  useEffect(() => {
    if (snapshot.runtime.open) seenOpen.current = true;
    else if (seenOpen.current && navigation.canGoBack()) navigation.goBack();
  }, [snapshot.runtime.open, navigation]);

  return <VoiceStage snapshot={snapshot} />;
}

function VoiceStage(props: { readonly snapshot: VoiceModeSnapshot }) {
  const window = useWindowDimensions();
  const metrics = useNativeLayoutMetrics();
  const insets = useSafeAreaInsets();
  const style = useVoiceOrbStyle();
  const bot = useVoiceBotForChat(
    props.snapshot.scope?.environmentId ?? null,
    props.snapshot.scope?.threadId ?? null,
  );
  const layout = voiceLayout(metrics, window, Platform.OS === "ios" && Platform.isPad);
  const ground = useRef<ComponentRef<typeof View>>(null);
  const [frame, onGroundLayout] = useWindowFrame(window, ground);
  const { posture } = layout;
  const { snapshot } = props;
  // The screen's container may already leave out a side's safe area (the Duo's outer display
  // does, for its camera), so the room is the ground's own frame, less what's left of each inset.
  const inset = {
    top: Math.max(0, insets.top - frame.y),
    bottom: Math.max(0, insets.bottom - (window.height - frame.y - frame.height)),
    left: Math.max(0, insets.left - frame.x),
    right: Math.max(0, insets.right - (window.width - frame.x - frame.width)),
  };
  const fold =
    layout.fold === null
      ? null
      : {
          ...layout.fold,
          start: layout.fold.start - (layout.fold.axis === "vertical" ? frame.x : frame.y),
          end: layout.fold.end - (layout.fold.axis === "vertical" ? frame.x : frame.y),
        };
  const orbState = voiceOrbState(snapshot.view);
  const still = voiceOrbStill(snapshot);
  const scale = Math.max(window.fontScale, 1);
  const captionHeight = CAPTION_LINES * 25 * scale;
  const stateRoom = STATE_ROOM * scale;
  const pairRoom = CONTROL + 12 + ACTION_ROOM * scale;
  const hasWork = snapshot.runtime.workItems.length > 0;
  const visibleWorkCount = Math.min(snapshot.runtime.workItems.length, 4);
  const desiredWorkTrayHeight = hasWork
    ? Math.ceil(
        (visibleWorkCount * WORK_TRAY_ROW + Math.max(0, visibleWorkCount - 1) * WORK_TRAY_GAP + 8) *
          scale,
      )
    : 0;
  // Bot chats show the bot's own expressive face; ordinary sessions keep the native orb.
  const orb = (size: number) =>
    bot && bot.bot.avatar.kind === "mascot" ? (
      <VoiceBotAvatar
        avatar={bot.bot.avatar}
        identity={bot.bot.id}
        snapshot={snapshot}
        size={size}
        still={still}
        ground="page"
      />
    ) : (
      <VoiceOrb style={style} state={orbState} size={size} still={still} />
    );

  if (posture === "tabletop" && fold) {
    // The upper half stands facing you with the orb and the words; the lower half lies on the
    // table under your hands with the active work tray and controls.
    const upper = { width: frame.width - inset.left - inset.right, height: fold.start - inset.top };
    // At the largest text sizes the caption gives up lines before it reaches the crease.
    const line = 25 * scale;
    const lines = Math.max(
      1,
      Math.min(CAPTION_LINES, Math.floor((upper.height - 120 - stateRoom) / line)),
    );
    const size = voiceOrbSize(
      { width: upper.width, height: upper.height - stateRoom - lines * line - 24 },
      0.85,
    );
    const group = size + stateRoom + lines * line;
    const lowerHeight = Math.max(0, frame.height - fold.end - inset.bottom);
    const tabletopTrayMaxHeight = hasWork
      ? Math.max(
          WORK_TRAY_MIN,
          Math.min(
            Math.max(WORK_TRAY_MIN, Math.round(lowerHeight - pairRoom - 28)),
            Math.ceil(160 * scale),
            desiredWorkTrayHeight,
          ),
        )
      : 0;
    return (
      <View ref={ground} style={styles.ground} onLayout={onGroundLayout}>
        <View
          style={[
            styles.stack,
            {
              top: inset.top + opticalTop(upper.height, group),
              left: inset.left,
              right: inset.right,
            },
          ]}
        >
          {orb(size)}
          <VoiceStateLine snapshot={snapshot} room={STATE_ROOM} withAction={false} />
          <View style={styles.caption}>
            <VoiceCaption view={snapshot.view} lines={lines} />
          </View>
        </View>
        <View
          style={[
            styles.region,
            { top: fold.end, bottom: inset.bottom, left: inset.left, right: inset.right },
          ]}
        >
          {hasWork ? (
            <View style={styles.tabletopTray}>
              <VoiceWorkTray
                items={snapshot.runtime.workItems}
                cancellingTaskIds={snapshot.runtime.cancellingTaskIds}
                maxHeight={tabletopTrayMaxHeight}
              />
            </View>
          ) : null}
          <PairedControls snapshot={snapshot} />
        </View>
      </View>
    );
  }

  if (posture === "book" && fold) {
    // The orb and its controls on the leading page; the conversation and active work tray on the
    // other, newest at the bottom. Nothing sits in the crease.
    const leading = {
      width: fold.start - inset.left,
      height: frame.height - inset.top - inset.bottom,
    };
    const size = voiceOrbSize(
      { width: leading.width, height: leading.height - stateRoom - pairRoom },
      0.8,
    );
    const group = size + stateRoom + pairRoom;
    const top = inset.top + opticalTop(leading.height, group);
    // The conversation's last line ends level with the foot of Mute and End.
    const pairFoot = top + size + stateRoom + CONTROL;
    const pageBottom = Math.max(inset.bottom, frame.height - pairFoot - FOOT_DESCENT);
    const trailingHeight = Math.max(0, frame.height - inset.top - pageBottom);
    const bookTrayMaxHeight = hasWork
      ? Math.max(
          WORK_TRAY_MIN,
          Math.min(
            Math.round(trailingHeight * 0.36),
            Math.ceil(160 * scale),
            desiredWorkTrayHeight,
          ),
        )
      : 0;
    return (
      <View ref={ground} style={styles.ground} onLayout={onGroundLayout}>
        <View
          style={[
            styles.stack,
            {
              top,
              left: inset.left,
              width: leading.width,
            },
          ]}
        >
          {orb(size)}
          <VoiceStateLine snapshot={snapshot} room={STATE_ROOM} withAction={false} />
          <PairedControls snapshot={snapshot} />
        </View>
        <View
          style={[
            styles.page,
            {
              left: fold.end,
              right: inset.right,
              top: inset.top,
              bottom: pageBottom,
            },
          ]}
        >
          <View style={styles.transcriptFill}>
            <VoiceTranscript snapshot={snapshot} />
          </View>
          {hasWork ? (
            <VoiceWorkTray
              items={snapshot.runtime.workItems}
              cancellingTaskIds={snapshot.runtime.cancellingTaskIds}
              maxHeight={bookTrayMaxHeight}
            />
          ) : null}
        </View>
      </View>
    );
  }

  // An iPhone, the Duo closed or standing upright: the orb, the words and Mute and End paired
  // under them as one group a little above centre, as FaceTime keeps its controls together. The
  // group's height accounts for a bounded scrollable work tray so 4 active rows never overlap or
  // clip the orb or controls.
  const column = Math.min(frame.width - inset.left - inset.right, 440);
  const middle = frame.height - inset.top - inset.bottom;
  const baseBelow = stateRoom + captionHeight + PAIR_GAP + pairRoom;
  const availableForTray = Math.max(WORK_TRAY_MIN, middle - 120 - baseBelow - 24);
  const phoneTrayMaxHeight = hasWork
    ? Math.max(
        WORK_TRAY_MIN,
        Math.min(availableForTray, Math.round(middle * 0.24), desiredWorkTrayHeight),
      )
    : 0;
  const workRoom = hasWork ? phoneTrayMaxHeight + WORK_TRAY_MARGIN : 0;
  const below = baseBelow + workRoom;
  // A little under the pages' share of the width, so the sphere leaves the words room to lead.
  const size = voiceOrbSize({ width: column * 0.88, height: middle - below - 48 }, 0.8);
  // Centred on what usually shows: the row under the pair (an action, the route) is often
  // empty, so it hangs below rather than lifting the group.
  const shown = size + below - ACTION_ROOM * scale;
  return (
    <View ref={ground} style={styles.ground} onLayout={onGroundLayout}>
      {/* At the largest text sizes the orb and words scroll; Mute and End stay put under them. */}
      <ScrollView
        bounces={false}
        style={styles.phoneWords}
        contentContainerStyle={{
          alignItems: "center",
          alignSelf: "center",
          width: column,
          paddingTop: inset.top + opticalTop(middle, shown),
        }}
      >
        {orb(size)}
        <VoiceStateLine snapshot={snapshot} room={STATE_ROOM} withAction={false} />
        <View style={styles.caption}>
          <VoiceCaption view={snapshot.view} lines={CAPTION_LINES} />
        </View>
        {hasWork ? (
          <View style={[styles.caption, styles.phoneTray]}>
            <VoiceWorkTray
              items={snapshot.runtime.workItems}
              cancellingTaskIds={snapshot.runtime.cancellingTaskIds}
              maxHeight={phoneTrayMaxHeight}
            />
          </View>
        ) : null}
      </ScrollView>
      <View style={{ paddingTop: PAIR_GAP, paddingBottom: inset.bottom }}>
        <PairedControls snapshot={snapshot} />
      </View>
    </View>
  );
}

interface Frame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where the ground sits in the window, read on layout; the whole window until then. */
function useWindowFrame(
  window: { readonly width: number; readonly height: number },
  ground: React.RefObject<ComponentRef<typeof View> | null>,
): readonly [Frame, () => void] {
  const [frame, setFrame] = useState<Frame | null>(null);
  const onLayout = () => {
    ground.current?.measureInWindow((x, y, width, height) => {
      if (width === 0 || height === 0) return;
      setFrame((last) =>
        last && last.x === x && last.y === y && last.width === width && last.height === height
          ? last
          : { x, y, width, height },
      );
    });
  };
  return [frame ?? { x: 0, y: 0, width: window.width, height: window.height }, onLayout] as const;
}

/** Where the voice plays when it isn't the phone itself, or when taking turns on speakers. */
function RouteChip(props: { readonly snapshot: VoiceModeSnapshot }) {
  const gt = useGT();
  const { route, effectiveMode } = props.snapshot.runtime;
  const away = route !== null && route.kind !== "speaker" && route.kind !== "receiver";
  const takeTurns = effectiveMode === "takeTurns";
  const show = away || takeTurns;
  return (
    <View
      style={styles.route}
      accessible={show}
      accessibilityLabel={
        away ? gt`Playing on ${route.output}` : takeTurns ? gt`Take turns mode active` : undefined
      }
    >
      {away ? (
        <>
          <MSymbol
            name={
              route.kind === "car"
                ? "car.fill"
                : route.kind === "bluetooth"
                  ? "airpodspro"
                  : "headphones"
            }
            size={15}
            color="secondaryLabel"
          />
          <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
            {route.output}
          </MText>
        </>
      ) : takeTurns ? (
        <>
          <MSymbol name="arrow.left.arrow.right" size={14} color="secondaryLabel" />
          <MText variant="footnote" color="secondaryLabel" numberOfLines={1}>
            {gt`Take turns`}
          </MText>
        </>
      ) : null}
    </View>
  );
}

/** Mute and End side by side, as FaceTime pairs its controls, with the action or route under. */
function PairedControls(props: { readonly snapshot: VoiceModeSnapshot }) {
  const { fontScale } = useWindowDimensions();
  return (
    <View style={styles.paired}>
      <View style={styles.pair}>
        <VoiceMuteButton muted={props.snapshot.runtime.muted} size={CONTROL} />
        <VoiceEndButton size={CONTROL} />
      </View>
      <View style={[styles.under, { height: ACTION_ROOM * Math.max(fontScale, 1) }]}>
        <ActionOrRoute snapshot={props.snapshot} />
      </View>
    </View>
  );
}

function ActionOrRoute(props: { readonly snapshot: VoiceModeSnapshot }) {
  return voiceStateNeedsYou(props.snapshot) || voiceSpeechStoppable(props.snapshot) ? (
    <VoiceStateAction snapshot={props.snapshot} />
  ) : (
    <RouteChip snapshot={props.snapshot} />
  );
}

const CONTROL = 72;
/** Between the words and Mute and End. */
const PAIR_GAP = 28;
/** Two lines of state words (or a launch line and its detail), at the default text size. */
const STATE_ROOM = 50;
/** The transcript's last line sits on the controls' foot by its letters, descenders below. */
const FOOT_DESCENT = 8;
const CAPTION_LINES = 3;
/** The row under paired controls: an action capsule, or the route. */
const ACTION_ROOM = 44;
/** Compact work tray geometry used to reserve height without overlapping the orb or controls. */
const WORK_TRAY_ROW = 44;
const WORK_TRAY_GAP = 5;
const WORK_TRAY_MARGIN = 10;
const WORK_TRAY_MIN = 52;

const styles = StyleSheet.create({
  ground: { flex: 1, backgroundColor: MatterColors.background },
  region: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    paddingHorizontal: 28,
  },
  stack: { position: "absolute", alignItems: "center" },
  caption: { alignSelf: "stretch", paddingHorizontal: 28 },
  phoneWords: { flexGrow: 0, flexShrink: 1 },
  phoneTray: { marginTop: WORK_TRAY_MARGIN },
  tabletopTray: { alignSelf: "stretch", maxWidth: 440 },
  page: { position: "absolute", paddingHorizontal: 28, gap: 12 },
  transcriptFill: { flex: 1, alignSelf: "stretch" },
  paired: { alignItems: "center", gap: 12 },
  pair: { flexDirection: "row", gap: 28 },
  under: { justifyContent: "center", alignItems: "center" },
  route: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 20,
  },
});
