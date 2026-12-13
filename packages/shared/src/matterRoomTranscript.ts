import type { MatterBotRoom, MatterBotRoomMessage } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

type History = {
  readonly room: Pick<MatterBotRoom, "id" | "title" | "lastSeq">;
  readonly messages: readonly MatterBotRoomMessage[];
};

export function hasRoomTranscript(roomId: string, { room, messages }: History) {
  return (
    room.id === roomId &&
    messages.length > 0 &&
    messages.length === room.lastSeq &&
    messages.every((post, i) => post.roomId === roomId && post.seq === i + 1)
  );
}

function fileName(title: string) {
  const stem = title
    .normalize()
    .replace(/[^\p{L}\p{M}\p{N} _()-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  // Keep even four-byte characters whole and leave room for the suffix.
  return (Array.from(stem).slice(0, 55).join("").trimEnd() || "Matter") + " - conversation.md";
}

function singleLine(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

// GFM can autolink even backslash-escaped URLs. Keep these lines in literal spans
// with a delimiter longer than any backtick run in the original.
function literal(value: string) {
  if (/:\/\/|www\.|\S@\S|[`[\]<>\\]/i.test(value)) {
    let width = 1;
    for (const run of value.matchAll(/`+/g)) width = Math.max(width, run[0].length + 1);
    const fence = "`".repeat(width);
    return `${fence} ${value} ${fence}`;
  }
  return value
    .replace(/[*_#~|$&]/g, "\\$&")
    .replace(/^([ \t]*)([-+=])/, "$1\\$2")
    .replace(/^([ \t]*\d{1,9})([.)])/, "$1\\$2");
}

function attachmentName(name: string) {
  return singleLine(name.split(/[\\/]/).at(-1) ?? "");
}

export function matterRoomTranscript(
  roomId: string,
  detail: History,
  author: (speaker: string) => string,
  attachmentsLabel: string,
) {
  if (!hasRoomTranscript(roomId, detail)) return null;
  const blocks = ["# " + literal(singleLine(detail.room.title))];
  const earlier = new Map<string, string>();
  for (const post of detail.messages) {
    const at = Date.parse(post.createdAt);
    if (!Number.isFinite(at) || earlier.has(post.id)) return null;
    const time = DateTime.formatIso(DateTime.makeUnsafe(at)).slice(0, 19).replace("T", " ");
    const name = literal(singleLine(author(post.speaker)));
    blocks.push(`## ${name} · ${time} UTC`);
    const quote = post.parentId && earlier.get(post.parentId);
    if (quote) blocks.push("> " + quote);
    if (post.text)
      blocks.push(
        post.text
          .split(/\r\n?|\n/)
          .map(literal)
          .join("  \n"),
      );
    const files = post.attachments?.map((file) => attachmentName(file.name)).filter(Boolean) ?? [];
    if (files.length) {
      blocks.push(
        "**" + literal(singleLine(attachmentsLabel)) + "**",
        files.map((file) => "- " + literal(file)).join("\n"),
      );
    }
    const excerpt = singleLine(post.text) || files.join(", ");
    const short = excerpt.replace(/^(.{160}).+$/u, "$1…");
    earlier.set(post.id, `**${name}** · ${literal(short)}`);
  }
  return { name: fileName(detail.room.title), markdown: blocks.join("\n\n") + "\n" };
}
