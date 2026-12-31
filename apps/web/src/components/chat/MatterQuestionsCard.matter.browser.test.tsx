import "~/index.css";
import "../../../../../matter/questions-plan.css";

import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import {
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
  type PendingUserInputDraftAnswer,
} from "@t3tools/client-runtime/state/pending-user-input";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../../test/render";
import type { PendingUserInput } from "../../session-logic";
import { MatterQuestionsCard, matterQuestionShortcutIndex } from "./MatterQuestionsCard.matter";
import { matterAnsweredThreadId, setMatterQuestionAsker } from "./matterChildQuestions.matter";

const threadRef = { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make("thread") };

const defaultPrompt: PendingUserInput = {
  requestId: RuntimeRequestId.make("questions"),
  createdAt: "2026-11-26T00:00:00.000Z",
  dismissible: true,
  responseCapability: "live",
  questions: [
    {
      id: "auth",
      header: "Auth",
      question: "Which auth approach should we use?",
      options: [
        { label: "Session cookies", description: "" },
        { label: "JWT bearer", description: "" },
        { label: "OAuth only", description: "" },
      ],
      multiSelect: false,
    },
    {
      id: "secrets",
      header: "Secrets",
      question: "Where should secrets live?",
      options: [
        { label: ".env.local", description: "" },
        { label: "Vault", description: "" },
      ],
      multiSelect: true,
    },
    {
      id: "flag",
      header: "Questions",
      question: "Ship behind a feature flag?",
      options: [
        { label: "Yes - gradual rollout", description: "" },
        { label: "No - full release", description: "" },
      ],
      multiSelect: false,
    },
  ],
};

/** Holds answers and the step the way usePendingThreadRequests does. */
function Harness(props: {
  readonly prompt?: PendingUserInput;
  readonly onSubmit: (answers: Record<string, PendingUserInputDraftAnswer>) => void;
  readonly onDismiss: () => void;
  readonly initialIndex?: number;
}) {
  const [answers, setAnswers] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [index, setIndex] = useState(props.initialIndex ?? 0);
  const prompt = props.prompt ?? defaultPrompt;
  const question = (id: string) => prompt.questions.find((entry) => entry.id === id)!;
  return (
    <MatterQuestionsCard
      prompt={prompt}
      cwd={undefined}
      threadRef={threadRef}
      disabled={false}
      isResponding={false}
      answers={answers}
      questionIndex={index}
      onToggleOption={(id, value) => {
        setAnswers((current) => ({
          ...current,
          [id]: togglePendingUserInputOptionSelection(question(id), current[id], value),
        }));
        return true;
      }}
      onChangeCustomAnswer={(id, value) =>
        setAnswers((current) => ({
          ...current,
          [id]: setPendingUserInputCustomAnswer(question(id), current[id], value),
        }))
      }
      onAdvance={() => {
        if (index === prompt.questions.length - 1) props.onSubmit(answers);
        else setIndex(index + 1);
      }}
      onPrevious={() => setIndex(Math.max(0, index - 1))}
      onDismiss={props.onDismiss}
    />
  );
}

const mockup = (title: string) =>
  ["┌──────────┐", `│ ${title.padEnd(8)} │`, "│    │     │", "└──────────┘"].join("\n");

const previewPrompt: PendingUserInput = {
  ...defaultPrompt,
  questions: [
    {
      id: "layout",
      header: "Layout",
      question: "Which layout?",
      options: [
        { label: "Tabs", description: "", preview: mockup("Tabs") },
        { label: "Split", description: "", preview: mockup("Split") },
      ],
      multiSelect: false,
    },
  ],
};

