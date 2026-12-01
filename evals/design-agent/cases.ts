export type Case = {
  readonly id: string;
  readonly source: string;
  /** The whole user message, sent on a fresh canvas. Every case is graded on all five checks. */
  readonly prompt: string;
};

export const cases: ReadonlyArray<Case> = [
  {
    id: "budgeting-settings",
    source: "design-agent spec pack README › Verifying it",
    prompt: "a settings page for a budgeting app",
  },
];
