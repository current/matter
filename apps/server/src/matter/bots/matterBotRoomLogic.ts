import type { MatterBot, MatterBotRoomMessage } from "@t3tools/contracts";

type Member = Pick<MatterBot, "id" | "handle" | "name">;

const MENTION = /(^|[^\w@./-])@([a-z0-9]+(?:-[a-z0-9]+)*)/gi;
const EVERYONE = new Set(["all", "everyone", "room"]);

/** Member ids a text @mentions, in member order; `all` when it names the whole room. */
function mentionsIn(text: string, members: readonly Member[]) {
  const handles = new Set<string>();
  let all = false;
  for (const match of text.matchAll(MENTION)) {
    const handle = match[2]!.toLowerCase();
    if (EVERYONE.has(handle)) all = true;
    else handles.add(handle);
  }
  return { all, ids: members.filter((m) => handles.has(m.handle)).map((m) => m.id) };
}

/**
 * The user's message reaches the members it mentions, or everyone when it mentions none, so
 * the bots decide who answers. A bot's message wakes only the members it mentions: a reply
 * that mentions nobody ends that branch of the conversation.
 */
export function recipientsFor(speaker: string, text: string, members: readonly Member[]) {
  const { all, ids } = mentionsIn(text, members);
  if (speaker === "user") return all || ids.length === 0 ? members.map((m) => m.id) : ids;
  return (all ? members.map((m) => m.id) : ids).filter((id) => id !== speaker);
}

/** A bot that has nothing to add answers `(pass)`, which the room does not post. */
export function isPass(text: string) {
  return /^\(?\s*pass\s*\)?\.?$/i.test(text.trim()) || text.trim() === "";
}

export interface RoomCaps {
  readonly used: number;
  readonly roundBase: number;
  readonly maxMessages: number;
  readonly maxRounds: number;
}
/**
 * Whether a message at `depth` may be delivered once more under the room's caps. The user's
 * message is depth 0, a bot's answer is its parent's depth + 1, so `depth - roundBase` counts
 * the bot-to-bot hops since the last human send or Continue.
 */
export function withinCaps(caps: RoomCaps, depth: number) {
  return caps.used < caps.maxMessages && depth - caps.roundBase < caps.maxRounds;
}

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

function speakerLabel(speaker: string, members: readonly Member[]) {
  if (speaker === "user") return "the user";
  const bot = members.find((m) => m.id === speaker);
  return bot ? `@${bot.handle}` : "a former member";
}

/** The text a member's main thread receives: what it missed since its last turn, newest last. */
export function deliveryText(input: {
  readonly roomId: string;
  readonly title: string;
  readonly self: Member;
  readonly members: readonly Member[];
  readonly messages: readonly Pick<MatterBotRoomMessage, "seq" | "speaker" | "text">[];
  readonly omitted: number;
}) {
  const roster = input.members
    .map((m) => `@${m.handle} (${m.name}${m.id === input.self.id ? ", you" : ""})`)
    .join(", ");
  let budget = 16000;
  const lines: string[] = [];
  for (const message of [...input.messages].reverse()) {
    const line = `[#${message.seq}] ${speakerLabel(message.speaker, input.members)}: ${clip(message.text, 4000)}`;
    if (lines.length > 0 && budget - line.length < 0) break;
    budget -= line.length;
    lines.unshift(line);
  }
  const skipped = input.omitted + input.messages.length - lines.length;
  return [
    `<matter_room id="${input.roomId}" title="${input.title.replace(/["\r\n]/g, " ")}">`,
    `Members: ${roster}, and the user.`,
    skipped > 0
      ? `${skipped} earlier message${skipped === 1 ? "" : "s"} omitted; matter_room_read has them.`
      : null,
    ...lines,
    "</matter_room>",
    `You are @${input.self.handle} in this group chat. Your reply to this turn is posted to the room as your message, so write it for the room. To hand work to a member, @mention their handle; only mentioned members are woken, so mention nobody when you are done. If you have nothing useful to add, reply exactly (pass).`,
  ]
    .filter((line) => line !== null)
    .join("\n");
}
