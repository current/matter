import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Keyboard, Pressable, StyleSheet, View } from "react-native";

import * as Dialog from "../../../../components/ui/Dialog";
import { useEnvironmentScope } from "../../../../state/session";
import { matterPhoneActions, useMatterPhone } from "../api/matterPhone";
import { useChatGround } from "../chat/chatColors";
import { type QueuedCount, QueuedTrace } from "../chat/QueuedPreview";
import { ComposerFold } from "../composer/ComposerFold";
import { useFloatingQuietInk } from "../composer/ComposerRow";
import { useMatterRootNavigation } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import { GlassControl } from "../ui/GlassMaterial";
import { errorHaptic, tapHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  useAccessibilityTextSize,
  useLayoutMargin,
  useMatterFillInk,
  useMatterTint,
  useMatterTintFill,
} from "../ui/tokens";
import {
  CallClock,
  CallDisc,
  callColor,
  describeCallError,
  useStandingWords,
  transferDetail,
} from "./CallParts";
import {
  callStanding,
  lastHeardLine,
  liveCallElsewhere,
  liveCallForThread,
  type MachineCall,
} from "./phoneCalls";

export const CALL_ROW_HEIGHT = 56;
const PILL_HEIGHT = 36;
const END_DISC = 36;
const REPLY_HEIGHT = 32;

type Shown =
  | { readonly kind: "here"; readonly entry: MachineCall }
  | { readonly kind: "elsewhere"; readonly entry: MachineCall };

/** What the lane over a composer shows of a live call. */
export function useLaneCall(
  thread: { readonly environmentId: string; readonly threadId: string } | null,
): Shown | null {
  const calls = useMatterPhone().calls;
  const here = thread === null ? null : liveCallForThread(calls.values(), thread);
  if (here !== null) return { kind: "here", entry: here };
  const elsewhere = liveCallElsewhere(calls.values(), thread);
  return elsewhere === null ? null : { kind: "elsewhere", entry: elsewhere };
}

/**
 * The live call, in the lane over a composer. In the chat that placed it, a row with who is being
 * called, where the call stands, its timer and Hang Up, which opens the call. Everywhere else
 * (`thread` null is Home), a small capsule that goes back to that chat. It folds in and out
 * inside the dock's measured height and keeps the call drawn while it folds away.
 */
export function LiveCallLane(props: {
  readonly thread: { readonly environmentId: string; readonly threadId: string } | null;
  /** What the call's row keeps clear at its end for the round arrow. */
  readonly end?: number;
  readonly queued?: QueuedCount | null;
}) {
  const { queued = null } = props;
  const margin = useLayoutMargin();
  const current = useLaneCall(props.thread);
  const [shown, setShown] = useState(current);
  if (
    current !== null &&
    (shown === null || shown.kind !== current.kind || shown.entry !== current.entry)
  ) {
    setShown(current);
  }
  const content = current ?? shown;
  return (
    <ComposerFold open={current !== null} anchor="bottom" fade={false}>
      {content === null ? null : (
        <View style={[styles.lane, { paddingHorizontal: margin }]} pointerEvents="box-none">
          {content.kind === "here" ? (
            <View style={[styles.fill, { marginRight: props.end ?? 0 }]}>
              <CallRow entry={content.entry} queued={queued} />
            </View>
          ) : (
            <ReturnToCallPill entry={content.entry} queued={queued} />
          )}
        </View>
      )}
    </ComposerFold>
  );
}

interface CallProps {
  readonly entry: MachineCall;
  readonly queued: QueuedCount | null;
}

/** What VoiceOver reads of a call, then of the messages waiting beside it. */
const withQueued = (label: string, queued: QueuedCount | null) =>
  queued === null ? label : `${label}, ${queued.spoken}`;

