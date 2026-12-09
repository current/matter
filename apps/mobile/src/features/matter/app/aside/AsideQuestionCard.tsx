import { asideAnswerPrompt, asideQuestionId } from "@t3tools/client-runtime/matter/aside";
import {
  isPendingUserInputOptionSelected,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { AsidePendingQuestion, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, TextInput, View } from "react-native";

import { SelectableMarkdownText } from "../../../../native/SelectableMarkdownText";
import {
  deriveMatterQuestionProgress,
  matterOptionKeyLabel,
  shouldShowQuestionTopicPill,
} from "../../cards/matterQuestions";
import {
  CardHeader,
  CardNote,
  CardRow,
  CardSeparator,
  CardSurface,
} from "../chat/cards/cardSurface";
import { OptionKey, QuestionStepper, SubmitButton } from "../chat/cards/QuestionCard";
import { useChatTranscript } from "../chat/ChatTranscriptContext";
import { errorHaptic, selectionHaptic, successHaptic } from "../ui/haptics";
import { MSymbol } from "../ui/MSymbol";
import { MText } from "../ui/MText";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
} from "../ui/tokens";
import { asideErrorMessage } from "./asideCopy";
import { answerAsideQuestion } from "./asideStore";

type Drafts = Record<string, PendingUserInputDraftAnswer>;

/**
 * The question an Aside chat waits on, in the Questions card's look: lettered options, a typed
 * answer, and one button that sends the answers to Aside as the chat's next message.
 */
export function AsideQuestionCard(props: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  readonly pending: AsidePendingQuestion;
}) {
  const { pending } = props;
  // A new question starts from blank answers.
  return <AsideQuestion key={pending.toolCallId} {...props} />;
}

