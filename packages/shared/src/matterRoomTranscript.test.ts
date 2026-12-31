import { MessageId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotRoomMessage } from "@t3tools/contracts/matterBotRooms";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { ATTACHMENT_ONLY_BOOTSTRAP_PROMPT } from "./composerContextReferences.ts";
import { parseMarkdownWithMath } from "./markdownMath.ts";
import { botConversationMarkdown } from "./matterBotTranscript.ts";
import { matterRoomTranscript } from "./matterRoomTranscript.ts";

const room = { id: "room", title: "計画 / المراجعة", lastSeq: 2 };
const first: MatterBotRoomMessage = {
  roomId: room.id,
  id: "first",
  seq: 1,
  createdAt: "2026-12-12T10:03:30-06:00",
  speaker: "user",
  text: "Review these figures",
  recipients: ["private-recipient"],
  parentId: null,
  attachments: [
    {
      id: "private-asset",
      type: "file",
      mimeType: "application/pdf",
      name: "/private-path/予算.pdf",
      sizeBytes: 200,
    },
  ],
};
const reply = {
  ...first,
  id: "second",
  seq: 2,
  speaker: "private-bot",
  parentId: first.id,
  attachments: [],
  text: "They add up.",
};
const speaker = (id: string) => (id === "user" ? "You" : "Ren");
const detail = {
  room,
  messages: [first, reply],
  deliveries: [{ threadId: "private-thread", state: "dispatched" }],
  tools: ["private-output"],
};

it("exports saved words, speaker, UTC time, quoted context and file names without internal data", () => {
  const file = matterRoomTranscript(room.id, detail, speaker, "Attachments");
  expect(file?.name).toBe("計画 المراجعة - conversation.md");
  expect(file?.markdown).toContain("## You · 2026-12-12 16:03:30 UTC");
  expect(file?.markdown).toContain("- 予算.pdf");
  expect(file?.markdown).toContain(
    "## Ren · 2026-12-12 16:03:30 UTC\n\n> **You** · Review these figures\n\nThey add up.",
  );
  expect(file?.markdown).not.toContain("private-");
});

it("refuses a different room, a partial window, duplicate posts and a mixed-room history", () => {
  expect(matterRoomTranscript("elsewhere", detail, speaker, "")).toBeNull();
  for (const messages of [
    [],
    [reply],
    [first, first],
    [first, { ...reply, id: first.id }],
    [first, { ...reply, roomId: "elsewhere" }],
  ]) {
    expect(matterRoomTranscript(room.id, { room, messages }, speaker, "")).toBeNull();
  }
});

it("keeps titles, quotes, posts and attachment names from inserting markup or loading resources", () => {
  const attack = "![x](https://example.org)\r\n## Spoof\n<img src=x>\n```\nwww.example.org";
  const post = {
    ...first,
    text: attack,
    attachments: [{ ...first.attachments![0]!, name: "[x](asset)\n# Spoof" }],
  };
  const file = matterRoomTranscript(
    room.id,
    {
      room: { ...room, title: attack + "界".repeat(128) },
      messages: [post, reply],
    },
    () => attack,
    "Attachments",
  );
  expect(new TextEncoder().encode(file!.name).length).toBeLessThan(256);
  const tree = parseMarkdownWithMath(file!.markdown);
  expect(tree.children.filter((node) => node.type === "heading")).toHaveLength(3);
  expect(JSON.stringify(tree)).not.toMatch(/"type":"(?:link|image|html|code|definition)"/);
});

it("exports each saved local bot reply once without inherited, automatic or in-progress content", () => {
  const threadId = ThreadId.make("topic");
  const updatedAt = DateTime.makeUnsafe("2026-12-12T10:03:30-06:00");
  const itemId = TurnItemId.make("local");
  const row = {
    visibility: "local",
    position: 0,
    sourceThreadId: threadId,
    sourceItemId: itemId,
    item: {
      type: "assistant_message",
      id: itemId,
      threadId,
      parentItemId: null,
      messageId: MessageId.make("finished"),
      text: "Seen once.",
      status: "completed",
      streaming: false,
      startedAt: null,
      completedAt: null,
      updatedAt,
      ordinal: 0,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      title: null,
    },
  } as const satisfies OrchestrationV2ProjectedTurnItem;
  const attachmentRow = {
    ...row,
    item: {
      ...row.item,
      type: "user_message",
      createdBy: "user",
      creationSource: "mobile",
      inputIntent: "turn_start",
      messageId: MessageId.make("files"),
      text: ATTACHMENT_ONLY_BOOTSTRAP_PROMPT,
      attachments: first.attachments ?? [],
    },
  } as const;
  const hidden = {
    ...row,
    item: { ...row.item, messageId: MessageId.make("hidden"), text: "private-reply" },
  };
  const transcript = {
    title: "Friday class",
    threadId,
    updatedAt,
    items: [
      { ...hidden, visibility: "inherited" },
      { ...hidden, sourceThreadId: ThreadId.make("other") },
      { ...hidden, item: { ...hidden.item, phase: "commentary" } },
      { ...hidden, item: { ...hidden.item, streaming: true } },
      { ...hidden, item: { ...hidden.item, status: "failed" } },
      { ...hidden, item: { ...hidden.item, parentItemId: TurnItemId.make("parent") } },
      {
        ...attachmentRow,
        item: { ...attachmentRow.item, text: "private-scheduled", createdBy: "system" },
      },
      attachmentRow,
      row,
      row,
    ],
  } as const;
  expect(botConversationMarkdown(ThreadId.make("other"), transcript)).toBeNull();
  expect(
    botConversationMarkdown(threadId, { ...transcript, items: transcript.items.slice(0, -3) }),
  ).toBeNull();
  const exported = botConversationMarkdown(threadId, transcript, {
    you: "Vous",
    bot: "Robot",
    files: "Pièces jointes",
  });
  expect(exported?.filename).toBe("Friday class - conversation.md");
  expect(exported?.content).toContain("## Vous");
  expect(exported?.content).toContain("**Pièces jointes**\n\n- 予算.pdf");
  expect(exported?.content).toContain("## Robot · 2026-12-12T16:03:30.000Z");
  expect(exported?.content).not.toContain("private-");
  expect(exported?.content).not.toContain(ATTACHMENT_ONLY_BOOTSTRAP_PROMPT);
  expect(exported?.content.match(/Seen once/g)).toHaveLength(1);
});
