import { HeaderHeightContext } from "@react-navigation/elements";
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from "@react-navigation/native-stack";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import {
  use,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  AccessibilityInfo,
  findNodeHandle,
  Keyboard,
  Pressable,
  type ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import * as Dialog from "../../../../components/ui/Dialog";
import { NativeScrollView } from "../../../../native/NativeScrollViewMarker";
import { useEnvironmentScope } from "../../../../state/session";
import { useComposerQuietInk } from "../composer/ComposerRow";
import { useVisibleSecondClock } from "../../../threads/use-visible-second-clock";
import { matterPhoneActions, useMachineCall, useMatterPhone } from "../api/matterPhone";
import {
  useMatterNavigation,
  useMatterRoute,
  type MatterRootParamList,
} from "../navigation/matterRoutes";
import { errorHaptic, successHaptic, tapHaptic } from "../ui/haptics";
import { MButton } from "../ui/MButton";
import { MEmptyState } from "../ui/MEmptyState";
import { MSection } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  useMatterFillInk,
  useMatterTint,
  useMatterTintFill,
  useUnderBarReach,
} from "../ui/tokens";
import {
  CallClock,
  CallDisc,
  CallQuietText,
  CallTranscript,
  describeCallError,
  useOutcomeWords,
  useStandingWords,
} from "./CallParts";
import { CallRecording } from "./CallRecording";
import {
  callElapsedMs,
  callLengthMs,
  callStanding,
  formatCallClock,
  formatPhoneNumber,
  isCallOnLine,
  type MachineCall,
} from "./phoneCalls";
import { useDraftHoldsLinks } from "../../../../native/presentedRoutes";

const SHEET_BAR_HEIGHT = 56;
const FIELD_RADIUS = 22;
const SEND = 32;
const LINE = 32;
const MAX_INPUT = 110;

/**
 * One call. On the line: where it stands, what it is for and the transcript as it is spoken, over
 * the controls (a line to the assistant, Take Over, Hang Up). Once it ends, the same sheet is its
 * record: how it went, the summary, the recording and the transcript.
 */
export function PhoneCallSheet() {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const tintFill = useMatterTintFill();
  const { params } = useMatterRoute<MatterRootParamList, "PhoneCall">();
  const entry = useMachineCall(params.environmentId, params.callId);
  const loaded = useMatterPhone().loaded.has(params.environmentId);
  const name = entry?.call.recipientName;
  // Opened on the line: when it ends, VoiceOver moves to the record's header, not the bar.
  const [openedLive] = useState(() => entry !== null && isCallOnLine(entry.call));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar's title and Done are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      title: name ?? gt({ context: "title of a phone call's page" })`Call`,
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => navigation.goBack(),
        },
      ],
    });
  }, [navigation, gt, tintFill, name]);
  if (entry === null) {
    return (
      <MGroupedScreen>
        {loaded ? (
          <MEmptyState
            symbol="phone.down"
            title={gt`Call Not Found`}
            description={gt`The machine that placed it no longer lists this call.`}
          />
        ) : null}
      </MGroupedScreen>
    );
  }
  return (
    <>
      <LiveBarSubtitle call={entry.call} />
      {/* A call that ends becomes its record, from the top: how it went, then the rest. */}
      <CallPage
        key={`${entry.call.id}:${isCallOnLine(entry.call)}`}
        entry={entry}
        reply={params.reply === true}
        becameRecord={openedLive && !isCallOnLine(entry.call)}
      />
    </>
  );
}

/**
 * Under the name in the bar while the call is on the line: where it stands and its timer, as the
 * Phone app heads a call. The transcript follows its end, so the page's own header scrolls away.
 */
function LiveBarSubtitle(props: { readonly call: MachineCall["call"] }) {
  const navigation = useMatterNavigation();
  const standing = useStandingWords();
  // Label ink, not the quiet grey: the transcript scrolls under the bar's material, which lightens
  // or darkens behind the subtitle, and grey drops under 4.5:1 there. Size keeps it under the title.
  const ink = MatterColors.label;
  // The bar's title stays 17pt at every text size; its subtitle grows a little with the text and
  // stays under it, so where the call stands and its timer still fit beside Done.
  const size = Math.round(12 * Math.min(useWindowDimensions().fontScale, 1.2));
  const { call } = props;
  const onLine = isCallOnLine(call);
  const nowMs = useVisibleSecondClock(onLine && call.answeredAt !== null);
  const elapsed = callElapsedMs(call, nowMs);
  const words = standing(callStanding(call));
  const subtitle = !onLine
    ? undefined
    : elapsed === null
      ? words
      : `${words} · ${formatCallClock(elapsed)}`;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bar's subtitle is a native bar item
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerSubtitle: subtitle,
      headerSubtitleStyle: { fontSize: size, color: ink },
    } as NativeStackNavigationOptions);
  }, [navigation, subtitle, size, ink]);
  return null;
}

