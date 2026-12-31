import {
  isPendingUserInputOptionSelected,
  pendingUserInputPicksFull,
} from "@t3tools/client-runtime/state/pending-user-input";
import { getQuestionAnswerHistory } from "@t3tools/client-runtime/work-log/user-input";
import type { RunId } from "@t3tools/contracts/baseSchemas";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { use, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputInstance,
  useWindowDimensions,
} from "react-native";

import { SelectableMarkdownText } from "../../../../../native/SelectableMarkdownText";
import { useSelectedThreadRequests } from "../../../../../state/use-selected-thread-requests";
import {
  useQuietThreadStructure,
  useSelectedThreadPendingRequests,
} from "../../../../../state/use-thread-detail";
import {
  matchesThreadRequestFocus,
  resolveRuntimeRequestRunId,
} from "../../../../threads/threadRequestFocus";
import { sendRequestAnswer, useRequestResponse } from "./answeredRequests";
import {
  deriveMatterQuestionProgress,
  matterOptionKeyLabel,
  questionHeading,
  shouldShowQuestionTopicPill,
} from "../../../cards/matterQuestions";
import { ChatAttachments } from "../ChatAttachments";
import { proseOpeningInset } from "../chatMarkdown";
import { ChatSwap } from "../ChatMotionHeight";
import { SHORT_PAGE } from "../crampedChat";
import { useChatThread } from "../ChatThreadContext";
import { ChatColumnContext, useChatTranscript } from "../ChatTranscriptContext";
import { errorHaptic, selectionHaptic, successHaptic } from "../../ui/haptics";
import { MSymbol } from "../../ui/MSymbol";
import { MText } from "../../ui/MText";
import {
  MatterColors,
  MatterRadius,
  MatterSpace,
  useAccessibilityTextSize,
  useMatterFillInk,
  useMatterGlyphScale,
  useMatterTint,
  useMatterTintFill,
  useMatterTintOnFill,
} from "../../ui/tokens";
import { CardHeader, CardNote, CardProblem, CardRow, CardSurface } from "./cardSurface";
import type { MatterChatCardProps } from "./index";
import { useCardAway, useOperateAccess } from "./operateAccess";
import { SettledRow } from "./SettledRow";
import { UnansweredRequest } from "./UnansweredRequest";

type QuestionItem = Extract<MatterChatCardProps["entry"]["item"], { type: "user_input_request" }>;

const SINGLE_SELECT_ADVANCE_MS = 200;
// The card usually folds about 65 ms after an answer lands, too soon to read "Sent"; it says
// Sending… until then and shows Sent only when the fold is slower than this.
const SENT_LABEL_DELAY_MS = 250;

/** An agent's questions: answerable while they wait, then one line with what was picked. */
export function QuestionCard(props: MatterChatCardProps) {
  const item = props.entry.item;
  if (item.type !== "user_input_request") return null;
  return <QuestionTurnItem item={item} />;
}

function QuestionTurnItem(props: { readonly item: QuestionItem }) {
  // The light pending list decides; only the waiting set mounts the answering hooks.
  const active = useSelectedThreadPendingRequests()?.userInputs[0];
  const pending = active?.requestId === props.item.requestId;
  return (
    <ChatSwap swapKey={pending ? "pending" : "settled"}>
      {pending ? (
        <PendingQuestions runId={props.item.runId} />
      ) : (
        <SettledQuestions item={props.item} />
      )}
    </ChatSwap>
  );
}

