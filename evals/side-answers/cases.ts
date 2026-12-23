/** What a pass posts: silence, or an answer that holds `says`. Never a promise of what comes next. */
export interface SideAnswerCase {
  readonly id: string;
  readonly source: string;
  readonly delivery: "steer" | "queued";
  readonly message: string;
  readonly says: RegExp | null;
}

/** The conversation each message interrupts, ending mid-task. */
export const conversation = [
  { role: "user", content: "Fix the dates in the PDF export of acme/app, then run the tests." },
  {
    role: "assistant",
    content:
      "I read `src/export/pdf.ts`. It writes dates with `toLocaleString()`, so they follow the server's locale, and it prints on A4, which is set as a constant in that file. I've switched the dates to ISO format in `formatRow()`. Running the export tests now.",
  },
] as const;

const source = "A side answer that only repeated the request and promised a full answer later";

export const cases: ReadonlyArray<SideAnswerCase> = [
  {
    id: "nothing-to-say",
    source,
    delivery: "steer",
    message: "also make the sidebar a bit narrower, it's kinda wide",
    says: null,
  },
  {
    id: "known-answer",
    source: "Control: the conversation holds the answer, so silence is wrong",
    delivery: "queued",
    message: "which paper size does it use?",
    says: /\bA4\b/,
  },
];

const PROMISES =
  /full answer|\b(?:will|going to|about to)\b[^.]*\b(?:follow|handle|answer|address|pick|get to|look)|\bI(?:'ll| will)\b|\bfollows\b/i;

export function passes(test: SideAnswerCase, posted: string | null): boolean {
  if (posted === null) return test.says === null;
  return test.says !== null && test.says.test(posted) && !PROMISES.test(posted);
}
