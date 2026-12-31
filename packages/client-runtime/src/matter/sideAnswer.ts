import type { MessageId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

/** Claude's quick reply to a message sent while it was busy, posted beside the running turn. */
export interface MatterSideAnswer {
  /** The message it answers. */
  readonly messageId: MessageId;
  /** The opening of that message, for a place where the two can't be shown together. */
  readonly quote: string;
}

const NATIVE_ITEM = ":native-item:";
const SIDE_ANSWER = encodeURIComponent("side-answer:");
/** The server's own heading, which clients from before the pairing still show. */
const HEADING =
  /^\*\*Side answer\*\* to "(.*)"(?: while the run continues|\. Your message is queued\.)\s*/;

type SideAnswerItem = Pick<OrchestrationV2TurnItem, "id" | "type">;

/** The message a side answer belongs to, which its item id carries; null for any other item. */
export function sideAnswerMessageId(item: SideAnswerItem): MessageId | null {
  if (item.type !== "assistant_message") return null;
  const at = item.id.lastIndexOf(NATIVE_ITEM);
  if (at < 0) return null;
  const native = item.id.slice(at + NATIVE_ITEM.length);
  if (!native.startsWith(SIDE_ANSWER)) return null;
  try {
    return decodeURIComponent(native.slice(SIDE_ANSWER.length)) as MessageId;
  } catch {
    return null;
  }
}

/** A side answer with its heading taken off the text, so copies, replies and reading aloud are clean. */
export function readSideAnswer(
  item: SideAnswerItem & { readonly text?: string },
): { readonly sideAnswer: MatterSideAnswer; readonly text: string } | null {
  const messageId = sideAnswerMessageId(item);
  if (messageId === null) return null;
  const text = item.text ?? "";
  const heading = HEADING.exec(text);
  return {
    sideAnswer: { messageId, quote: heading?.[1] ?? "" },
    text: heading ? text.slice(heading[0].length) : text,
  };
}

export interface TakenSideAnswers<T> {
  /** Everything else, in order: the array passed in when nothing was taken. */
  readonly rest: ReadonlyArray<T>;
  readonly answers: ReadonlyMap<MessageId, ReadonlyArray<T>>;
}

/**
 * Takes out each side answer whose message is in the list, so it never splits a run's steps or
 * counts as the run's reply. One whose message isn't loaded keeps its own place.
 */
export function takeSideAnswers<T>(
  list: ReadonlyArray<T>,
  answeredBy: (entry: T) => MessageId | null,
  messageOf: (entry: T) => MessageId | null,
): TakenSideAnswers<T> {
  const answers = new Map<MessageId, T[]>();
  if (!list.some((entry) => answeredBy(entry) !== null)) return { rest: list, answers };
  const messages = new Set(list.map(messageOf));
  const rest = list.filter((entry) => {
    const messageId = answeredBy(entry);
    if (messageId === null || !messages.has(messageId)) return true;
    const own = answers.get(messageId);
    if (own) own.push(entry);
    else answers.set(messageId, [entry]);
    return false;
  });
  return answers.size === 0 ? { rest: list, answers } : { rest, answers };
}

/** Puts each answer directly under its message; a message that is folded away keeps its answer too. */
export function placeSideAnswers<Row, Answer>(
  rows: ReadonlyArray<Row>,
  answers: ReadonlyMap<MessageId, ReadonlyArray<Answer>>,
  messageOf: (row: Row) => MessageId | null,
  rowOf: (answer: Answer) => Row,
): ReadonlyArray<Row> {
  if (answers.size === 0) return rows;
  return rows.flatMap((row) => {
    const messageId = messageOf(row);
    const own = messageId === null ? undefined : answers.get(messageId);
    return own ? [row, ...own.map(rowOf)] : [row];
  });
}
