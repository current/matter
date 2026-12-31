import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  MessageCircleQuestionIcon,
  MessagesSquareIcon,
} from "lucide-react";
import { useGT } from "gt-react";
import { type CSSProperties, use, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { isInSideChatPane } from "~/lib/sideChatPane";
import { useStableCallback } from "~/hooks/useStableCallback";
import { derivePendingUserInputProgress } from "../../pendingUserInput";
import type { PendingUserInput } from "../../session-logic";
import ChatMarkdown from "../ChatMarkdown";
import { BackgroundThreadContext } from "./backgroundThread";
import { ESCAPE_LAYER_SELECTOR } from "./composerFocusRedirect";
import { matterAnimatedHeightRef } from "./matterCardMotion.matter";
import { matterQuestionAsker } from "./matterChildQuestions.matter";
import { answerBoxShortcutDigit, isComposerEditorElement } from "./questionShortcuts";

const OPTION_LETTERS = "ABCDEFGHI";
const SINGLE_SELECT_ADVANCE_DELAY_MS = 200;
const SHORTCUT_BLOCKERS =
  'select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="alertdialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]';

/** The option a key picks: 1–9 or A–I, in row order; the custom row takes the next slot. */
export function matterQuestionShortcutIndex(key: string): number | null {
  if (/^[1-9]$/.test(key)) return Number(key) - 1;
  const letter = OPTION_LETTERS.indexOf(key.toUpperCase());
  return key.length === 1 && letter >= 0 ? letter : null;
}

/** Agents draw previews as ASCII mockups; only fenced markdown goes through the renderer. */
function previewIsMarkdown(text: string): boolean {
  return text.includes("```");
}

function clearAutoAdvance(timerRef: { current: number | null }): void {
  if (timerRef.current === null) return;
  window.clearTimeout(timerRef.current);
  timerRef.current = null;
}

export interface MatterQuestionsCardProps {
  readonly prompt: PendingUserInput;
  readonly cwd: string | undefined;
  readonly threadRef: ScopedThreadRef;
  readonly disabled: boolean;
  readonly isResponding: boolean;
  readonly answers: Record<string, PendingUserInputDraftAnswer>;
  readonly questionIndex: number;
  readonly onToggleOption: (questionId: string, optionValue: string) => boolean;
  readonly onAdvance: () => void;
  readonly onPrevious: () => void;
  readonly onChangeCustomAnswer: (questionId: string, value: string) => void;
  readonly onDismiss: (requestId: RuntimeRequestId) => void;
  /**
   * The questions can only be answered somewhere else (Aside): they show read-only, and the
   * primary action hands off there.
   */
  readonly answerElsewhere?: {
    readonly label: string;
    readonly note: string;
    readonly busy: boolean;
    readonly onAnswer: () => void;
  };
}

/** Matter: the Questions card that replaces upstream's pending user input banner. */
export function MatterQuestionsCard({
  prompt,
  cwd,
  threadRef,
  disabled,
  isResponding,
  answers,
  questionIndex,
  onToggleOption,
  onAdvance,
  onPrevious,
  onChangeCustomAnswer,
  onDismiss,
  answerElsewhere,
}: MatterQuestionsCardProps) {
  const gt = useGT();
  const canRespond = prompt.responseCapability !== "not_resumable";
  const inputDisabled = disabled || isResponding || answerElsewhere !== undefined;
  const responseDisabled = inputDisabled || !canRespond;
  const progress = derivePendingUserInputProgress(prompt.questions, answers, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const customAnswerActive = progress.customAnswer.trim().length > 0;
  const allowsCustomAnswer = activeQuestion?.allowCustomAnswer !== false;
  const maxSelections = activeQuestion?.multiSelect ? activeQuestion.maxSelections : undefined;
  // An answer with more picks than the agent allows is refused, so a further pick does nothing.
  const atMaxSelections =
    maxSelections !== undefined &&
    !customAnswerActive &&
    progress.selectedOptionValues.length >= maxSelections;
  const isLast = progress.isLastQuestion;
  const canContinue = !responseDisabled && (isLast ? progress.isComplete : progress.canAdvance);
  const ownerDocument = useOwnerWindow().document;
  const optionsRef = useRef<HTMLDivElement>(null);
  const advance = useStableCallback(() => {
    if (!optionsRef.current?.contains(ownerDocument.activeElement)) {
      onAdvance();
      return;
    }
    // The keyed step replaces the focused option or custom field.
    flushSync(onAdvance);
    const options = optionsRef.current;
    if (!options || options.contains(ownerDocument.activeElement)) return;
    (
      options.querySelector<HTMLElement>('[aria-pressed="true"]') ??
      options.querySelector<HTMLElement>("button, input")
    )?.focus();
  });
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const customInputRef = useRef<HTMLInputElement>(null);
  const backgroundThread = use(BackgroundThreadContext);
  const [previewHover, setPreviewHover] = useState<number | null>(null);
  const [optimisticSelect, setOptimisticSelect] = useState<{
    questionId: string;
    optionValue: string;
  } | null>(null);
  const [shownStep, setShownStep] = useState({
    index: progress.questionIndex,
    direction: "none" as "none" | "forward" | "backward",
  });
  if (shownStep.index !== progress.questionIndex) {
    setPreviewHover(null);
    setShownStep({
      index: progress.questionIndex,
      direction: progress.questionIndex > shownStep.index ? "forward" : "backward",
    });
  }
  if (
    optimisticSelect &&
    (optimisticSelect.questionId !== activeQuestion?.id ||
      (!customAnswerActive && progress.selectedOptionValues.includes(optimisticSelect.optionValue)))
  ) {
    setOptimisticSelect(null);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the single-select auto-advance timer when the question changes, input is disabled, or the card unmounts
  useEffect(() => {
    if (responseDisabled || isResponding || activeQuestion?.id === undefined) {
      clearAutoAdvance(autoAdvanceTimerRef);
    }
    return () => clearAutoAdvance(autoAdvanceTimerRef);
  }, [activeQuestion?.id, isResponding, responseDisabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- typing in the composer replaces the picked option, so it stops that option's auto-advance timer
  useEffect(() => {
    if (progress.customAnswer.length > 0) clearAutoAdvance(autoAdvanceTimerRef);
  }, [progress.customAnswer]);

  const handleAdvance = () => {
    clearAutoAdvance(autoAdvanceTimerRef);
    advance();
  };

  const selectOption = (questionId: string, optionValue: string, from: "click" | "key") => {
    if (responseDisabled) return;
    clearAutoAdvance(autoAdvanceTimerRef);
    if (atMaxSelections && !progress.selectedOptionValues.includes(optionValue)) return;
    if (!onToggleOption(questionId, optionValue) || activeQuestion?.multiSelect) return;
    setOptimisticSelect({ questionId, optionValue });
    // With previews, picking one shows it; Continue confirms.
    if (activeQuestion?.options.some((option) => option.preview)) return;
    // A stray key must not answer for the user, so a key only selects; Enter or the button goes on.
    if (from === "key") return;
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      advance();
    }, SINGLE_SELECT_ADVANCE_DELAY_MS);
  };

  const pickFromShortcut = useEffectEvent((index: number) => {
    if (!activeQuestion) return false;
    const option = activeQuestion.options[index];
    if (option) {
      selectOption(activeQuestion.id, option.value ?? option.label, "key");
      return true;
    }
    if (index === activeQuestion.options.length && allowsCustomAnswer) {
      clearAutoAdvance(autoAdvanceTimerRef);
      customInputRef.current?.focus();
      return true;
    }
    return false;
  });

  const advanceFromShortcut = useEffectEvent(() => {
    if (!canContinue) return false;
    handleAdvance();
    return true;
  });

  const shortcutCount =
    activeQuestion && !responseDisabled && !backgroundThread
      ? Math.min(activeQuestion.options.length + (allowsCustomAnswer ? 1 : 0), 9)
      : 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes a document keydown listener for 1–9, A–I, and Enter shortcuts while a question is answerable
  useEffect(() => {
    if (!activeQuestion || responseDisabled || backgroundThread) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const target = event.target;
      if (isInSideChatPane(target)) return;
      if (target === customInputRef.current || isComposerEditorElement(target)) {
        const digit = answerBoxShortcutDigit(event);
        if (digit <= shortcutCount) {
          event.preventDefault();
          if (!event.repeat) pickFromShortcut(digit - 1);
        }
        return;
      }
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isElementOfAnyWindow(target) && target.closest(`input, textarea, ${SHORTCUT_BLOCKERS}`)) {
        return;
      }
      if (ownerDocument.querySelector(ESCAPE_LAYER_SELECTOR) !== null) return;
      if (event.key === "Enter" && !event.shiftKey) {
        if (
          isElementOfAnyWindow(target) &&
          target.closest("button:not([data-matter-qp-option]), a[href], summary")
        ) {
          return;
        }
        if (advanceFromShortcut()) event.preventDefault();
        return;
      }
      const index = matterQuestionShortcutIndex(event.key);
      if (index === null) return;
      if (pickFromShortcut(index)) event.preventDefault();
    };
    ownerDocument.addEventListener("keydown", handler);
    return () => ownerDocument.removeEventListener("keydown", handler);
  }, [activeQuestion, backgroundThread, ownerDocument, responseDisabled, shortcutCount]);

  if (!activeQuestion) return null;

  const total = prompt.questions.length;
  const asker = matterQuestionAsker(prompt);
  // The question is the card's heading, under its short label and, from a subagent, who asks.
  const topic = activeQuestion.header.trim().toLowerCase() !== "questions";
  const promptDirection = markdownProseDirection(
    prompt.questions
      .flatMap((question) => [question.question, ...question.options.map((option) => option.label)])
      .join(" "),
  );
  const customLetterIndex = activeQuestion.options.length;
  const hasPreviews = activeQuestion.options.some((option) => option.preview);
  const selectedIndex = activeQuestion.options.findIndex((option) => {
    const value = option.value ?? option.label;
    return (
      (optimisticSelect?.questionId === activeQuestion.id &&
        optimisticSelect.optionValue === value) ||
      (!customAnswerActive && progress.selectedOptionValues.includes(value))
    );
  });
  const previewIndex = previewHover ?? (selectedIndex >= 0 ? selectedIndex : 0);
  const shownPreview = hasPreviews ? activeQuestion.options[previewIndex]?.preview : undefined;
  const previewLines = Math.max(
    0,
    ...activeQuestion.options.map((option) => option.preview?.split("\n").length ?? 0),
  );
  const continueLabel = isResponding
    ? gt`Sending…`
    : isLast
      ? gt({ context: "button that sends the answers to the agent's questions" })`Submit`
      : gt({ context: "button that goes to the next question" })`Continue`;

  return (
    <section
      data-matter-questions=""
      data-request-id={prompt.requestId}
      dir={promptDirection}
      aria-label={asker ? gt`Questions from ${{ title: asker.title }}` : gt`Questions`}
      aria-busy={isResponding || undefined}
    >
      {asker || topic ? (
        <header data-matter-qp-header="">
          <span data-matter-qp-glyph={asker ? "asker" : "question"} aria-hidden>
            {asker === undefined ? (
              <MessageCircleQuestionIcon />
            ) : asker.sideChat ? (
              <MessagesSquareIcon />
            ) : (
              <BotIcon />
            )}
          </span>
          {asker ? (
            <span data-matter-qp-heading="" data-matter-qp-asker="">
              <span data-matter-qp-asker-kind="">
                {asker.sideChat
                  ? gt({
                      context: "heading of a side chat's questions shown in its parent chat",
                    })`Side chat asks`
                  : gt({
                      context: "heading of a subagent's questions shown in its parent chat",
                    })`Subagent asks`}
              </span>
              <span data-matter-qp-asker-title="" dir={textDirection(asker.title)}>
                {asker.title}
              </span>
            </span>
          ) : null}
          {topic ? (
            <span data-matter-qp-pill="" dir={textDirection(activeQuestion.header)}>
              {activeQuestion.header}
            </span>
          ) : null}
        </header>
      ) : null}

      <div data-matter-height="" ref={matterAnimatedHeightRef}>
        <div>
          <div
            key={activeQuestion.id}
            data-matter-qp-step={shownStep.direction}
            data-matter-question-id={activeQuestion.id}
          >
            <div data-matter-qp-question="">
              <ChatMarkdown
                text={activeQuestion.question}
                cwd={cwd}
                threadRef={threadRef}
                lineBreaks
              />
            </div>
            {activeQuestion.multiSelect ? (
              <p data-matter-qp-hint="">
                {maxSelections === undefined
                  ? gt`Select all that apply`
                  : gt`Select up to ${{ count: maxSelections }}`}
              </p>
            ) : null}
            <div
              ref={optionsRef}
              data-matter-qp-options=""
              data-pending-user-input-options={shortcutCount || undefined}
              role="group"
              aria-label={activeQuestion.header}
              data-multi-select={activeQuestion.multiSelect ? "" : undefined}
              onPointerLeave={() => setPreviewHover(null)}
            >
              {activeQuestion.options.map((option, index) => {
                const optionValue = option.value ?? option.label;
                const isSelected =
                  (optimisticSelect?.questionId === activeQuestion.id &&
                    optimisticSelect.optionValue === optionValue) ||
                  (!customAnswerActive && progress.selectedOptionValues.includes(optionValue));
                return (
                  <div key={`${activeQuestion.id}:${optionValue}`}>
                    <button
                      type="button"
                      data-matter-qp-option=""
                      data-selected={isSelected ? "" : undefined}
                      aria-pressed={isSelected}
                      disabled={responseDisabled || (atMaxSelections && !isSelected)}
                      onClick={() => selectOption(activeQuestion.id, optionValue, "click")}
                      onPointerEnter={option.preview ? () => setPreviewHover(index) : undefined}
                      onFocus={option.preview ? () => setPreviewHover(index) : undefined}
                      onBlur={() => setPreviewHover(null)}
                    >
                      <OptionKey index={index} />
                      <span data-matter-qp-option-text="">
                        <span dir={textDirection(option.label)}>{option.label}</span>
                        {option.description && option.description !== option.label ? (
                          <span data-matter-qp-option-description="">{option.description}</span>
                        ) : null}
                      </span>
                      {activeQuestion.multiSelect && isSelected ? (
                        <CheckIcon data-matter-qp-check="" aria-hidden />
                      ) : null}
                    </button>
                  </div>
                );
              })}
              {shownPreview ? (
                <div
                  data-matter-qp-preview=""
                  style={{ "--matter-qp-preview-lines": previewLines } as CSSProperties}
                >
                  {previewIsMarkdown(shownPreview) ? (
                    <ChatMarkdown text={shownPreview} cwd={cwd} threadRef={threadRef} lineBreaks />
                  ) : (
                    <pre dir="ltr">{shownPreview}</pre>
                  )}
                </div>
              ) : null}
              {allowsCustomAnswer && answerElsewhere === undefined ? (
                <label
                  data-matter-qp-option=""
                  data-matter-qp-custom=""
                  data-selected={customAnswerActive ? "" : undefined}
                  data-disabled={responseDisabled ? "" : undefined}
                >
                  <OptionKey index={customLetterIndex} />
                  <input
                    ref={customInputRef}
                    type="text"
                    value={progress.customAnswer}
                    disabled={responseDisabled}
                    placeholder={
                      activeQuestion.options.length === 0
                        ? gt`Type your answer…`
                        : gt`Something else…`
                    }
                    aria-label={gt`Your own answer`}
                    dir={textDirection(progress.customAnswer)}
                    autoComplete="off"
                    spellCheck
                    onChange={(event) => {
                      clearAutoAdvance(autoAdvanceTimerRef);
                      setOptimisticSelect(null);
                      onChangeCustomAnswer(activeQuestion.id, event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.currentTarget.blur();
                        return;
                      }
                      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      if (canContinue) handleAdvance();
                    }}
                  />
                </label>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <footer data-matter-qp-footer="">
        {total > 1 ? (
          <div data-matter-qp-stepper="">
            <button
              type="button"
              aria-label={gt`Previous question`}
              disabled={progress.questionIndex === 0 || isResponding}
              onClick={() => {
                clearAutoAdvance(autoAdvanceTimerRef);
                onPrevious();
              }}
            >
              <ChevronUpIcon aria-hidden />
            </button>
            <span data-matter-qp-count="" aria-live="polite">
              {progress.questionIndex + 1}/{total}
            </span>
            <button
              type="button"
              aria-label={gt`Next question`}
              disabled={
                isLast ||
                (answerElsewhere === undefined && (!progress.canAdvance || responseDisabled))
              }
              onClick={handleAdvance}
            >
              <ChevronDownIcon aria-hidden />
            </button>
          </div>
        ) : (
          <span />
        )}
        {answerElsewhere ? (
          <div data-matter-qp-actions="elsewhere">
            <span data-matter-qp-elsewhere="" role="status">
              {answerElsewhere.note}
            </span>
            <button
              type="button"
              data-matter-qp-pill-button="primary"
              data-ready=""
              disabled={answerElsewhere.busy}
              onClick={answerElsewhere.onAnswer}
            >
              {answerElsewhere.label}
            </button>
          </div>
        ) : (
          <div data-matter-qp-actions="">
            {prompt.dismissible ? (
              <button
                type="button"
                data-matter-qp-pill-button="secondary"
                disabled={isResponding}
                onClick={() => {
                  clearAutoAdvance(autoAdvanceTimerRef);
                  onDismiss(prompt.requestId);
                }}
              >
                {gt({ context: "button that dismisses the agent's questions" })`Skip`}
              </button>
            ) : null}
            <button
              type="button"
              data-matter-qp-pill-button="primary"
              data-ready={canContinue ? "" : undefined}
              disabled={!canContinue}
              onClick={handleAdvance}
            >
              {continueLabel}
              <span data-matter-qp-enter="" aria-hidden>
                ↵
              </span>
            </button>
          </div>
        )}
      </footer>
    </section>
  );
}

function OptionKey({ index }: { index: number }) {
  const letter = OPTION_LETTERS[index];
  return (
    <span data-matter-qp-key="" aria-hidden>
      {letter ?? index + 1}
    </span>
  );
}
