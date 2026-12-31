import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId, matterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import { expect, it } from "vite-plus/test";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { matchesPdfChat, pdfAttachmentMessage } from "./ThreadTimelinePdf.logic";

it("limits the active bot route to Main or the selected private topic", () => {
  const main = matterBotMainThreadId("scout");
  const topic = matterBotTopicThreadId("924803bb-57a6-43fd-95e9-da24aa551fe7");
  const reserved = ThreadId.make("matter-topic-routine-history");
  expect(matchesPdfChat(main, "scout", undefined)).toBe(true);
  expect(matchesPdfChat(topic, "scout", topic)).toBe(true);
  expect(matchesPdfChat(main, "other", undefined)).toBe(false);
  expect(matchesPdfChat(topic, "scout", undefined)).toBe(false);
  expect(matchesPdfChat(reserved, "scout", reserved)).toBe(false);
});

it("requires an original PDF on the same visible message or final answer", () => {
  const { threadId, visibleTurnItems } = makeStreamingTimelineFixture();
  const user = visibleTurnItems[0]!;
  if (user.item.type !== "user_message") throw new Error("Missing fixture message");
  const file = {
    type: "file",
    id: "upload",
    name: "report.pdf",
    mimeType: "application/octet-stream",
    sizeBytes: 300,
  } as const;
  const item = { ...user.item, attachments: [file] };
  const row = { ...user, item };
  expect(pdfAttachmentMessage(threadId, row, file)).toBe(item.messageId);
  expect(pdfAttachmentMessage(threadId, undefined, file)).toBeNull();
  expect(pdfAttachmentMessage(threadId, { ...row, visibility: "inherited" }, file)).toBeNull();
  expect(
    pdfAttachmentMessage(threadId, { ...row, item: { ...item, status: "pending" } }, file),
  ).toBeNull();
  expect(pdfAttachmentMessage(threadId, row, { ...file, name: "other.pdf" })).toBeNull();
  expect(pdfAttachmentMessage(threadId, row, { ...file, previewUrl: "blob:local" })).toBeNull();
  const assistant = visibleTurnItems[2]!;
  if (assistant.item.type !== "assistant_message") throw new Error("Missing fixture answer");
  const answer = { ...assistant.item, attachments: [file] };
  const reply = { ...assistant, item: answer };
  expect(pdfAttachmentMessage(threadId, reply, file)).toBe(answer.messageId);
  const alone = { ...answer, delivery: "async" as const, text: "" };
  expect(pdfAttachmentMessage(threadId, { ...reply, item: alone }, file)).toBe(answer.messageId);
  for (const invalid of [
    { ...answer, delivery: "async" as const },
    { ...answer, streaming: true },
    { ...answer, attachments: [file, file] },
  ]) {
    expect(pdfAttachmentMessage(threadId, { ...reply, item: invalid }, file)).toBeNull();
  }
  const paste = { ...file, source: { _tag: "pasted-text" as const } };
  expect(
    pdfAttachmentMessage(threadId, { ...row, item: { ...item, attachments: [paste] } }, file),
  ).toBeNull();
});
