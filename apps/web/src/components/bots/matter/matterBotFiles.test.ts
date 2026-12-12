import {
  EnvironmentId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";
import { matterBotFiles } from "./matterBotFiles.logic";

const threadId = ThreadId.make("bot");
const other = ThreadId.make("parent");
const ref = { environmentId: EnvironmentId.make("remote"), threadId };

function row(
  position: number,
  item: Partial<OrchestrationV2ProjectedTurnItem["item"]>,
): OrchestrationV2ProjectedTurnItem {
  const id = TurnItemId.make("item-" + position);
  return {
    position,
    visibility: "local",
    sourceItemId: id,
    sourceThreadId: threadId,
    item: {
      id,
      threadId,
      status: "completed",
      updatedAt: DateTime.makeUnsafe(position * 1000),
      ...item,
    } as OrchestrationV2ProjectedTurnItem["item"],
  };
}

const upload = {
  type: "file",
  id: "upload",
  name: "report.pdf",
  sizeBytes: 300,
  mimeType: "application/pdf",
};

it("accepts only the bot's own visible files and pins remote media to its host", () => {
  const inherited = row(1, { type: "user_message", attachments: [upload] });
  const files = matterBotFiles(
    ref,
    [
      { ...inherited, visibility: "inherited", sourceThreadId: other },
      row(2, { type: "assistant_message", threadId: other, text: "[other](/tmp/other.zip)" }),
      row(3, {
        type: "command_execution",
        input: "cat /tmp/raw.txt",
        output: "[result](/tmp/output.png)",
      }),
      row(4, {
        type: "assistant_message",
        text: [
          "[web](https://example.org/report.pdf) [network](//example.org/file.jpg)",
          "[share](file://example.org/share/plan.png) [escape](%2e%2e/hidden.txt)",
          "[script](javascript:alert(1)) [inline](data:image/png;base64,AA)",
          "`[example](/tmp/example.txt)` /tmp/path.txt",
          "![image](</tmp/Final%20draft.png>)",
          "[notes][report] [saved](sandbox:/mnt/data/export.csv)",
          "[duplicate](file:///tmp/Final%20draft.png)",
          "",
          "[report]: ./out/notes%20v2.md",
          "[unused]: /tmp/unused.docx",
        ].join("\n"),
      }),
    ],
    "/repo",
    [],
  );
  expect(files).toMatchObject([
    {
      name: "Final draft.png",
      source: "linked",
      asset: {
        environmentId: ref.environmentId,
        resource: { _tag: "media-file", path: "/tmp/Final draft.png", threadId, hostOnly: true },
      },
    },
    {
      name: "notes v2.md",
      asset: {
        resource: { path: "/repo/out/notes v2.md", disposition: "attachment", hostOnly: true },
      },
    },
    {
      name: "export.csv",
      asset: { resource: { path: "/mnt/data/export.csv", threadId, hostOnly: true } },
    },
  ]);
});

it("keeps uploads and replies distinct from same-named workspace files, retiring moved and deleted paths", () => {
  const files = matterBotFiles(
    ref,
    [
      row(1, { type: "user_message", attachments: [upload] }),
      row(2, {
        type: "file_change",
        changes: [
          { operation: "add", path: "out/report.pdf" },
          { operation: "add", path: "draft.txt" },
          { operation: "update", path: "/tmp/unrelated.txt" },
        ],
      }),
      row(3, {
        type: "assistant_message",
        text: "[report](./out/report.pdf#L10) [old](draft.txt)",
        attachments: [{ ...upload, id: "reply" }],
      }),
      row(4, {
        type: "file_change",
        changes: [
          { operation: "delete", path: "draft.txt" },
          { operation: "move", oldPath: "out/report.pdf", path: "final/report.pdf" },
        ],
      }),
      row(5, { type: "file_change", status: "failed", fileName: "failed.txt" }),
    ],
    "/repo",
    [],
  );
  expect(files).toMatchObject([
    { name: "report.pdf", asset: { resource: { path: "/repo/final/report.pdf" } } },
    { name: "report.pdf", source: "attachment", asset: { attachmentId: "reply" } },
    { name: "report.pdf", source: "upload", asset: { attachmentId: "upload" } },
  ]);
});