/** The chat's first waiting question set; the footer draws it when no turn item carries it. */
export function PendingQuestions(props: { readonly runId?: RunId | null } = {}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  // At accessibility sizes the letter sits above its answer, so long words keep the full width.
  const stacked = useAccessibilityTextSize();
  const tint = useMatterTint();
  const thread = useChatThread();
  const transcript = useChatTranscript();
  const requests = useSelectedThreadRequests();
  const access = useOperateAccess(transcript.environmentId);
  const away = useCardAway(transcript.environmentId);
  const structure = useQuietThreadStructure(
    transcript.highlightedRequest && props.runId === undefined ? thread : null,
  );
  const input = requests.activePendingUserInput;
  const requestId = input?.requestId ?? null;
  const [step, setStep] = useState({ requestId, index: 0 });
  const [failedRequestId, setFailedRequestId] = useState<string | null>(null);
  // The hook clears the drafts once an answer goes out; the card keeps showing what was picked
  // until it folds into its settled line.
  const [submitted, setSubmitted] = useState<{
    readonly requestId: string;
    readonly drafts: typeof requests.activePendingUserInputDrafts;
  } | null>(null);
  // Answered or skipped stays locked until the request leaves the pending list: the hook clears
  // the drafts on success, which would otherwise bring Submit back for a second send.
  const response = useRequestResponse(thread, requestId);
  const sent = response !== null && !response.pending;
  const [sentShownFor, setSentShownFor] = useState<string | null>(null);
  const sentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearAdvance = () => {
    if (advanceTimer.current !== null) clearTimeout(advanceTimer.current);
    advanceTimer.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pending timers must not outlive the card
  useEffect(
    () => () => {
      if (advanceTimer.current !== null) clearTimeout(advanceTimer.current);
      if (sentTimer.current !== null) clearTimeout(sentTimer.current);
    },
    [],
  );
  if (input === null || requestId === null) return null;

  const progress = deriveMatterQuestionProgress(
    input.questions,
    submitted?.requestId === requestId ? submitted.drafts : requests.activePendingUserInputDrafts,
    step.requestId === requestId ? step.index : 0,
  );
  const question = progress.activeQuestion;
  const responding = response?.pending || requests.respondingUserInputId === requestId;
  const live = input.responseCapability !== "not_resumable";
  // Message-mode answers start a new turn or steer the running one.
  const messageReply = transcript.discussionId !== null && input.responseMode === "message";
  const locked = !live || away !== null || access !== "granted" || responding || sent;
  const disabled = locked || messageReply;
  // An answer sent from this card waits out SENT_LABEL_DELAY_MS; one found already answered
  // (the row recycled, or answered by Skip) says Sent at once.
  const showSent = sent && (submitted?.requestId !== requestId || sentShownFor === requestId);
  const showSending = responding || (sent && !showSent);
  const goTo = (index: number) => {
    clearAdvance();
    selectionHaptic();
    setStep({ requestId, index });
  };
  const canContinue =
    !disabled &&
    (progress.isLastQuestion
      ? requests.activePendingUserInputAnswers !== null
      : progress.canAdvance);

  const submit = async () => {
    clearAdvance();
    if (!canContinue) return;
    if (!progress.isLastQuestion) {
      goTo(progress.questionIndex + 1);
      return;
    }
    const pending = sendRequestAnswer(thread, requestId, "answered", requests.onSubmitUserInput);
    if (!pending) return;
    setFailedRequestId(null);
    setSubmitted({ requestId, drafts: requests.activePendingUserInputDrafts });
    const result = await pending;
    if (result?._tag === "Failure") {
      errorHaptic();
      setSubmitted(null);
      setFailedRequestId(requestId);
    } else if (result) {
      successHaptic();
      sentTimer.current = setTimeout(() => setSentShownFor(requestId), SENT_LABEL_DELAY_MS);
    } else setSubmitted(null);
  };

  const picksFull = question ? pendingUserInputPicksFull(question, progress.activeDraft) : false;
  const select = (value: string) => {
    if (!question || disabled) return;
    selectionHaptic();
    requests.onSelectUserInputOption(requestId, question, value);
    if (question.multiSelect || progress.isLastQuestion) return;
    clearAdvance();
    const next = progress.questionIndex + 1;
    advanceTimer.current = setTimeout(() => {
      advanceTimer.current = null;
      setStep((current) =>
        current.requestId === requestId ? { requestId, index: next } : current,
      );
    }, SINGLE_SELECT_ADVANCE_MS);
  };

  const sentTitle = gt({ context: "an answer that reached the agent" })`Sent`;
  const sendingTitle = gt`Sending…`;
  const submitTitle = gt({
    context: "button that sends the answers to the agent's questions",
  })`Submit`;
  const continueTitle = gt({ context: "button that goes to the next question" })`Continue`;
  const topic = question && shouldShowQuestionTopicPill(question.header) ? question.header : null;

  const problem = away
    ? away.words
    : failedRequestId === requestId
      ? gt`Couldn't send your answer. Try again.`
      : null;

  const resolvedRunId = props.runId ?? resolveRuntimeRequestRunId(structure?.projection, requestId);
  const highlighted = matchesThreadRequestFocus(transcript.highlightedRequest, {
    requestId,
    runId: resolvedRunId,
  });

  return (
    <CardSurface style={highlighted ? { borderWidth: 2, borderColor: tint } : undefined}>
      {question ? <QuestionHeading text={question.question} topic={topic} /> : null}
      {problem === null ? null : <CardProblem>{problem}</CardProblem>}
      {question ? (
        <>
          {question.multiSelect ? (
            <MText variant="footnote" color="secondaryLabel">
              {gt`Select all that apply`}
            </MText>
          ) : null}
          <View style={styles.options}>
            {question.options.map((option, index) => {
              const value = option.value ?? option.label.trim();
              const selected = isPendingUserInputOptionSelected(
                question,
                progress.activeDraft,
                value,
              );
              const description =
                option.description && option.description !== option.label
                  ? option.description
                  : null;
              return (
                <CardRow
                  key={`${question.id}:${value}`}
                  accessibilityRole={question.multiSelect ? "checkbox" : "radio"}
                  accessibilityLabel={
                    description ? `${option.label}, ${description}` : option.label
                  }
                  selected={selected}
                  disabled={disabled || (picksFull && !selected)}
                  onPress={() => select(value)}
                  style={{
                    ...styles.option,
                    ...(stacked ? styles.stackedRow : null),
                    ...(selected ? { borderColor: tint } : null),
                  }}
                >
                  {stacked ? (
                    // The trailing column is gone at these sizes, so the check joins the key.
                    <View style={styles.keyLine}>
                      <OptionKey label={matterOptionKeyLabel(index)} selected={selected} />
                      {selected && question.multiSelect ? (
                        <MSymbol
                          name="checkmark"
                          size={15 * scale}
                          weight="semibold"
                          tintColor={tint}
                        />
                      ) : null}
                    </View>
                  ) : (
                    <OptionKey label={matterOptionKeyLabel(index)} selected={selected} />
                  )}
                  <View style={stacked ? styles.stackedText : styles.optionText}>
                    <MText variant="body">{option.label}</MText>
                    {description ? (
                      <MText variant="footnote" color="secondaryLabel">
                        {description}
                      </MText>
                    ) : null}
                  </View>
                  {selected && question.multiSelect && !stacked ? (
                    <MSymbol
                      name="checkmark"
                      size={15 * scale}
                      weight="semibold"
                      tintColor={tint}
                    />
                  ) : null}
                </CardRow>
              );
            })}
            {question.allowCustomAnswer !== false ? (
              <CustomAnswerRow
                key={`${requestId}:${question.id}`}
                letter={
                  question.options.length > 0 ? matterOptionKeyLabel(question.options.length) : null
                }
                value={progress.customAnswer}
                active={progress.usingCustomAnswer}
                stacked={stacked}
                disabled={disabled}
                onChange={(text) =>
                  requests.onChangeUserInputCustomAnswer(requestId, question.id, text)
                }
              />
            ) : null}
          </View>
        </>
      ) : null}
      {!live ? (
        <CardNote>
          {gt`The agent that asked has stopped. Stop or restart the chat to continue.`}
        </CardNote>
      ) : messageReply ? (
        <CardNote>{gt`Send your reply in the discussion.`}</CardNote>
      ) : access === "denied" ? (
        <CardNote>{gt`This connection can't answer questions.`}</CardNote>
      ) : access === "connecting" && away === null ? (
        <CardNote busy>{gt`Waiting for this chat's machine to connect.`}</CardNote>
      ) : null}
      {/* One row while it fits; else Continue wraps onto a line of its own above, full width. */}
      <View style={stacked ? styles.actionsStacked : styles.actions}>
        <View style={stacked ? styles.leadingStacked : styles.leading}>
          {progress.total > 1 ? (
            <View style={stacked ? null : styles.leadingEdge}>
              <QuestionStepper
                index={progress.questionIndex}
                total={progress.total}
                onPrevious={
                  progress.isFirstQuestion ? null : () => goTo(progress.questionIndex - 1)
                }
                onNext={
                  progress.isLastQuestion || !progress.canAdvance
                    ? null
                    : () => goTo(progress.questionIndex + 1)
                }
              />
            </View>
          ) : null}
          {input.dismissible ? (
            <Pressable
              accessibilityRole="button"
              accessibilityHint={gt`Tells the agent you won't answer`}
              disabled={locked}
              hitSlop={8}
              onPress={() => {
                clearAdvance();
                const pending = sendRequestAnswer(
                  thread,
                  requestId,
                  "answered",
                  requests.onDismissUserInput,
                );
                if (!pending) return;
                selectionHaptic();
                setFailedRequestId(null);
                void pending.then((result) => {
                  if (result?._tag === "Failure") {
                    errorHaptic();
                    setFailedRequestId(requestId);
                  }
                });
              }}
              style={({ pressed }) => [
                styles.skip,
                stacked ? null : styles.skipBeside,
                { opacity: locked ? 0.45 : pressed ? 0.6 : 1 },
              ]}
            >
              <MText variant="body" style={{ color: tint }}>
                {gt({ context: "button that dismisses the agent's questions" })`Skip`}
              </MText>
            </Pressable>
          ) : null}
        </View>
        <View style={stacked ? null : styles.send}>
          <SubmitButton
            title={
              showSent
                ? sentTitle
                : showSending
                  ? sendingTitle
                  : progress.isLastQuestion
                    ? submitTitle
                    : continueTitle
            }
            titles={
              progress.total > 1
                ? [continueTitle, submitTitle, sentTitle]
                : [submitTitle, sentTitle]
            }
            sentTitle={sentTitle}
            loading={showSending}
            sent={showSent}
            disabled={!canContinue}
            onPress={() => void submit()}
          />
        </View>
      </View>
    </CardSurface>
  );
}

/** What the agent asks is the card's heading, under the short label it gave the question. */
export function QuestionHeading(props: { readonly text: string; readonly topic: string | null }) {
  const { markdownStyle, links } = useChatTranscript();
  const { heading, detail } = questionHeading(props.text);
  const { fontSize } = markdownStyle;
  return (
    <View style={styles.heading}>
      {props.topic === null ? null : <CardHeader symbol="questionmark" topic={props.topic} />}
      <View style={{ marginTop: proseOpeningInset(heading, markdownStyle) }}>
        <SelectableMarkdownText
          markdown={heading}
          textStyle={{
            ...markdownStyle,
            headingFontSizes: Array.from({ length: 6 }, () => fontSize),
          }}
          {...links}
        />
      </View>
      {detail === null ? null : (
        <SelectableMarkdownText markdown={detail} textStyle={markdownStyle} {...links} />
      )}
    </View>
  );
}

/** "‹ 2/3 ›": two 44pt chevrons around the count. */
export function QuestionStepper(props: {
  readonly index: number;
  readonly total: number;
  readonly onPrevious: (() => void) | null;
  readonly onNext: (() => void) | null;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const tint = useMatterTint();
  const chevron = (
    name: "chevron.left" | "chevron.right",
    onPress: (() => void) | null,
    label: string,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: onPress === null }}
      disabled={onPress === null}
      hitSlop={{ left: 4, right: 4 }}
      onPress={onPress ?? undefined}
      style={({ pressed }) => [
        styles.chevron,
        { opacity: onPress === null ? 0.3 : pressed ? 0.5 : 1 },
      ]}
    >
      <MSymbol name={name} size={15 * Math.min(scale, 1.5)} weight="semibold" tintColor={tint} />
    </Pressable>
  );
  return (
    <View style={styles.stepper}>
      {chevron("chevron.left", props.onPrevious, gt`Previous question`)}
      <MText
        variant="footnote"
        color="secondaryLabel"
        tabular
        accessibilityLabel={gt`Question ${{ index: props.index + 1 }} of ${{ total: props.total }}`}
      >
        {props.index + 1}/{props.total}
      </MText>
      {chevron("chevron.right", props.onNext, gt`Next question`)}
    </View>
  );
}