function CallRow(props: CallProps) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const words = useStandingWords();
  const { environmentId, call } = props.entry;
  const canOperate = useEnvironmentScope(
    environmentId as EnvironmentId,
    AuthOrchestrationOperateScope,
  );
  const tintFill = useMatterTintFill();
  const fillInk = useMatterFillInk();
  const quietInk = useFloatingQuietInk();
  const ground = useChatGround().hex;
  const largeText = useAccessibilityTextSize();
  const [ending, setEnding] = useState(false);
  const standing = callStanding(call);
  const asking = standing === "asking";
  // Once handed over, what was last said is the user's own call; the row says what to do instead.
  const detail = asking
    ? call.pendingQuestion
    : call.status === "taken-over"
      ? transferDetail(call)
      : // A problem on a call still up (its hang-up didn't go through) is the user's to act on.
        (call.error ?? lastHeardLine(call.transcript));
  const status = words(standing);
  // VoiceOver hears what the row shows after a handover: which phone rings, or that the assistant left.
  const spoken =
    (call.status === "taken-over" || call.error !== null) && detail
      ? `${status}, ${detail}`
      : status;
  const open = (reply: boolean) => {
    Keyboard.dismiss();
    root.navigate("PhoneCall", { environmentId, callId: call.id, ...(reply ? { reply } : {}) });
  };
  const hangUp = () => {
    if (ending) return;
    tapHaptic();
    setEnding(true);
    matterPhoneActions.hangUp(environmentId as EnvironmentId, call.id).then(
      () => setEnding(false),
      (error: unknown) => {
        setEnding(false);
        errorHaptic();
        Dialog.alert(gt`Couldn’t Hang Up`, describeCallError(error, gt));
      },
    );
  };
  return (
    <GlassControl ground={ground} radius={CALL_ROW_HEIGHT / 2} style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={withQueued(
          asking
            ? gt`Call with ${{ name: call.recipientName }}. The assistant asks: ${{ question: call.pendingQuestion }}`
            : gt`Call with ${{ name: call.recipientName }}, ${{ status: spoken }}`,
          props.queued,
        )}
        accessibilityHint={
          asking ? gt`Opens the call to reply` : gt`Opens the call and its live transcript`
        }
        accessibilityActions={
          asking ? [{ name: "activate", label: gt`Reply to the assistant` }] : undefined
        }
        onAccessibilityAction={() => open(asking)}
        onPress={() => open(asking)}
        style={({ pressed }) => [styles.open, { opacity: pressed ? 0.55 : 1 }]}
      >
        <CallDisc call={call} size={36} />
        <View style={styles.text}>
          <View style={styles.titleLine}>
            <MText
              variant="subheadline"
              weight="600"
              numberOfLines={1}
              maxFontSizeMultiplier={1.4}
              style={styles.shrink}
            >
              {call.recipientName}
            </MText>
            <CallClock
              call={call}
              variant="footnote"
              maxFontSizeMultiplier={1.4}
              style={{ color: quietInk }}
            />
            {props.queued === null ? null : <QueuedTrace queued={props.queued} />}
          </View>
          {/* Status in label ink; the call's colour stays on its mark. A question or a problem gets two lines. */}
          <MText
            variant="footnote"
            numberOfLines={asking || largeText || call.error !== null ? 2 : 1}
            maxFontSizeMultiplier={1.4}
          >
            <MText variant="footnote" weight="600">
              {asking
                ? gt({ context: "before the question a phone assistant asks" })`Asks:`
                : status}
            </MText>
            {detail ? (
              // A question or a problem is the user's to act on: label ink, not the quiet one.
              asking || (call.error !== null && call.status !== "taken-over") ? (
                <MText variant="footnote">{`  ${detail}`}</MText>
              ) : (
                <MText variant="footnote" style={{ color: quietInk }}>{`  ${detail}`}</MText>
              )
            ) : null}
          </MText>
        </View>
        {asking && canOperate ? (
          <View style={[styles.reply, { backgroundColor: tintFill }]}>
            <MText
              variant="subheadline"
              weight="600"
              maxFontSizeMultiplier={1.4}
              style={{ color: fillInk }}
            >
              {gt({ context: "button: reply to the phone assistant's question" })`Reply`}
            </MText>
          </View>
        ) : null}
      </Pressable>
      {canOperate ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={ending ? gt`Hanging up…` : gt`Hang Up`}
          accessibilityState={{ disabled: ending, busy: ending }}
          disabled={ending}
          onPress={hangUp}
          style={({ pressed }) => [styles.endHit, { opacity: ending ? 0.4 : pressed ? 0.7 : 1 }]}
        >
          <View style={styles.end}>
            <MSymbol name="phone.down.fill" size={16} tintColor={MatterColors.white} />
          </View>
        </Pressable>
      ) : null}
    </GlassControl>
  );
}

