/**
 * An agent chat's rhythm in points, for its rows, their estimates and the send anchor alike. The
 * order and proportions are the Mac's (`matterTimelineGap.matter.ts`, chat-messages.css); where its
 * scaled number and iOS's differ, iOS's stands. Bot chats keep Messages' own spacing.
 */

/** What a row reads as: a sent bubble, an agent's words, a line of work, or a card. */
export type ChatRowShape = "sent" | "reply" | "activity" | "block";

/** Clear space between one row and the next, bubble edge or text to the same below. */
export const CHAT_GAP: Record<ChatRowShape, Record<ChatRowShape, number>> = {
  sent: { sent: 12, reply: 16, activity: 16, block: 16 },
  reply: { sent: 28, reply: 20, activity: 16, block: 16 },
  activity: { sent: 24, reply: 16, activity: 16, block: 16 },
  block: { sent: 20, reply: 16, activity: 16, block: 12 },
};

/** Bubbles sent one after another. */
export const CHAT_BUBBLE_GAP = 4;

/** A line of work: 20pt words in a 36pt row, its touch area grown to 44pt. */
export const CHAT_ACTIVITY = { height: 36, pad: 8, slop: { top: 4, bottom: 4 } } as const;

/** What every row keeps clear under it whatever follows, so its height never waits on the next. */
export const CHAT_ROW_FOOT: Record<ChatRowShape, number> = {
  sent: CHAT_BUBBLE_GAP,
  reply: 8,
  activity: 0,
  block: 8,
};

/** The padding above a row that makes up its gap; a chat's first row stands as after a reply. */
export function chatRowLead(
  above: ChatRowShape | null,
  shape: ChatRowShape,
  joinsPrevious = false,
): number {
  if (joinsPrevious) return 0;
  const from = above ?? "reply";
  const clear = CHAT_ROW_FOOT[from] + (from === "activity" ? CHAT_ACTIVITY.pad : 0);
  const own = shape === "activity" ? CHAT_ACTIVITY.pad : 0;
  return Math.max(0, CHAT_GAP[from][shape] - clear - own);
}

/** A reply's text: iOS's Body, with Title 2, Title 3 and Headline for headings. */
export const CHAT_PROSE = {
  fontSize: 17,
  lineHeight: 22,
  headingSizes: [22, 20, 17, 17, 17, 17],
  paragraph: 10,
  headingAbove: 18,
  headingBelow: 4,
  listItem: 6,
  /** Where a bullet stands, and how far past it the words start. */
  bullet: 10,
  bulletGap: 12,
  /** Around a code block, a table or a quote; the paragraph above adds its own gap. */
  blockAbove: 2,
  blockBelow: 12,
} as const;