export function OptionKey(props: {
  readonly label: string;
  readonly selected: boolean;
  /** Hidden from VoiceOver where the row isn't one element, so the letter isn't read alone. */
  readonly hidden?: boolean;
}) {
  const scale = Math.min(useMatterGlyphScale(), 1.6);
  const fill = useMatterTintFill();
  const ink = useMatterFillInk();
  const size = 26 * scale;
  return (
    <View
      accessibilityElementsHidden={props.hidden}
      importantForAccessibility={props.hidden ? "no-hide-descendants" : undefined}
      style={[
        styles.key,
        {
          width: size,
          height: size,
          borderRadius: size * 0.3,
          backgroundColor: props.selected ? fill : MatterColors.fill,
        },
      ]}
    >
      <MText
        variant="footnote"
        weight="600"
        tabular
        maxFontSizeMultiplier={1.6}
        style={{ color: props.selected ? ink : MatterColors.secondaryLabel }}
      >
        {props.label}
      </MText>
    </View>
  );
}

/**
 * "Something else": the user's own answer, typed in the row after the options. Uncontrolled, so
 * iOS keeps its autocorrection; it clears itself when an option replaces the answer.
 */
function CustomAnswerRow(props: {
  /** Null when the question has no options, so nothing is lettered. */
  readonly letter: string | null;
  readonly value: string;
  readonly active: boolean;
  readonly stacked: boolean;
  readonly disabled: boolean;
  readonly onChange: (text: string) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const ref = useRef<TextInputInstance>(null);
  const { fontScale, height } = useWindowDimensions();
  const line = 22 * fontScale;
  // Whole lines, then it scrolls: the field and Submit fit over the keyboard on the closed Duo.
  const lines = Math.max(2, Math.min(height < SHORT_PAGE ? 2 : 4, Math.floor(136 / line)));
  const [initial] = useState(props.value);
  const native = useRef(props.value);
  const [focused, setFocused] = useState(false);
  // The field locks only once it has let the keyboard go: locked while focused, UIKit closes the
  // keyboard inside the commit's own mount, and the page can't ride down with it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hides the keyboard once the sent answer's commit has mounted
  useEffect(() => {
    if (props.disabled) ref.current?.blur();
  }, [props.disabled]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the uncontrolled native input when picking an option clears the custom answer
  useEffect(() => {
    if (props.value !== "" || native.current === "") return;
    native.current = "";
    ref.current?.clear();
  }, [props.value]);
  return (
    <CardRow
      accessible={false}
      selected={props.active}
      disabled={props.disabled}
      onPress={() => ref.current?.focus()}
      style={{
        ...styles.option,
        ...(props.stacked ? styles.stackedRow : null),
        ...(props.active ? { borderColor: tint } : null),
      }}
    >
      {props.letter === null ? null : (
        <OptionKey label={props.letter} selected={props.active} hidden />
      )}
      <TextInput
        ref={ref}
        defaultValue={initial}
        editable={!props.disabled || focused}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        multiline
        submitBehavior="newline"
        placeholder={props.letter === null ? gt`Type your answer…` : gt`Something else…`}
        placeholderTextColor={MatterColors.placeholder}
        accessibilityLabel={gt`Your own answer`}
        onChangeText={(text) => {
          native.current = text;
          props.onChange(text);
        }}
        style={[
          styles.input,
          props.stacked && styles.stackedText,
          { color: MatterColors.label, maxHeight: line * lines },
        ]}
      />
    </CardRow>
  );
}

/**
 * Submit, then a spinner and Sent in the same place: the button keeps the width of its widest
 * title (with that title's glyph), so it never jumps as the answer goes out.
 */
export function SubmitButton(props: {
  readonly title: string;
  /** Every title the button can show, each with the glyph it shows beside it. */
  readonly titles: ReadonlyArray<string>;
  readonly sentTitle: string;
  readonly loading: boolean;
  readonly sent: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const scale = useMatterGlyphScale();
  const fill = useMatterTintFill();
  const ink = useMatterFillInk();
  const check = 15 * Math.min(scale, 1.6);
  const content = (title: string, sent: boolean) => (
    <>
      {sent ? <MSymbol name="checkmark" size={check} weight="semibold" tintColor={ink} /> : null}
      <MText variant="body" weight="600" style={{ color: ink }}>
        {title}
      </MText>
    </>
  );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.title}
      accessibilityState={{ disabled: props.disabled, busy: props.loading }}
      disabled={props.disabled || props.loading}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.submit,
        {
          backgroundColor: fill,
          opacity: props.disabled && !props.loading && !props.sent ? 0.4 : pressed ? 0.75 : 1,
        },
      ]}
    >
      {/* Every title lays out at no height, so the column takes the widest one's width. */}
      <View style={styles.submitColumn}>
        {props.titles.map((title) => (
          <View
            key={title}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={styles.submitSizer}
          >
            {content(title, title === props.sentTitle)}
          </View>
        ))}
        <View style={[styles.submitRow, props.loading && styles.hidden]}>
          {content(props.loading ? props.titles[0]! : props.title, props.sent)}
        </View>
        {props.loading ? <ActivityIndicator color={ink} style={StyleSheet.absoluteFill} /> : null}
      </View>
    </Pressable>
  );
}