function CallPage(props: {
  readonly entry: MachineCall;
  readonly reply: boolean;
  /** The live sheet just turned into the call's record. */
  readonly becameRecord: boolean;
}) {
  const gt = useGT();
  // The section labels and the called number are small text on the page's grey: the quiet ink
  // holds 4.5:1 there, where `secondaryLabel` is 3.3:1 in light.
  const captionInk = useComposerQuietInk();
  const insets = useSafeAreaInsets();
  // A sheet's bar gives no height to read; its inline bar is the system's 56pt.
  const barHeight = use(HeaderHeightContext) ?? insets.top + SHEET_BAR_HEIGHT;
  const reach = useUnderBarReach();
  const { call } = props.entry;
  const environmentId = props.entry.environmentId as EnvironmentId;
  const onLine = isCallOnLine(call);
  const list = useRef<ComponentRef<typeof ScrollView>>(null);
  // A live transcript opens at its end and follows it until the reader scrolls away.
  const pinned = useRef(onLine);
  // Only a scroll by hand unpins: following the transcript scrolls too, and starts far from the end.
  const byHand = useRef(false);
  const viewport = useRef(Number.POSITIVE_INFINITY);
  const [controlsHeight, setControlsHeight] = useState(0);
  const { summary } = call;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the keyboard is outside React: a reader following the transcript keeps its last turn in view when the keyboard takes the room
  useEffect(() => {
    let following = false;
    const rising = Keyboard.addListener("keyboardWillShow", () => {
      following = pinned.current;
    });
    const risen = Keyboard.addListener("keyboardDidShow", () => {
      if (following) list.current?.scrollToEnd({ animated: true });
    });
    return () => {
      rising.remove();
      risen.remove();
    };
  }, []);
  return (
    <View style={styles.page}>
      <NativeScrollView
        ref={list}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        style={[styles.page, reach.frame]}
        contentContainerStyle={[
          { paddingTop: 8, paddingBottom: onLine ? controlsHeight + 16 : 24 },
          reach.content,
        ]}
        onLayout={(event) => {
          viewport.current = event.nativeEvent.layout.height;
        }}
        onContentSizeChange={(_, height) => {
          // Only once it overflows what the bar leaves: scrolling a page that fits to its end
          // pulls it under the bar.
          if (onLine && pinned.current && height > viewport.current - barHeight) {
            list.current?.scrollToEnd({ animated: true });
          }
        }}
        onScrollBeginDrag={() => {
          byHand.current = true;
        }}
        onScrollEndDrag={(event) => {
          if ((event.nativeEvent.velocity?.y ?? 0) === 0) byHand.current = false;
        }}
        onMomentumScrollEnd={() => {
          byHand.current = false;
        }}
        onScroll={(event) => {
          if (!byHand.current) return;
          const { contentOffset, contentSize, layoutMeasurement, contentInset } = event.nativeEvent;
          const fromEnd =
            contentSize.height +
            (contentInset?.bottom ?? 0) -
            contentOffset.y -
            layoutMeasurement.height;
          pinned.current = fromEnd < 64;
        }}
        scrollEventThrottle={8}
      >
        {/* On the line the bar carries where the call stands and its timer. */}
        {/* A finished call leads with how it went and what it reached; what it was for follows. */}
        {onLine ? null : (
          <MSection>
            <CallHeader call={call} focus={props.becameRecord} />
            {summary || call.error ? (
              <View style={styles.block}>
                {summary ? <MText selectable>{summary}</MText> : null}
                {call.error ? (
                  <MText variant="footnote" color="errorInk">
                    {call.error}
                  </MText>
                ) : null}
              </View>
            ) : null}
          </MSection>
        )}
        <MSection
          captionInk={captionInk}
          header={gt({ context: "what a phone call is for" })`Purpose`}
          footer={onLine ? formatPhoneNumber(call.to) : undefined}
        >
          <View style={styles.block}>
            <MText>{call.objective}</MText>
          </View>
        </MSection>
        {!onLine && call.hasRecording ? (
          <MSection
            captionInk={captionInk}
            header={gt({ context: "a phone call's audio recording" })`Recording`}
          >
            <CallRecording
              environmentId={environmentId}
              callId={call.id}
              lengthMs={callLengthMs(call)}
            />
          </MSection>
        ) : null}
        <MSection
          captionInk={captionInk}
          header={
            onLine && call.status !== "taken-over"
              ? gt({ context: "a phone call's transcript, as it is spoken" })`Live Transcript`
              : gt({ context: "a phone call's transcript" })`Transcript`
          }
        >
          <View style={styles.block}>
            <CallTranscript call={call} />
          </View>
        </MSection>
      </NativeScrollView>
      {onLine ? (
        <KeyboardStickyView
          pointerEvents="box-none"
          style={styles.dock}
          offset={{ closed: 0, opened: Math.max(insets.bottom, 12) - 8 }}
        >
          <View
            onLayout={(event) => setControlsHeight(Math.round(event.nativeEvent.layout.height))}
            style={[styles.controls, { paddingBottom: Math.max(insets.bottom, 12) }]}
          >
            <CallControls entry={props.entry} reply={props.reply} />
          </View>
        </KeyboardStickyView>
      ) : null}
    </View>
  );
}