describe("MatterQuestionsCard", () => {
  it("shows one preview at a time, verbatim, and waits for Continue", async () => {
    await using screen = await render(
      <Harness prompt={previewPrompt} onSubmit={vi.fn()} onDismiss={vi.fn()} />,
    );
    const previews = () => screen.container.querySelectorAll("[data-matter-qp-preview] pre");
    await expect.element(screen.getByText("Which layout?")).toBeVisible();
    expect(previews()).toHaveLength(1);
    expect(previews()[0]?.textContent).toBe(mockup("Tabs"));

    await screen.getByRole("button", { name: "Split" }).click();
    await expect
      .element(screen.getByRole("button", { name: "Split" }))
      .toHaveAttribute("aria-pressed", "true");
    expect(previews()).toHaveLength(1);
    expect(previews()[0]?.textContent).toBe(mockup("Split"));
    await expect.element(screen.getByRole("button", { name: /Submit/ })).toBeEnabled();
  });

  it("names the subagent that asks and sends its answers to that subagent", async () => {
    const child = { environmentId: threadRef.environmentId, threadId: ThreadId.make("child") };
    const prompt: PendingUserInput = {
      ...defaultPrompt,
      requestId: RuntimeRequestId.make("child"),
    };
    setMatterQuestionAsker(prompt, {
      thread: child,
      title: "Research auth options",
      sideChat: false,
    });
    await using screen = await render(
      <Harness prompt={prompt} onSubmit={vi.fn()} onDismiss={vi.fn()} />,
    );
    await expect
      .element(screen.getByRole("region", { name: "Questions from Research auth options" }))
      .toBeVisible();
    await expect.element(screen.getByText("Subagent asks")).toBeVisible();
    await expect.element(screen.getByText("Research auth options")).toBeVisible();
    // Everything else is the thread's own card: letters, Something else, stepper, Skip.
    await expect.element(screen.getByRole("button", { name: "Session cookies" })).toBeVisible();
    await expect.element(screen.getByRole("textbox", { name: "Your own answer" })).toBeVisible();
    await expect.element(screen.getByText("1/3")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: "Skip" })).toBeVisible();
    expect(matterAnsweredThreadId(prompt, threadRef.threadId)).toBe(child.threadId);
    expect(matterAnsweredThreadId(defaultPrompt, threadRef.threadId)).toBe(threadRef.threadId);
  });

  it("keeps the Questions heading for the thread's own question", async () => {
    await using screen = await render(<Harness onSubmit={vi.fn()} onDismiss={vi.fn()} />);
    await expect.element(screen.getByRole("region", { name: "Questions" })).toBeVisible();
    expect(screen.container.querySelector("[data-matter-qp-asker]")).toBeNull();
  });

  it("letters each option and adds an inline Something else row", async () => {
    await using screen = await render(<Harness onSubmit={vi.fn()} onDismiss={vi.fn()} />);
    await expect.element(screen.getByText("Which auth approach should we use?")).toBeVisible();
    const keys = [...screen.container.querySelectorAll("[data-matter-qp-key]")].map(
      (key) => key.textContent,
    );
    expect(keys).toEqual(["A", "B", "C", "D"]);
    await expect.element(screen.getByPlaceholder("Something else…")).toBeVisible();
    await expect.element(screen.getByText("1/3")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /Continue/ })).toBeDisabled();
  });

  it("selects with A–I and 1–9 and goes on only with Enter", async () => {
    await using screen = await render(<Harness onSubmit={vi.fn()} onDismiss={vi.fn()} />);
    await expect.element(screen.getByText("1/3")).toBeVisible();
    await userEvent.keyboard("b");
    await expect
      .element(screen.getByRole("button", { name: "JWT bearer" }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("2/3")).toBeVisible();
    await expect.element(screen.getByText("Select all that apply")).toBeVisible();

    await userEvent.keyboard("1");
    await userEvent.keyboard("B");
    await expect
      .element(screen.getByRole("button", { name: ".env.local" }))
      .toHaveAttribute("aria-pressed", "true");
    await expect
      .element(screen.getByRole("button", { name: "Vault" }))
      .toHaveAttribute("aria-pressed", "true");
    // Multi-select waits for Continue.
    await expect.element(screen.getByText("2/3")).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /Continue/ })).toBeEnabled();
  });

  it("steps back and forward with the chevrons", async () => {
    await using screen = await render(<Harness onSubmit={vi.fn()} onDismiss={vi.fn()} />);
    await expect.element(screen.getByRole("button", { name: "Previous question" })).toBeDisabled();
    await expect.element(screen.getByRole("button", { name: "Next question" })).toBeDisabled();
    await screen.getByRole("button", { name: "Session cookies" }).click();
    await expect.element(screen.getByText("2/3")).toBeVisible();
    await expect
      .element(screen.container.querySelector<HTMLElement>("[data-matter-qp-step]"))
      .toHaveAttribute("data-matter-qp-step", "forward");

    await screen.getByRole("button", { name: "Previous question" }).click();
    await expect.element(screen.getByText("1/3")).toBeVisible();
    await expect
      .element(screen.container.querySelector<HTMLElement>("[data-matter-qp-step]"))
      .toHaveAttribute("data-matter-qp-step", "backward");
    await screen.getByRole("button", { name: "Next question" }).click();
    await expect.element(screen.getByText("2/3")).toBeVisible();
  });

  it("typing into Something else lights its key and Submit sends the typed answer", async () => {
    const onSubmit = vi.fn();
    await using screen = await render(<Harness onSubmit={onSubmit} onDismiss={vi.fn()} />);
    await expect.element(screen.getByText("1/3")).toBeVisible();
    await userEvent.keyboard("a{Enter}");
    await expect.element(screen.getByText("2/3")).toBeVisible();
    await userEvent.keyboard("1");
    await screen.getByRole("button", { name: /Continue/ }).click();
    await expect.element(screen.getByText("Ship behind a feature flag?")).toBeVisible();
    // The header that repeats "Questions" gets no extra pill.
    expect(screen.container.querySelector<HTMLElement>("[data-matter-qp-pill]")).toBeNull();
    const submit = screen.getByRole("button", { name: /Submit/ });
    await expect.element(submit).not.toHaveAttribute("data-ready");

    // C is the custom row: its letter focuses the field instead of typing.
    await userEvent.keyboard("c");
    const field = screen.getByPlaceholder("Something else…");
    await expect.element(field).toHaveFocus();
    await expect.element(field).toHaveValue("");
    await userEvent.keyboard("This is an example");

    const customRow = screen.container.querySelector<HTMLElement>("[data-matter-qp-custom]");
    await expect.element(customRow).toHaveAttribute("data-selected", "");
    await expect.element(submit).toHaveAttribute("data-ready", "");
    await userEvent.keyboard("{Enter}");
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      auth: { selectedOptionValues: ["Session cookies"] },
      flag: { customAnswer: "This is an example" },
    });
  });

  it("never answers for the user on a stray letter", async () => {
    const onSubmit = vi.fn();
    for (const [initialIndex, option, step] of [
      [0, "Session cookies", "1/3"],
      [2, "Yes - gradual rollout", "3/3"],
    ] as const) {
      await using screen = await render(
        <Harness onSubmit={onSubmit} onDismiss={vi.fn()} initialIndex={initialIndex} />,
      );
      await expect.element(screen.getByText(step)).toBeVisible();
      using _timers = fakeTimers();
      await act(() => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      });
      await expect
        .element(screen.getByRole("button", { name: option }))
        .toHaveAttribute("aria-pressed", "true");
      await act(() => vi.advanceTimersByTime(300));
      await expect.element(screen.getByText(step)).toBeVisible();
    }
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("Skip dismisses the request", async () => {
    const onDismiss = vi.fn();
    await using screen = await render(<Harness onSubmit={vi.fn()} onDismiss={onDismiss} />);
    await screen.getByRole("button", { name: "Skip" }).click();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("ignores letter shortcuts while typing in another field", async () => {
    await using screen = await render(
      <>
        <input aria-label="Elsewhere" />
        <Harness onSubmit={vi.fn()} onDismiss={vi.fn()} />
      </>,
    );
    await screen.getByLabelText("Elsewhere").click();
    await userEvent.keyboard("a");
    await expect
      .element(screen.getByRole("button", { name: "Session cookies" }))
      .toHaveAttribute("aria-pressed", "false");
  });

  it("keeps a rejected option unselected and the typed answer on its question", async () => {
    const onAdvance = vi.fn();
    const onToggleOption = vi.fn(() => false);
    await using screen = await render(
      <MatterQuestionsCard
        prompt={defaultPrompt}
        cwd={undefined}
        threadRef={threadRef}
        disabled={false}
        isResponding={false}
        answers={{ auth: { customAnswer: "Keep my attachments", selectedOptionValues: [] } }}
        questionIndex={0}
        onToggleOption={onToggleOption}
        onAdvance={onAdvance}
        onPrevious={vi.fn()}
        onChangeCustomAnswer={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    const field = screen.getByRole("textbox");
    await field.click();
    using _timers = fakeTimers();
    await act(() => {
      field.element().dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          altKey: true,
          key: "™",
          code: "Digit2",
        }),
      );
    });
    expect(onToggleOption).toHaveBeenCalledWith("auth", "JWT bearer");
    await act(() => vi.advanceTimersByTime(300));
    expect(onAdvance).not.toHaveBeenCalled();
    await expect.element(field).toHaveValue("Keep my attachments");
    await expect
      .element(screen.getByRole("button", { name: "JWT bearer" }))
      .toHaveAttribute("aria-pressed", "false");
  });

  it("clears the 200ms single-select auto-advance timer when typing a custom answer or clicking Skip", async () => {
    const onAdvance = vi.fn();
    const onDismiss = vi.fn();
    const onChangeCustomAnswer = vi.fn();
    const onToggleOption = vi.fn(() => true);
    const card = () => (
      <MatterQuestionsCard
        prompt={defaultPrompt}
        cwd={undefined}
        threadRef={threadRef}
        disabled={false}
        isResponding={false}
        answers={{}}
        questionIndex={0}
        onToggleOption={onToggleOption}
        onAdvance={onAdvance}
        onPrevious={vi.fn()}
        onChangeCustomAnswer={onChangeCustomAnswer}
        onDismiss={onDismiss}
      />
    );
    // Vitest advances fake timers in real time while a locator action runs, so a slow click
    // would fire the 200ms timer before the next step. Dispatch the events synchronously.
    const press = (element: HTMLElement) => act(() => element.click());

    {
      await using screen = await render(card());
      using _timers = fakeTimers();
      await press(screen.getByRole("button", { name: "Session cookies" }).element() as HTMLElement);
      await act(() => {
        const input = screen.getByPlaceholder("Something else…").element() as HTMLInputElement;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
          input,
          "Custom",
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(onChangeCustomAnswer).toHaveBeenCalled();
      await act(() => vi.advanceTimersByTime(300));
      expect(onAdvance).not.toHaveBeenCalled();
    }

    {
      await using screen = await render(card());
      using _timers = fakeTimers();
      await press(screen.getByRole("button", { name: "Session cookies" }).element() as HTMLElement);
      await press(screen.getByRole("button", { name: "Skip" }).element() as HTMLElement);
      expect(onDismiss).toHaveBeenCalledTimes(1);
      await act(() => vi.advanceTimersByTime(300));
      expect(onAdvance).not.toHaveBeenCalled();
    }
  });

  it("disables options and ignores clicks when prompt is not resumable", async () => {
    const onToggleOption = vi.fn(() => true);
    const onAdvance = vi.fn();
    await using screen = await render(
      <MatterQuestionsCard
        prompt={{ ...defaultPrompt, responseCapability: "not_resumable" }}
        cwd={undefined}
        threadRef={threadRef}
        disabled={false}
        isResponding={false}
        answers={{}}
        questionIndex={0}
        onToggleOption={onToggleOption}
        onAdvance={onAdvance}
        onPrevious={vi.fn()}
        onChangeCustomAnswer={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    await expect.element(screen.getByRole("button", { name: "Session cookies" })).toBeDisabled();
    await expect.element(screen.getByPlaceholder("Something else…")).toBeDisabled();
    await userEvent.keyboard("a");
    expect(onToggleOption).not.toHaveBeenCalled();
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it("takes no more picks than the agent allows, by click or key", async () => {
    const prompt: PendingUserInput = {
      ...defaultPrompt,
      questions: [
        {
          id: "checks",
          header: "Checks",
          question: "Which checks?",
          options: ["Types", "Lint", "Tests"].map((label) => ({ label, description: "" })),
          multiSelect: true,
          maxSelections: 2,
        },
      ],
    };
    await using screen = await render(
      <Harness prompt={prompt} onSubmit={vi.fn()} onDismiss={vi.fn()} />,
    );
    const pressed = (name: string) =>
      screen.getByRole("button", { name }).element().getAttribute("aria-pressed");
    await expect.element(screen.getByText("Select up to 2")).toBeVisible();
    await screen.getByRole("button", { name: "Types" }).click();
    await screen.getByRole("button", { name: "Lint" }).click();
    await expect.element(screen.getByRole("button", { name: "Tests" })).toBeDisabled();
    await userEvent.keyboard("3");
    expect([pressed("Types"), pressed("Lint"), pressed("Tests")]).toEqual([
      "true",
      "true",
      "false",
    ]);

    await screen.getByRole("button", { name: "Types" }).click();
    await screen.getByRole("button", { name: "Tests" }).click();
    expect([pressed("Types"), pressed("Lint"), pressed("Tests")]).toEqual([
      "false",
      "true",
      "true",
    ]);
  });

  it("submits or continues multi-select on Enter and ignores repeated keydown events", async () => {
    await using screen = await render(
      <Harness onSubmit={vi.fn()} onDismiss={vi.fn()} initialIndex={1} />,
    );
    await expect.element(screen.getByText("2/3")).toBeVisible();

    // Repeated keydown events should be ignored.
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "1", repeat: true, bubbles: true }));
    await expect
      .element(screen.getByRole("button", { name: ".env.local" }))
      .toHaveAttribute("aria-pressed", "false");

    // Pick a multi-select option and press Enter to trigger Continue.
    await screen.getByRole("button", { name: ".env.local" }).click();
    await expect
      .element(screen.getByRole("button", { name: ".env.local" }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByText("3/3")).toBeVisible();
  });

  it("keeps stacked banner top corners square, clears mobile 48px editor gap, and preserves dictation submit visibility", async () => {
    const previousViewport = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(390, 844);
    try {
      await using screen = await render(
        <form data-chat-composer-form="true">
          <div data-slot="composer-banner-attachment">
            <div data-composer-banner-surface="attached">Notice above</div>
          </div>
          <div data-slot="composer-banner-attachment">
            <div data-composer-banner-surface="attached">
              <Harness onSubmit={vi.fn()} onDismiss={vi.fn()} />
            </div>
          </div>
          <div data-testid="composer-editor" className="p-1 max-sm:pb-12">
            Editor
          </div>
          <div data-chat-composer-mobile-pending-actions="true">
            <button type="button" data-pending-question-action="advance">
              Mobile Next
            </button>
          </div>
          <button
            type="submit"
            data-pending-question-action="advance"
            data-voice-input-active="true"
          >
            Dictation Submit
          </button>
        </form>,
      );

      const editor = screen.container.querySelector<HTMLElement>(
        '[data-testid="composer-editor"]',
      )!;
      expect(getComputedStyle(editor).paddingBottom).toBe("4px");

      const mobileOverlay = screen.container.querySelector<HTMLElement>(
        "[data-chat-composer-mobile-pending-actions]",
      )!;
      expect(getComputedStyle(mobileOverlay).display).toBe("none");

      const dictationSubmit = screen.getByRole("button", { name: "Dictation Submit" });
      await expect.element(dictationSubmit).toBeVisible();

      const stackedSurface = screen.container.querySelectorAll<HTMLElement>(
        '[data-composer-banner-surface="attached"]',
      )[1]!;
      expect(getComputedStyle(stackedSurface, "::before").borderTopLeftRadius).toBe("0px");
    } finally {
      await page.viewport(previousViewport.width, previousViewport.height);
    }
  });
});

describe("matterQuestionShortcutIndex", () => {
  it("maps 1–9 and A–I to rows and ignores other keys", () => {
    expect(matterQuestionShortcutIndex("1")).toBe(0);
    expect(matterQuestionShortcutIndex("9")).toBe(8);
    expect(matterQuestionShortcutIndex("a")).toBe(0);
    expect(matterQuestionShortcutIndex("I")).toBe(8);
    expect(matterQuestionShortcutIndex("j")).toBeNull();
    expect(matterQuestionShortcutIndex("0")).toBeNull();
    expect(matterQuestionShortcutIndex("Enter")).toBeNull();
  });
});
