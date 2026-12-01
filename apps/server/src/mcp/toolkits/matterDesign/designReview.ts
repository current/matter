import { CANVAS_VERDICT_MISSING } from "./guide.ts";

/** Write calls (design_put_frame, design_edit_layers) a chat may make between screenshots. */
export const WRITES_PER_REVIEW = 3;

const HTML_OPERATIONS = new Set(["insert_html", "replace_html"]);

/**
 * The refusal for a design_edit_layers batch that writes HTML more than once. One HTML write is
 * one visual group; splitting costs a call and lets the user watch each group land.
 */
export const groupLimitError = (operations: ReadonlyArray<{ readonly type: string }>) => {
  const count = operations.filter((operation) => HTML_OPERATIONS.has(operation.type)).length;
  return count > 1
    ? `Refused: one visual group per call, and this batch has ${count} insert_html/replace_html operations. Nothing was applied. Send each as its own design_edit_layers call, with design_screenshot after each section; set_text, set_styles, duplicate, move and delete can join any batch.`
    : undefined;
};

/** One visual group, as the guide sizes it (about 15 lines of HTML): a write past both bounds holds more than one. */
export const GROUP_MAX_ELEMENTS = 20;
export const GROUP_MAX_CHARS = 2000;

/** Elements an HTML write adds (an inline SVG counts as one) and its length without SVG insides. */
export const htmlGroupSize = (html: string) => {
  const flat = html.replace(/<svg\b[\s\S]*?<\/svg>/gi, "<svg></svg>");
  return {
    elements: (flat.match(/<[a-zA-Z]/g) ?? []).length,
    chars: flat.replace(/\s+/g, " ").trim().length,
  };
};

const MARGIN = /(?:^|[\s;"'])margin(?:-[a-z-]+)?\s*:\s*([^;"']*)/gi;
const ZERO = /^-?0(?:\.0+)?(?:px|em|rem|%)?$/i;

/** What a write's HTML does that the guide's layout rules forbid, as short labels. */
export const layoutSlips = (htmls: ReadonlyArray<string>) => {
  const slips = new Set<string>();
  for (const html of htmls) {
    for (const match of html.matchAll(MARGIN)) {
      const value = (match[1] ?? "").replace(/!important/i, "").trim();
      if (value.split(/\s+/).some((part) => part !== "" && !ZERO.test(part)))
        slips.add(`margin: ${value}`);
    }
    if (/display\s*:\s*(?:inline-)?grid|grid-template/i.test(html)) slips.add("grid");
    if (/<(?:table|thead|tbody|tr|td|th)\b|display\s*:\s*(?:inline-)?table/i.test(html))
      slips.add("a table");
  }
  return [...slips];
};

/**
 * Per-chat review state behind what a write says: the refusal of a write while a screenshot is
 * due, a notice for a screenshot that got no verdict, an oversized group or layout the guide rules
 * out, and the next step. Kept in memory; the oldest chats are forgotten past `maxChats`.
 */
export function makeDesignReviewTracker(maxChats = 1000) {
  type State = { writes: number; awaitingVerdict: boolean };
  const chats = new Map<string, State>();
  const stateOf = (threadId: string): State => {
    const state = chats.get(threadId) ?? { writes: 0, awaitingVerdict: false };
    chats.delete(threadId);
    chats.set(threadId, state);
    if (chats.size > maxChats) chats.delete(chats.keys().next().value!);
    return state;
  };
  return {
    sessionEnded(threadId: string) {
      chats.delete(threadId);
    },
    screenshotTaken(threadId: string) {
      Object.assign(stateOf(threadId), { writes: 0, awaitingVerdict: true });
    },
    /**
     * Counts a write call, refused ones included, and returns its refusal while a screenshot is
     * due. Only `canReview` (a window can render one) enforces it; otherwise the count just grows.
     */
    writeCalled(threadId: string, canReview: boolean) {
      const state = stateOf(threadId);
      state.writes += 1;
      return canReview && state.writes > WRITES_PER_REVIEW
        ? `Refused, nothing applied: review due. ${WRITES_PER_REVIEW} writes since your last design_screenshot. Take it, judge it against the guide's checkpoints, then resend this write with the verdict.`
        : undefined;
    },
    /** Settles a write that landed: what its result says first (`notice`) and last (`next`). */
    writeLanded(threadId: string, verdict: string | undefined, htmls: ReadonlyArray<string>) {
      const state = stateOf(threadId);
      const notices: Array<string> = [];
      if (state.awaitingVerdict && !verdict?.trim()) notices.push(CANVAS_VERDICT_MISSING);
      state.awaitingVerdict = false;
      const largest = Math.max(
        0,
        ...htmls
          .map(htmlGroupSize)
          .filter((size) => size.elements > GROUP_MAX_ELEMENTS && size.chars > GROUP_MAX_CHARS)
          .map((size) => size.elements),
      );
      if (largest > 0)
        notices.push(
          `Group size: this write added ${largest} elements, more than one visual group. Keep each next write to ${GROUP_MAX_ELEMENTS} elements at most: a section's heading, then its rows in the next calls.`,
        );
      const slips = layoutSlips(htmls);
      if (slips.length > 0)
        notices.push(
          `Layout: this write uses ${slips.join(", ")}. Restyle it: inset with the parent's padding, space siblings with gap, lay out with flex (margin:0 resets are fine).`,
        );
      const left = WRITES_PER_REVIEW - state.writes;
      const added = htmls.reduce((sum, html) => sum + htmlGroupSize(html).elements, 0);
      // The size of what just landed calibrates the next write.
      const unit = `${htmls.length > 0 ? `That write added ${added} elements. ` : ""}Each call carries one visual group (a heading block, a row or two, a button group): a single insert_html or replace_html of at most ${GROUP_MAX_ELEMENTS} elements.`;
      const next =
        left > 0
          ? `${unit} design_screenshot after at most ${left} more write${left === 1 ? "" : "s"}.`
          : `design_screenshot next: a write before it is refused. ${unit}`;
      return { ...(notices.length > 0 ? { notice: notices.join(" ") } : {}), next };
    },
  };
}