/** A finished call's mark, how it went, how long it ran, the number and when. */
function CallHeader(props: { readonly call: MachineCall["call"]; readonly focus: boolean }) {
  const outcome = useOutcomeWords();
  const quietInk = useComposerQuietInk();
  const { call } = props;
  const header = useRef<ComponentRef<typeof View>>(null);
  const { focus } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves VoiceOver focus, a native system, to how the call went
  useEffect(() => {
    if (!focus) return;
    // After the page has mounted, or the move lands on a view still joining the window.
    const timer = setTimeout(() => {
      const node = findNodeHandle(header.current);
      if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
    }, 250);
    return () => clearTimeout(timer);
  }, [focus]);
  const when = new Date(call.createdAt).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return (
    <View ref={header} accessible style={styles.header}>
      <CallDisc call={call} size={40} />
      <View style={styles.headerText}>
        <View style={styles.headerLine}>
          <MText variant="headline" style={styles.shrink}>
            {outcome(call)}
          </MText>
          <CallClock call={call} variant="subheadline" style={{ color: quietInk }} />
        </View>
        <CallQuietText variant="footnote">{`${formatPhoneNumber(call.to)} · ${when}`}</CallQuietText>
      </View>
    </View>
  );
}

type Busy = "hangup" | "takeover" | "instruct" | null;

