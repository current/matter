import { useEffect } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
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
  voiceSpeechStoppable,
  voiceStateNeedsYou,
} from "./VoiceControls";
import { matterNavigationRef } from "../navigation/matterLinking";
import { VoiceBotAvatar, useVoiceBotForChat } from "./VoiceBotAvatar";
import { voiceChatCovered, voiceChatKey } from "./voiceModeScope";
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
const hosts = new Map<string, number>();

function Stage(props: { readonly environmentId: string | null; readonly threadId: string | null }) {
  const key = voiceChatKey(props);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving the chat must close the mic, or it would listen with nothing on screen to end it
  useEffect(() => {
    if (!key) return;
    hosts.set(key, (hosts.get(key) ?? 0) + 1);
    return () => {
      const remaining = (hosts.get(key) ?? 1) - 1;
      if (remaining) hosts.set(key, remaining);
      else hosts.delete(key);
      // A tick later, so a remount (or the same chat moving to another layout) keeps it.
      setTimeout(() => {
        const { runtime, scope } = getVoiceModeSnapshot();
        if (!hosts.has(key) && runtime.open && voiceChatKey(scope) === key) endVoiceMode();
      }, 0);
    };
  }, [key]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a chat pushed over this one, or a drawer section in Home's place, keeps it mounted underneath, so the mic would listen with nothing of the session on screen
  useEffect(
    () =>
      matterNavigationRef.addListener("state", () => {
        const root = matterNavigationRef.getRootState();
        if (!key || !voiceChatCovered(key, root?.routes[root.index])) return;
        if (voiceChatKey(getVoiceModeSnapshot().scope) === key) endVoiceMode();
      }),
    [key],
  );
  return <StageBody environmentId={props.environmentId} threadId={props.threadId} />;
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
  const needsYou = voiceStateNeedsYou(snapshot);
  // Large words, the keyboard and the composer together would push Mute and End off the top.
  const typing = useKeyboardState((state) => state.isVisible) && fontScale > 1.3;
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
        {voiceSpeechStoppable(snapshot) ? (
          <View style={styles.action}>
            <VoiceStateAction snapshot={snapshot} plain />
          </View>
        ) : (
          <VoiceStateLine snapshot={snapshot} room={0} withAction={false} />
        )}
      </View>
      {typing && !needsYou ? null : (
        <View style={[styles.words, { height: captionHeight }]}>
          {needsYou ? (
            <View style={styles.action}>
              <VoiceStateAction snapshot={snapshot} />
            </View>
          ) : (
            <VoiceCaption view={snapshot.view} lines={2} variant="callout" ground="chat" />
          )}
        </View>
      )}
      {typing ? null : (
        <VoiceWorkTray
          items={snapshot.runtime.workItems}
          cancellingTaskIds={snapshot.runtime.cancellingTaskIds}
          maxHeight={132}
        />
      )}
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
