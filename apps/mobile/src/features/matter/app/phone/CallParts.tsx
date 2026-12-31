import type { PhoneCall } from "@t3tools/contracts/matterPhone";
import type { SFSymbol } from "expo-symbols";
import { useGT } from "gt-react-native";
import { StyleSheet, View, type ColorValue } from "react-native";

import { useVisibleSecondClock } from "../../../threads/use-visible-second-clock";
import { isMatterBotsRequestError } from "../api/matterBots";
import { useComposerQuietInk } from "../composer/ComposerRow";
import { MSymbol } from "../ui/MSymbol";
import { MText, type MTextProps } from "../ui/MText";
import { MatterColors, tileFill, useMatterGlyphScale, useMatterTint } from "../ui/tokens";
import {
  callElapsedMs,
  callStanding,
  formatCallClock,
  formatPhoneNumber,
  isCallOnLine,
  isPhoneCallHungUpByUser,
  outcomeTone,
  transcriptBlocks,
  type CallStanding,
} from "./phoneCalls";

/**
 * A call's small secondary words (when, how long, notes), in the composer's grey: at least 4.5:1
 * on a cell and on glass in light and dark, where `secondaryLabel` is 3.5:1 on a white cell.
 */
export function CallQuietText(props: MTextProps) {
  const ink = useComposerQuietInk();
  return <MText {...props} style={[props.style, { color: ink }]} />;
}

/** Where a call on the line stands, in words. */
export function useStandingWords(): (standing: CallStanding) => string {
  const gt = useGT();
  return (standing) => {
    switch (standing) {
      case "dialing":
        return gt({ context: "a phone call being placed" })`Calling…`;
      case "ringing":
        return gt({ context: "a phone call ringing" })`Ringing…`;
      case "on-hold":
        return gt({ context: "a phone call on hold" })`On hold`;
      case "asking":
        return gt({
          context: "the assistant on a phone call asks the user",
        })`Has a question for you`;
      case "transferred":
        return gt({ context: "the user took over a phone call" })`Transferred to your phone`;
      case "ringing-you":
        return gt({
          context: "a phone call being transferred: the user's own phone rings",
        })`Ringing your phone…`;
      case "with-you":
        return gt({
          context: "a transferred phone call was picked up on the user's phone",
        })`Connected to your phone`;
      case "not-answered":
        return gt({
          context: "the user's phone did not answer a transferred call",
        })`Your phone wasn’t answered`;
      case "transfer-failed":
        return gt({
          context: "a phone call could not be transferred to the user's phone",
        })`Couldn’t reach your phone`;
      case "talking":
        return gt({ context: "a phone call in progress" })`On the call`;
    }
  };
}

/**
 * What a handed-over call's row says beside where it stands: which phone to answer while it
 * rings. Null otherwise: the other standings' own words leave no room for more on one line.
 */
export const transferDetail = (
  call: Pick<PhoneCall, "status" | "pendingQuestion" | "transfer">,
): string | null =>
  callStanding(call) === "ringing-you" && call.transfer
    ? formatPhoneNumber(call.transfer.to)
    : null;

/** How a finished call went, in words. */
export function useOutcomeWords(): (
  call: Pick<PhoneCall, "outcome" | "transfer" | "endedBy">,
) => string {
  const gt = useGT();
  return (call) => {
    switch (call.outcome) {
      case "success":
        return gt({ context: "phone call outcome" })`Done`;
      case "partial":
        return isPhoneCallHungUpByUser(call)
          ? gt({ context: "phone call outcome" })`You hung up`
          : gt({ context: "phone call outcome" })`Partly done`;
      case "failed":
        return gt({ context: "phone call outcome" })`Failed`;
      case "no-answer":
        return gt({ context: "phone call outcome" })`No answer`;
      case "busy":
        return gt({ context: "phone call outcome" })`Busy`;
      case "voicemail":
        return gt({ context: "phone call outcome" })`Voicemail`;
      case "canceled":
        return gt({ context: "phone call outcome" })`Canceled`;
      case "taken-over":
        switch (call.transfer?.state) {
          case "answered":
            return gt({ context: "phone call outcome" })`Connected to your phone`;
          case "no-answer":
            return gt({
              context: "phone call outcome: the user's phone did not answer the transfer",
            })`Transfer not answered`;
          case "failed":
            return gt({ context: "phone call outcome" })`Transfer failed`;
          default:
            return gt({ context: "phone call outcome" })`Transferred to you`;
        }
      case null:
        return gt({ context: "phone call outcome" })`Ended`;
    }
  };
}

const TONES = {
  green: MatterColors.green,
  orange: MatterColors.orange,
  red: MatterColors.red,
  gray: MatterColors.gray,
} as const;