/** Any chat but the call's, and Home: one tap back to the chat the call is in. */
function ReturnToCallPill(props: CallProps) {
  const gt = useGT();
  const root = useMatterRootNavigation();
  const openChat = useOpenChat();
  const quietInk = useFloatingQuietInk();
  const ground = useChatGround().hex;
  const tint = useMatterTint();
  const words = useStandingWords();
  const { environmentId, call } = props.entry;
  const threadId = call.threadId;
  if (threadId === null) return null;
  const standing = callStanding(call);
  const asking = standing === "asking";
  const status = words(standing);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={withQueued(
        asking
          ? gt`Call with ${{ name: call.recipientName }}. The assistant asks: ${{ question: call.pendingQuestion }}`
          : gt`Call with ${{ name: call.recipientName }}, ${{ status }}`,
        props.queued,
      )}
      accessibilityHint={asking ? gt`Opens the call to reply` : gt`Opens the chat the call is in`}
      onPress={() => {
        Keyboard.dismiss();
        // A question opens the call itself, on the line to the assistant.
        if (asking) root.navigate("PhoneCall", { environmentId, callId: call.id, reply: true });
        else openChat({ environmentId, threadId });
      }}
      style={({ pressed }) => [styles.pillHit, { opacity: pressed ? 0.55 : 1 }]}
    >
      <GlassControl ground={ground} radius={PILL_HEIGHT / 2} style={styles.pill}>
        <MSymbol
          name={asking ? "questionmark.bubble.fill" : "phone.fill"}
          size={asking ? 15 : 13}
          weight="medium"
          tintColor={callColor(call)}
        />
        <MText
          variant="subheadline"
          weight="500"
          numberOfLines={1}
          maxFontSizeMultiplier={1.6}
          style={styles.shrink}
        >
          {call.recipientName}
        </MText>
        {asking ? (
          <MText
            variant="subheadline"
            weight="600"
            numberOfLines={1}
            maxFontSizeMultiplier={1.6}
            style={{ color: tint }}
          >
            {gt({ context: "button: reply to the phone assistant's question" })`Reply`}
          </MText>
        ) : (
          <>
            {/* On the call needs no words; anything else (ringing, on hold, handed over) does. */}
            {standing === "talking" ? null : (
              <MText
                variant="footnote"
                numberOfLines={1}
                maxFontSizeMultiplier={1.6}
                style={{ color: quietInk, marginTop: 1 }}
              >
                {status}
              </MText>
            )}
            <CallClock
              call={call}
              variant="footnote"
              maxFontSizeMultiplier={1.6}
              style={{ color: quietInk, marginTop: 1 }}
            />
          </>
        )}
        {props.queued === null ? null : <QueuedTrace queued={props.queued} />}
      </GlassControl>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  lane: { flexDirection: "row", paddingBottom: 8 },
  fill: { flex: 1, minWidth: 0 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: CALL_ROW_HEIGHT,
    paddingLeft: 10,
    // The Hang Up disc sits 10pt in; its 44pt target takes the rest.
    paddingRight: 10 - (MatterSpace.hit - END_DISC) / 2,
    gap: 10 - (MatterSpace.hit - END_DISC) / 2,
  },
  open: {
    flex: 1,
    minWidth: 0,
    minHeight: CALL_ROW_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  endHit: {
    width: MatterSpace.hit,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1, minWidth: 0, gap: 1, paddingVertical: 8 },
  reply: {
    minHeight: REPLY_HEIGHT,
    paddingHorizontal: 13,
    borderRadius: REPLY_HEIGHT / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  titleLine: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  shrink: { flexShrink: 1 },
  end: {
    width: END_DISC,
    height: END_DISC,
    borderRadius: END_DISC / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: MatterColors.red,
  },
  // A 44pt target for the 36pt capsule: the lane's 8pt under it is part of the target.
  pillHit: {
    maxWidth: "100%",
    paddingBottom: MatterSpace.hit - PILL_HEIGHT,
    marginBottom: PILL_HEIGHT - MatterSpace.hit,
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: PILL_HEIGHT,
    paddingHorizontal: 14,
    maxWidth: "100%",
  },
});
