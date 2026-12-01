export type Case = {
  readonly id: string;
  readonly source: string;
  /** The whole user message, sent on a fresh canvas. Every case is graded on every check. */
  readonly prompt: string;
};

export const cases: ReadonlyArray<Case> = [
  {
    id: "budgeting-settings",
    source: "design-agent spec pack README › Verifying it",
    prompt: "a settings page for a budgeting app",
  },
  {
    id: "store-dashboard",
    source:
      "Doop/Paper bake-off, prompt 4 (Matter lost on scope, stock accent, monogram thumbnails)",
    prompt: "an analytics dashboard for an online store",
  },
];