function SettledQuestions(props: { readonly item: QuestionItem }) {
  const gt = useGT();
  const m = useMessages();
  const column = use(ChatColumnContext);
  const { environmentId, onPreview } = useChatTranscript();
  const tintOnFill = useMatterTintOnFill();
  const answer = props.item.questionAnswer;
  const questions = props.item.questions;
  const thread = useChatThread();
  const status = useQuietThreadStructure(thread)?.projection.runtimeRequests.find(
    (request) => request.id === props.item.requestId,
  )?.status;
  if (!answer) {
    const what = questions.map((question) => question.question).join(" · ");
    if (status === "expired" || status === "cancelled") {
      return <UnansweredRequest item={props.item} status={status} what={what} />;
    }
    const ended = !["idle", "pending", "running", "waiting"].includes(props.item.status);
    return (
      <SettledRow
        symbol="questionmark.bubble"
        tone="secondary"
        label={ended ? gt`Question skipped` : gt`Question waiting`}
        detail={what}
      />
    );
  }
  const { entries, preview } = getQuestionAnswerHistory(answer, questions, m);
  return (
    <SettledRow
      symbol="checkmark.bubble"
      tone="secondary"
      label={gt`${plural(
        { count: entries.length },
        { one: part`Answered`, other: part`Answered ${{ count: entries.length }} questions` },
      )}`}
      detail={preview}
    >
      {entries.map((entry) => (
        <View key={entry.id} style={styles.answerPair}>
          {entry.question ? (
            <MText variant="footnote" color="secondaryLabel">
              {entry.question}
            </MText>
          ) : null}
          {entry.text || entry.attachments.length === 0 ? (
            <MText variant="subheadline" selectable style={{ color: tintOnFill }}>
              {entry.text || gt`No answer`}
            </MText>
          ) : null}
          <ChatAttachments
            environmentId={environmentId}
            attachments={entry.attachments}
            width={Math.min(column.width / 2, 240)}
            align="leading"
            onPreview={onPreview}
            messageActions={[]}
          />
        </View>
      ))}
    </SettledRow>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  heading: { gap: 8 },
  options: { gap: 6 },
  option: {
    marginHorizontal: 0,
    borderWidth: 1,
    borderColor: MatterColors.separator,
    borderRadius: MatterRadius.control,
  },
  optionText: { flex: 1, minWidth: 0, gap: 2 },
  keyLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  stackedRow: { flexDirection: "column", alignItems: "flex-start", gap: 6, paddingVertical: 8 },
  stackedText: { alignSelf: "stretch", flexGrow: 0, flexBasis: "auto", gap: 2 },
  key: { alignItems: "center", justifyContent: "center", borderCurve: "continuous" },
  input: { flex: 1, fontSize: 17, lineHeight: 22, paddingTop: 0, paddingBottom: 0, minHeight: 24 },
  actions: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 14,
    rowGap: 4,
    flexWrap: "wrap-reverse",
  },
  actionsStacked: { flexDirection: "column-reverse", gap: 4 },
  leadingStacked: { alignItems: "center", gap: 4 },
  // Takes the row's spare width, so Continue only grows on a line of its own.
  leading: { flexDirection: "row", alignItems: "center", flexGrow: 9999, gap: 8 },
  send: { flexGrow: 1 },
  skip: { minHeight: MatterSpace.hit, justifyContent: "center" },
  skipBeside: { marginLeft: "auto" },
  submit: {
    minHeight: MatterSpace.hit,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  submitColumn: { alignItems: "center" },
  submitSizer: { flexDirection: "row", gap: 8, height: 0, opacity: 0, overflow: "hidden" },
  hidden: { opacity: 0 },
  submitRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  // The first chevron's glyph stands on the card's text edge.
  leadingEdge: { marginLeft: -13 },
  stepper: { flexDirection: "row", alignItems: "center" },
  chevron: {
    width: 36,
    height: MatterSpace.hit,
    alignItems: "center",
    justifyContent: "center",
  },
  answerPair: { gap: 2 },
});
