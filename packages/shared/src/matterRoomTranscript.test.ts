import type { MatterBotRoomMessage } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { parseMarkdownWithMath } from "./markdownMath.ts";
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
