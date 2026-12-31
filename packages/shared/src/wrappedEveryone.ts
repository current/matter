/** The year Wrapped covers, in UTC. The year ends here in every Wrapped. */
export const WRAPPED_YEAR = 2026;
export const WRAPPED_FROM = "2026-01-01T00:00:00.000Z";
export const WRAPPED_UNTIL = "2026-12-22T00:00:00.000Z";
/** Agent runs and the numbers behind a title cover the last 30 days, which is what machines send. */
export const COMPARED_FROM = "2026-11-22T00:00:00.000Z";

/**
 * Facts about models that are the same for everyone. Upstream also ships how T3 Code's users rank
 * here. Those numbers say nothing about people who use Matter, so none of them belong in this file.
 */
export const EVERYONE: {
  /** The UTC hour each model came out, by manifest slug. */
  readonly launched: Readonly<Record<string, string>>;
} = {
  launched: {
    "claude-opus-5-5": "2026-09-22T16",
    "gpt-6-sol": "2026-09-22T18",
    "gpt-6-luna": "2026-09-22T18",
    "claude-sonnet-5-5": "2026-09-28T19",
    "gpt-6.1-sol": "2026-09-29T17",
    "claude-haiku-5-5": "2026-10-07T18",
    "gpt-6.1-terra": "2026-10-26T18",
    "claude-fable-5-2": "2026-11-09T19",
    "gemini-4-carbon": "2026-11-10T19",
    "gpt-6.2-sol": "2026-11-17T18",
    "gpt-6.2-astra": "2026-11-17T18",
    "gemini-4-neon": "2026-11-18T23",
    "gpt-6.3-astra": "2026-12-11T19",
    "claude-sonnet-5-6": "2026-12-21T19",
    "claude-opus-5-6": "2026-12-21T19",
  },
};
