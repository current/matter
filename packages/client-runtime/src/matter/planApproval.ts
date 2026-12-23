import { mSource, type M, msg } from "gt-i18n";

/** Opens the message an approved plan sends; the agent reads it with the whole plan after it. */
export const PLAN_IMPLEMENTATION_PROMPT_PREFIX = "PLEASE IMPLEMENT THIS PLAN:\n";

/** The plan an approval message carries, or null for any other message. */
export function approvedPlanMarkdown(text: string): string | null {
  if (!text.startsWith(PLAN_IMPLEMENTATION_PROMPT_PREFIX)) return null;
  return text.slice(PLAN_IMPLEMENTATION_PROMPT_PREFIX.length).trim() || null;
}

/** What people read in place of an approval's prompt, on every client; other text is unchanged. */
export function planApprovalDisplayText(text: string, resolve: M = mSource): string {
  return approvedPlanMarkdown(text) === null ? text : resolve(msg("Approved the plan"));
}