function AsideQuestion(props: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  readonly pending: AsidePendingQuestion;
}) {
  const gt = useGT();
  const scale = useMatterGlyphScale();
  const stacked = useAccessibilityTextSize();
  const tint = useMatterTint();
  const transcript = useChatTranscript();
  const { pending } = props;
  const questions = pending.questions.map((question, index) => ({
    ...question,
    id: asideQuestionId(pending.toolCallId, index),
    multiSelect: false,
    allowCustomAnswer: true,
  }));
  const [drafts, setDrafts] = useState<Drafts>({});
  const [index, setIndex] = useState(0);
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<unknown>(null);
  const progress = deriveMatterQuestionProgress(questions, drafts, index);
  const question = progress.activeQuestion;
  const locked = state !== "idle";
  const answer = asideAnswerPrompt(pending, drafts);
  const canContinue = !locked && (progress.isLastQuestion ? answer !== null : progress.canAdvance);

  const setDraft = (id: string, draft: PendingUserInputDraftAnswer) =>
    setDrafts((current) => ({ ...current, [id]: draft }));

  const submit = async () => {
    if (!canContinue) return;
    if (!progress.isLastQuestion) {
      selectionHaptic();
      setIndex(progress.questionIndex + 1);
      return;
    }
    if (answer === null) return;
    setState("sending");
    setError(null);
    try {
      await answerAsideQuestion(props.environmentId, props.sessionId, answer);
      successHaptic();
      // Sent stays until the chat's next read takes the question away.
      setState("sent");
    } catch (cause) {
      errorHaptic();
      setError(cause);
      setState("idle");
    }
  };

  const title =
    progress.total > 1
      ? gt`${{ count: progress.total }} Questions`
      : gt({ context: "card title, the agent asks the user" })`Question`;
  const answerTitle = gt({ context: "button that sends the answers to Aside" })`Answer in Aside`;
  const continueTitle = gt({ context: "button that goes to the next question" })`Continue`;
  const sendingTitle = gt`Sending…`;
  const sentTitle = gt({ context: "an answer that reached the agent" })`Sent`;
  const topic =
    question?.header && shouldShowQuestionTopicPill(question.header) ? question.header : null;
  const letterInset = stacked ? 0 : 26 * Math.min(scale, 1.6) + 12;

  return (
    <CardSurface>
      <CardHeader
        symbol="questionmark"
        tint={tint}
        title={title}
        caption={topic}
        trailing={
          progress.total > 1 ? (
            <QuestionStepper
              index={progress.questionIndex}
              total={progress.total}
              onPrevious={
                progress.isFirstQuestion ? null : () => setIndex(progress.questionIndex - 1)
              }
              onNext={
                progress.isLastQuestion || !progress.canAdvance
                  ? null
                  : () => setIndex(progress.questionIndex + 1)
              }
            />
          ) : null
        }
      />
      {question ? (
        <>
          <SelectableMarkdownText
            markdown={question.question}
            textStyle={transcript.markdownStyle}
            {...transcript.links}
          />
          <View>
            {question.options.map((option, optionIndex) => {
              const selected = isPendingUserInputOptionSelected(
                question,
                progress.activeDraft,
                option.label,
              );
              const description =
                option.description && option.description !== option.label
                  ? option.description
                  : null;
              const key = (
                <OptionKey label={matterOptionKeyLabel(optionIndex)} selected={selected} />
              );
              const check = selected ? (
                <MSymbol name="checkmark" size={15 * scale} weight="semibold" tintColor={tint} />
              ) : null;
              return (
                <View key={`${question.id}:${option.label}`}>
                  {optionIndex > 0 ? <CardSeparator inset={letterInset} /> : null}
                  <CardRow
                    accessibilityRole="radio"
                    accessibilityLabel={
                      description ? `${option.label}, ${description}` : option.label
                    }
                    selected={selected}
                    disabled={locked}
                    onPress={() => {
                      selectionHaptic();
                      setDraft(
                        question.id,
                        togglePendingUserInputOptionSelection(
                          question,
                          progress.activeDraft,
                          option.label,
                        ),
                      );
                    }}
                    style={stacked ? styles.stackedRow : undefined}
                  >
                    {stacked ? (
                      <View style={styles.keyLine}>
                        {key}
                        {check}
                      </View>
                    ) : (
                      key
                    )}
                    <View style={stacked ? styles.stackedText : styles.optionText}>
                      <MText variant="body">{option.label}</MText>
                      {description ? (
                        <MText variant="footnote" color="secondaryLabel">
                          {description}
                        </MText>
                      ) : null}
                    </View>
                    {stacked ? null : check}
                  </CardRow>
                </View>
              );
            })}
            {question.options.length > 0 ? <CardSeparator inset={letterInset} /> : null}
            <CardRow
              accessible={false}
              selected={progress.usingCustomAnswer}
              disabled={locked}
              style={stacked ? styles.stackedRow : undefined}
            >
              <OptionKey
                label={matterOptionKeyLabel(question.options.length)}
                selected={progress.usingCustomAnswer}
                hidden
              />
              <TextInput
                key={question.id}
                value={progress.customAnswer}
                editable={!locked}
                multiline
                submitBehavior="newline"
                placeholder={gt`Something else…`}
                placeholderTextColor={MatterColors.placeholder}
                accessibilityLabel={gt`Your own answer`}
                onChangeText={(text) =>
                  setDraft(
                    question.id,
                    setPendingUserInputCustomAnswer(question, progress.activeDraft, text),
                  )
                }
                style={[styles.input, stacked && styles.stackedText, { color: MatterColors.label }]}
              />
            </CardRow>
          </View>
        </>
      ) : null}
      <CardNote>{gt`Aside reads your answer as your next message.`}</CardNote>
      <View style={styles.actions}>
        <View style={styles.flex} />
        <SubmitButton
          title={
            state === "sent"
              ? sentTitle
              : state === "sending"
                ? sendingTitle
                : progress.isLastQuestion
                  ? answerTitle
                  : continueTitle
          }
          titles={
            progress.total > 1
              ? [continueTitle, answerTitle, sendingTitle, sentTitle]
              : [answerTitle, sendingTitle, sentTitle]
          }
          sendingTitle={sendingTitle}
          sentTitle={sentTitle}
          loading={state === "sending"}
          sent={state === "sent"}
          disabled={!canContinue}
          onPress={() => void submit()}
        />
      </View>
      {error !== null ? (
        <MText
          variant="footnote"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{ color: MatterColors.errorInk }}
        >
          {asideErrorMessage(error, gt)}
        </MText>
      ) : null}
    </CardSurface>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  optionText: { flex: 1, minWidth: 0, gap: 2 },
  keyLine: { flexDirection: "row", alignItems: "center", gap: 8 },
  stackedRow: { flexDirection: "column", alignItems: "flex-start", gap: 6, paddingVertical: 8 },
  stackedText: { alignSelf: "stretch", flexGrow: 0, flexBasis: "auto", gap: 2 },
  input: { flex: 1, fontSize: 17, lineHeight: 22, paddingTop: 0, paddingBottom: 0, minHeight: 24 },
  actions: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
});
