import { shortHostLabel } from "@t3tools/client-runtime/matter/host-label";
import type { AsidePendingQuestion, EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { SelectableMarkdownText } from "../../../../native/SelectableMarkdownText";
import { matterOptionKeyLabel, shouldShowQuestionTopicPill } from "../../cards/matterQuestions";
import { CardHeader, CardNote, CardSeparator, CardSurface } from "../chat/cards/cardSurface";
import { OptionKey, QuestionStepper, SubmitButton } from "../chat/cards/QuestionCard";
import { useChatTranscript } from "../chat/ChatTranscriptContext";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MText } from "../ui/MText";
import {
  MatterColors,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
} from "../ui/tokens";
import { asideErrorMessage } from "./asideCopy";
import { openAsideQuestion, useAsideList } from "./asideStore";

/**
 * The question an Aside chat waits on, read-only in the Questions card's look. Only Aside can
 * answer it (a message doesn't), so the card opens the chat in Aside on its machine, as the web's
 * Answer in Aside does.
 */
export function AsideQuestionCard(props: {
  readonly environmentId: EnvironmentId;
  readonly sessionId: string;
  readonly pending: AsidePendingQuestion;
}) {
  // A new question starts on its first page.
  return <AsideQuestion key={props.pending.toolCallId} {...props} />;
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
  const machine = useAsideList().machines.find(
    (entry) => entry.environmentId === props.environmentId,
  );
  const host = machine ? shortHostLabel(machine.label) : null;
  const { questions } = props.pending;
  const [index, setIndex] = useState(0);
  const [state, setState] = useState<"idle" | "opening" | "opened">("idle");
  const [error, setError] = useState<unknown>(null);
  const page = Math.min(index, questions.length - 1);
  const question = questions[page];

  const open = async () => {
    setState("opening");
    setError(null);
    try {
      await openAsideQuestion(props.environmentId, props.sessionId);
      successHaptic();
      setState("opened");
    } catch (cause) {
      errorHaptic();
      setError(cause);
      setState("idle");
    }
  };

  const title =
    questions.length > 1
      ? gt`${{ count: questions.length }} Questions`
      : gt({ context: "card title, the agent asks the user" })`Question`;
  const openTitle =
    host === null
      ? gt({ context: "button that opens the chat in the Aside app" })`Open in Aside`
      : gt({ context: "button that opens the chat in the Aside app on a Mac" })`Open in Aside on ${{
          host,
        }}`;
  const openingTitle = gt`Opening…`;
  const openedTitle = gt({ context: "the chat was opened in Aside" })`Opened`;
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
          questions.length > 1 ? (
            <QuestionStepper
              index={page}
              total={questions.length}
              onPrevious={page === 0 ? null : () => setIndex(page - 1)}
              onNext={page === questions.length - 1 ? null : () => setIndex(page + 1)}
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
              const description =
                option.description && option.description !== option.label
                  ? option.description
                  : null;
              return (
                <View key={`${page}:${option.label}`}>
                  {optionIndex > 0 ? <CardSeparator inset={letterInset} /> : null}
                  <View
                    accessible
                    accessibilityLabel={
                      description ? `${option.label}, ${description}` : option.label
                    }
                    style={[styles.option, stacked && styles.stackedOption]}
                  >
                    <OptionKey label={matterOptionKeyLabel(optionIndex)} selected={false} hidden />
                    <View style={stacked ? styles.stackedText : styles.optionText}>
                      <MText variant="body">{option.label}</MText>
                      {description ? (
                        <MText variant="footnote" color="secondaryLabel">
                          {description}
                        </MText>
                      ) : null}
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        </>
      ) : null}
      <CardNote>
        {host === null
          ? gt`Answer it in Aside. A reply here is sent as a message and doesn’t answer it.`
          : gt`Answer it in Aside on ${{ host }}. A reply here is sent as a message and doesn’t answer it.`}
      </CardNote>
      <View style={styles.actions}>
        <View style={styles.flex} />
        <SubmitButton
          title={state === "opened" ? openedTitle : state === "opening" ? openingTitle : openTitle}
          titles={[openTitle, openingTitle, openedTitle]}
          sendingTitle={openingTitle}
          sentTitle={openedTitle}
          loading={state === "opening"}
          sent={state === "opened"}
          disabled={false}
          onPress={() => void open()}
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
  option: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
  stackedOption: { flexDirection: "column", alignItems: "flex-start", gap: 6, paddingVertical: 8 },
  optionText: { flex: 1, minWidth: 0, gap: 2 },
  stackedText: { alignSelf: "stretch", gap: 2 },
  actions: { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" },
});