function CallControls(props: { readonly entry: MachineCall; readonly reply: boolean }) {
  const gt = useGT();
  const navigation = useMatterNavigation();
  const tint = useMatterTint();
  const tintFill = useMatterTintFill();
  const fillInk = useMatterFillInk();
  const quietInk = useComposerQuietInk();
  const { call } = props.entry;
  const environmentId = props.entry.environmentId as EnvironmentId;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const [busy, setBusy] = useState<Busy>(null);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  useDraftHoldsLinks(text.trim() !== "");
  const asking = call.pendingQuestion !== null;
  const withUser = call.status === "taken-over";
  // Until someone answers there is no assistant to tell and nothing to hand over.
  const answered = call.answeredAt !== null;
  const ready = busy === null && text.trim().length > 0;

  const run = (kind: Exclude<Busy, null>, action: () => Promise<void>, failure: string) => {
    if (busy !== null) return Promise.resolve(false);
    setBusy(kind);
    return action().then(
      () => {
        setBusy(null);
        return true;
      },
      (error: unknown) => {
        setBusy(null);
        errorHaptic();
        Dialog.alert(failure, describeCallError(error, gt));
        return false;
      },
    );
  };
  const send = () => {
    if (!ready) return;
    tapHaptic();
    // Cleared at once; a line that didn't reach the assistant comes back.
    const message = text.trim();
    setText("");
    void run(
      "instruct",
      () => matterPhoneActions.instruct(environmentId, call.id, message),
      gt`Couldn’t Reach the Assistant`,
    ).then((sent) => {
      if (!sent) setText((current) => (current.length === 0 ? message : current));
    });
  };

  const hangUp = useEffectEvent(() => {
    tapHaptic();
    void run(
      "hangup",
      () => matterPhoneActions.hangUp(environmentId, call.id),
      gt`Couldn’t Hang Up`,
    );
  });
  // Asks which phone will ring first: the assistant leaves the moment the transfer starts,
  // whether or not that phone is answered.
  const takeOver = () => {
    if (busy !== null) return;
    tapHaptic();
    setBusy("takeover");
    matterPhoneActions.takeOverNumber(environmentId, call.id).then(
      (number) => {
        setBusy(null);
        if (number === null) {
          Dialog.alert(
            gt`Verify Your Number First`,
            gt`To take over calls, verify your own number in Settings → Bots and add-ons → Phone Calls on that machine.`,
          );
          return;
        }
        Dialog.confirm({
          title: gt`Take Over This Call?`,
          message: gt`Your phone at ${{ number: formatPhoneNumber(number) }} will ring. Answer it to join the call. The assistant leaves as soon as the transfer starts.`,
          confirmText: gt({
            context: "button: transfer a phone call to the user's phone",
          })`Ring My Phone`,
          onConfirm: () =>
            void run(
              "takeover",
              () => matterPhoneActions.takeOver(environmentId, call.id),
              gt`Couldn’t Take Over the Call`,
            ).then((done) => done && successHaptic()),
        });
      },
      (error: unknown) => {
        setBusy(null);
        errorHaptic();
        Dialog.alert(gt`Couldn’t Take Over the Call`, describeCallError(error, gt));
      },
    );
  };
  // While the keyboard is up the reply has the room over it; Hang Up moves to the bar, away from Send.
  const typingHangUp = canOperate && typing && !withUser && answered;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Hang Up is a native bar item while typing
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: typingHangUp
        ? (): NativeStackHeaderItem[] => [
            {
              type: "button",
              label: gt({ context: "end a phone call" })`Hang Up`,
              tintColor: MatterColors.red,
              onPress: () => hangUp(),
            },
          ]
        : undefined,
    });
    return () => navigation.setOptions({ unstable_headerLeftItems: undefined });
  }, [navigation, gt, typingHangUp]);

  if (!canOperate) {
    return (
      <CallQuietText variant="footnote" align="center">
        {gt`This device can follow this machine’s calls but not control them.`}
      </CallQuietText>
    );
  }
  return (
    <>
      {asking ? (
        <View accessible accessibilityRole="alert" style={styles.question}>
          <MSymbol name="questionmark.bubble.fill" size={20} tintColor={MatterColors.orange} />
          <View style={styles.questionText}>
            <MText variant="footnote" weight="600">
              {gt`The assistant asks`}
            </MText>
            <MText>{call.pendingQuestion}</MText>
          </View>
        </View>
      ) : null}
      {withUser ? (
        <TransferNote call={call} />
      ) : !answered ? null : (
        <View style={styles.field}>
          <TextInput
            value={text}
            multiline
            placeholder={asking ? gt`Answer the assistant` : gt`Tell the assistant something`}
            placeholderTextColor={quietInk}
            autoFocus={props.reply}
            onFocus={() => setTyping(true)}
            onBlur={() => setTyping(false)}
            accessibilityLabel={
              asking ? gt`Answer the assistant` : gt`Instruction for the assistant`
            }
            cursorColor={tint}
            selectionColor={tint}
            maxLength={2000}
            onChangeText={setText}
            allowFontScaling
            style={[styles.input, { color: MatterColors.label }]}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Send`}
            accessibilityState={{ disabled: !ready, busy: busy === "instruct" }}
            disabled={!ready}
            hitSlop={6}
            onPress={send}
            style={[styles.send, { backgroundColor: ready ? tintFill : MatterColors.fill }]}
          >
            <MSymbol
              name="arrow.up"
              size={15}
              weight="bold"
              tintColor={ready ? fillInk : MatterColors.tertiaryLabel}
            />
          </Pressable>
        </View>
      )}
      {typingHangUp ? null : (
        <View style={styles.buttons}>
          {withUser || !answered ? null : (
            <View style={styles.button}>
              <MButton
                title={gt({ context: "take over a phone call from the assistant" })`Take Over`}
                icon="phone.arrow.right.fill"
                variant="tinted"
                loading={busy === "takeover"}
                disabled={busy !== null}
                accessibilityHint={gt`Rings your phone and hands you the call. The assistant leaves.`}
                onPress={takeOver}
              />
            </View>
          )}
          <View style={styles.button}>
            <MButton
              title={gt({ context: "end a phone call" })`Hang Up`}
              icon="phone.down.fill"
              destructive
              loading={busy === "hangup"}
              disabled={busy !== null}
              onPress={() => hangUp()}
            />
          </View>
        </View>
      )}
    </>
  );
}

/**
 * After Take Over, by what the machine heard of the user's phone: it rings (where to answer), it
 * picked up (which a voicemail does too, so this never says the user is on the call), or it
 * didn't and the call is ending. A machine that doesn't report the transfer only says where to
 * answer.
 */
function TransferNote(props: { readonly call: MachineCall["call"] }) {
  const gt = useGT();
  const standing = callStanding(props.call);
  const to = props.call.transfer?.to;
  const number = to === undefined ? null : formatPhoneNumber(to);
  const answer = number === null ? gt`Answer your phone to join` : gt`Answer ${{ number }} to join`;
  const note =
    standing === "with-you"
      ? {
          symbol: "phone.fill" as const,
          tint: MatterColors.green,
          title: gt`Connected to your phone`,
          detail:
            number === null
              ? gt`Your phone picked up and the assistant has left. If it went to voicemail, hang up here.`
              : gt`${{ number }} picked up and the assistant has left. If it went to voicemail, hang up here.`,
        }
      : standing === "not-answered" || standing === "transfer-failed"
        ? {
            symbol:
              standing === "transfer-failed"
                ? ("xmark" as const)
                : ("phone.arrow.down.left.fill" as const),
            tint: standing === "transfer-failed" ? MatterColors.red : MatterColors.orange,
            title:
              standing === "transfer-failed"
                ? gt`Couldn’t reach your phone`
                : gt`Your phone wasn’t answered`,
            detail: gt`The assistant had already left, so the call is ending.`,
          }
        : standing === "ringing-you"
          ? {
              symbol: "phone.arrow.right.fill" as const,
              tint: MatterColors.green,
              title: answer,
              detail: gt`Your phone is ringing and the assistant has left. If you don’t answer, the call ends.`,
            }
          : {
              symbol: "phone.arrow.right.fill" as const,
              tint: MatterColors.green,
              title: answer,
              detail: gt`The call was transferred to your phone and the assistant has left. If you don’t answer, the call ends.`,
            };
  return (
    <View accessible accessibilityRole="alert" style={styles.question}>
      <MSymbol name={note.symbol} size={20} tintColor={note.tint} />
      <View style={styles.questionText}>
        <MText variant="footnote" weight="600">
          {note.title}
        </MText>
        <CallQuietText variant="footnote">{note.detail}</CallQuietText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: MatterColors.groupedBackground },
  block: { paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  headerText: { flex: 1, minWidth: 0, gap: 1 },
  headerLine: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  shrink: { flexShrink: 1 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
  // A toolbar's ground over the transcript scrolling under it.
  controls: {
    gap: 12,
    paddingTop: 12,
    paddingHorizontal: 16,
    backgroundColor: MatterColors.groupedBackground,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: MatterColors.separator,
  },
  question: {
    flexDirection: "row",
    gap: 10,
    padding: 12,
    borderRadius: 16,
    borderCurve: "continuous",
    backgroundColor: MatterColors.groupedCell,
  },
  questionText: { flex: 1, minWidth: 0, gap: 2 },
  field: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    minHeight: FIELD_RADIUS * 2,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 6,
    borderRadius: FIELD_RADIUS,
    borderCurve: "continuous",
    backgroundColor: MatterColors.groupedCell,
  },
  input: {
    flex: 1,
    fontSize: 17,
    letterSpacing: -0.43,
    lineHeight: 22,
    paddingTop: 5,
    paddingBottom: 5,
    paddingHorizontal: 0,
    minHeight: LINE,
    maxHeight: MAX_INPUT,
  },
  send: {
    width: SEND,
    height: SEND,
    borderRadius: SEND / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  buttons: { flexDirection: "row", gap: 12 },
  button: { flex: 1, minWidth: 0 },
});
