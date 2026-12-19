import { useEffect } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";

import { voiceOrbState } from "../../../../../../../matter/voice-assistant/voiceOrbState";
import {
  VoiceCaption,
  VoiceEndButton,
  VoiceMuteButton,
  VoiceStateAction,
  VoiceStateLine,
  VoiceWorkTray,
  useLinesHeight,
  voiceOrbStill,
  voiceStateHasAction,
} from "./VoiceControls";
import { matterNavigationRef } from "../navigation/matterLinking";
import { VoiceBotAvatar, useVoiceBotForChat } from "./VoiceBotAvatar";
import { VoiceOrb } from "./VoiceOrb";
import { useVoiceOrbStyle } from "./voiceOrbStyleStore";
import {
  endVoiceMode,
  getVoiceModeSnapshot,
  useVoiceMode,
  useVoiceModeInChat,
} from "./voiceModeStore";

const ORB_BOX = 112;
const CONTROL = 52;
/** One line of state words ("Muted", where a launch goes), empty in most states. */
const STATE_ROW = 22;
const STAGE_EASE = Easing.out(Easing.cubic);
const STAGE_IN = FadeIn.duration(260).easing(STAGE_EASE).reduceMotion(ReduceMotion.Never);
const STAGE_OUT = FadeOut.duration(180).easing(STAGE_EASE).reduceMotion(ReduceMotion.Never);
const STAGE_REDUCED_IN = FadeIn.duration(200).easing(STAGE_EASE).reduceMotion(ReduceMotion.Never);
const STAGE_REDUCED_OUT = FadeOut.duration(200).easing(STAGE_EASE).reduceMotion(ReduceMotion.Never);

/**
 * Voice Mode in its chat: the orb sits over the composer, with Mute and End beside it, and the
 * words of the moment under it. The composer below stays usable for typing.
 */
export function VoiceChatStage(props: {
  readonly environmentId: string | null;
  readonly threadId: string | null;
}) {
  const here = useVoiceModeInChat(props.environmentId, props.threadId);
  if (!here) return null;
  return <Stage environmentId={props.environmentId} threadId={props.threadId} />;
}

/** Chats hosting the session's stage right now; leaving the last one ends the session. */
let hosts = 0;

function Stage(props: { readonly environmentId: string | null; readonly threadId: string | null }) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the chat must close the mic, or it would listen with nothing on screen to end it
  useEffect(() => {
    hosts += 1;
    return () => {
      hosts -= 1;
      // A tick later, so a remount (or the same chat moving to another layout) keeps it.
      setTimeout(() => {
        const { runtime, scope } = getVoiceModeSnapshot();
        if (hosts === 0 && runtime.open && scope?.threadId === props.threadId) endVoiceMode();
      }, 0);
    };
  }, [props.threadId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a chat pushed over this one, or a drawer section in Home's place, keeps it mounted underneath, so the mic would listen with nothing of the session on screen
  useEffect(
    () =>
      matterNavigationRef.addListener("state", () => {
        if (!chatCovered(props.threadId)) return;
        if (getVoiceModeSnapshot().scope?.threadId === props.threadId) endVoiceMode();
      }),
    [props.threadId],
  );
  return <StageBody environmentId={props.environmentId} threadId={props.threadId} />;
}

/** Another chat, or a shell section other than Home, now fills the screen; sheets don't count. */
function chatCovered(threadId: string | null): boolean {
  const root = matterNavigationRef.getRootState();
  const top = root?.routes[root.index];
  if (top?.name === "Chat") {
    return (top.params as { readonly threadId?: string } | undefined)?.threadId !== threadId;
  }
  if (top?.name !== "Main" || !top.state) return false;
  const section = top.state.routes[top.state.index ?? 0];
  return section !== undefined && section.name !== "HomeTab";
}

function StageBody(props: {
  readonly environmentId: string | null;
  readonly threadId: string | null;
}) {
  const snapshot = useVoiceMode();
  const style = useVoiceOrbStyle();
  const bot = useVoiceBotForChat(props.environmentId, props.threadId);
  const reduced = useReducedMotion();
  const { fontScale } = useWindowDimensions();
  const captionHeight = useLinesHeight(2, "callout");
  const still = voiceOrbStill(snapshot);
  return (
    <Animated.View
      entering={reduced ? STAGE_REDUCED_IN : STAGE_IN}
      exiting={reduced ? STAGE_REDUCED_OUT : STAGE_OUT}
      style={styles.stage}
    >
      <View style={styles.row}>
        <VoiceMuteButton muted={snapshot.runtime.muted} size={CONTROL} />
        {bot && bot.bot.avatar.kind === "mascot" ? (
          <VoiceBotAvatar
            avatar={bot.bot.avatar}
            identity={bot.bot.id}
            snapshot={snapshot}
            size={ORB_BOX}
            still={still}
            ground="chat"
          />
        ) : (
          <VoiceOrb
            style={style}
            state={voiceOrbState(snapshot.view)}
            size={ORB_BOX}
            still={still}
          />
        )}
        <VoiceEndButton size={CONTROL} />
      </View>
      {/* Fixed rows, so a state's words or its action never move Mute and End under a finger. */}
      <View style={[styles.state, { height: Math.ceil(STATE_ROW * Math.max(fontScale, 1)) }]}>
        <VoiceStateLine snapshot={snapshot} room={0} withAction={false} />
      </View>
      <View style={[styles.words, { height: captionHeight }]}>
        {voiceStateHasAction(snapshot) ? (
          <View style={styles.action}>
            <VoiceStateAction snapshot={snapshot} />
          </View>
        ) : (
          <VoiceCaption view={snapshot.view} lines={2} variant="callout" ground="chat" />
        )}
      </View>
      <VoiceWorkTray
        items={snapshot.runtime.workItems}
        cancellingTaskIds={snapshot.runtime.cancellingTaskIds}
        maxHeight={132}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  stage: { paddingHorizontal: 20, paddingBottom: 8, gap: 2 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  state: { justifyContent: "flex-end", paddingHorizontal: 8 },
  words: { justifyContent: "center", paddingHorizontal: 8 },
  action: { alignItems: "center" },
});