/** The call's colour: green on the line, orange while it waits on the user, then its outcome's. */
export function callColor(call: PhoneCall): ColorValue {
  if (!isCallOnLine(call)) return TONES[outcomeTone(call)];
  const standing = callStanding(call);
  return standing === "transfer-failed"
    ? MatterColors.red
    : standing === "asking" || standing === "not-answered"
      ? MatterColors.orange
      : MatterColors.green;
}

/** The call's glyph, so a list of calls reads by shape as well as colour. */
export function callGlyph(call: PhoneCall): SFSymbol {
  if (isCallOnLine(call)) {
    const standing = callStanding(call);
    return standing === "asking"
      ? "questionmark"
      : standing === "not-answered"
        ? "phone.arrow.down.left.fill"
        : standing === "transfer-failed"
          ? "xmark"
          : standing === "ringing-you" || standing === "transferred"
            ? "phone.arrow.right.fill"
            : "phone.fill";
  }
  switch (call.outcome) {
    case "success":
      return "checkmark";
    case "partial":
      return isPhoneCallHungUpByUser(call) ? "phone.down.fill" : "exclamationmark";
    case "failed":
      return "xmark";
    case "voicemail":
      return "recordingtape";
    case "taken-over":
      return call.transfer?.state === "no-answer"
        ? "phone.arrow.down.left.fill"
        : call.transfer?.state === "failed"
          ? "xmark"
          : "phone.arrow.right.fill";
    default:
      return "phone.down.fill";
  }
}

/** The call's mark: a white glyph on its colour, as the Phone app marks a call. */
export function CallDisc(props: { readonly call: PhoneCall; readonly size: number }) {
  const scale = Math.min(1.4, useMatterGlyphScale());
  const size = Math.round(props.size * scale);
  return (
    <View
      style={[
        styles.disc,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: tileFill(callColor(props.call)),
        },
      ]}
    >
      <MSymbol
        name={callGlyph(props.call)}
        size={Math.round(size * 0.46)}
        weight="semibold"
        tintColor={MatterColors.white}
      />
    </View>
  );
}

/** Counts from the answer, ticking alone so what holds it doesn't render every second. */
export function CallClock(props: { readonly call: PhoneCall } & Omit<MTextProps, "children">) {
  const { call, ...text } = props;
  const nowMs = useVisibleSecondClock(call.endedAt === null && call.answeredAt !== null);
  const elapsed = callElapsedMs(call, nowMs);
  if (elapsed === null) return null;
  return (
    <MText tabular numberOfLines={1} {...text}>
      {formatCallClock(elapsed)}
    </MText>
  );
}

/**
 * The conversation as Notes sets a call's transcript: each speaker's name over what they said,
 * with the keys pressed, holds and the user's instructions as quiet lines between.
 */
export function CallTranscript(props: { readonly call: PhoneCall }) {
  const gt = useGT();
  const tint = useMatterTint();
  const quietInk = useComposerQuietInk();
  const { call } = props;
  const blocks = transcriptBlocks(call.transcript);
  if (blocks.length === 0) {
    return (
      <CallQuietText>
        {!isCallOnLine(call)
          ? gt`Nothing was said on this call.`
          : call.answeredAt === null
            ? gt`Waiting for an answer…`
            : gt`Listening…`}
      </CallQuietText>
    );
  }
  return (
    <View style={styles.transcript}>
      {blocks.map((block) =>
        block.kind === "note" ? (
          <CallQuietText key={block.key} variant="footnote">
            {block.text}
          </CallQuietText>
        ) : (
          <View key={block.key} style={styles.turn}>
            <MText
              variant="footnote"
              weight="600"
              accessibilityRole="header"
              style={{ color: block.speaker === "assistant" ? tint : quietInk }}
            >
              {block.speaker === "assistant"
                ? gt({ context: "the voice assistant speaking on a phone call" })`Assistant`
                : call.recipientName}
            </MText>
            <MText selectable>{block.text}</MText>
          </View>
        ),
      )}
    </View>
  );
}

/** Why a call's control failed, in words; the server's codes are `PhoneError` reasons. */
export function describeCallError(error: unknown, gt: ReturnType<typeof useGT>): string {
  if (isMatterBotsRequestError(error)) {
    switch (error.code) {
      case "not_live":
        return gt`The call has already ended, or nobody has answered yet.`;
      case "not_found":
        return gt`The machine no longer has this call.`;
      case "not_configured":
        return gt`To take over calls, verify your own number in Settings → Bots and add-ons → Phone Calls on that machine.`;
      case "provider":
        return gt`The phone service didn’t accept that. Try again.`;
      case "disabled":
        return gt`Phone Calls is turned off on that machine.`;
    }
    if (error.status === 403)
      return gt`This device isn’t allowed to control calls on that machine.`;
    return gt`Something went wrong. Try again.`;
  }
  return gt`The machine couldn’t be reached.`;
}

const styles = StyleSheet.create({
  disc: { alignItems: "center", justifyContent: "center" },
  transcript: { gap: 14 },
  turn: { gap: 2 },
});
