import type { MatterBotRoom, MatterBotRoomMessage } from "@t3tools/contracts/matterBotRooms";
import * as DateTime from "effect/DateTime";

import {
  attachmentName,
  fileName,
  literal,
  messageBody,
  singleLine,
} from "./matterTranscriptText.ts";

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
    const files = post.attachments?.map((file) => attachmentName(file.name)).filter(Boolean) ?? [];
    blocks.push(...messageBody(post.text, files, attachmentsLabel));
    const excerpt = singleLine(post.text) || files.join(", ");
    const short = excerpt.replace(/^(.{160}).+$/u, "$1…");
    earlier.set(post.id, `**${name}** · ${literal(short)}`);
  }
  return { name: fileName(detail.room.title), markdown: blocks.join("\n\n") + "\n" };
}
