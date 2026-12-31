import {
  CheckpointId,
  CheckpointScopeId,
  EnvironmentId,
  MessageId,
  NodeId,
  RunId,
  ScheduledTaskId,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2CheckpointScope,
  OrchestrationV2ProjectedTurnItem,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import {
  botArtifactReferences,
  botConversationArtifacts,
  botConversationFiles,
} from "./botConversationFiles";

const threadId = ThreadId.make("main");
const other = ThreadId.make("other");
const environmentId = EnvironmentId.make("remote");
const thread = { threadId, environmentId };
const at = DateTime.makeUnsafe("2026-12-12T10:00:00Z");
const base = {
  id: TurnItemId.make("item"),
  threadId,
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal: 1,
  status: "completed" as const,
  title: null,
  startedAt: at,
  completedAt: at,
  updatedAt: at,
};

function row(item: OrchestrationV2TurnItem): OrchestrationV2ProjectedTurnItem {
  return {
    position: item.ordinal,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  };
}

const attachment = {
  type: "file",
  id: "upload",
  name: "report.pdf",
  mimeType: "application/pdf",
  sizeBytes: 50,
} as const;
const reply = {
  ...base,
  type: "assistant_message",
  messageId: MessageId.make("message"),
  streaming: false,
  text: "[report](report.pdf)",
} as const;

it("keeps captured bytes distinct from same-named host files and rejects unrelated activity", () => {
  const hidden = row({
    ...reply,
    text: "[other](other.pdf)",
    attachments: [{ ...attachment, id: "hidden" }],
    deferredWork: { cursor: "more", itemCount: 2, lastOrdinal: 3 },
  });
  const { files, workAnchorId } = botConversationFiles(
    thread,
    [
      row({
        ...base,
        type: "user_message",
        messageId: MessageId.make("prompt"),
        createdBy: "user",
        creationSource: "mobile",
        inputIntent: "turn_start",
        text: "[user](private.pdf)",
        attachments: [attachment],
      }),
      row({
        ...base,
        type: "user_message",
        messageId: MessageId.make("morning"),
        scheduledTaskId: ScheduledTaskId.make("morning"),
        createdBy: "user",
        creationSource: "mobile",
        inputIntent: "turn_start",
        text: "Run my morning brief",
        attachments: [{ ...attachment, id: "pinned" }],
      }),
      row({
        ...base,
        type: "user_input_request",
        requestId: RuntimeRequestId.make("question"),
        questions: [],
        questionAnswer: {
          requestId: "question",
          answers: {},
          attachmentsByQuestionId: { q: [{ ...attachment, id: "answer" }] },
        },
      }),
      row({ ...reply, attachments: [{ ...attachment, id: "bot" }] }),
      { ...hidden, visibility: "inherited" },
      { ...hidden, sourceThreadId: other },
      row({ ...reply, threadId: other, text: "[foreign](foreign.pdf)" }),
      row({ ...reply, streaming: true, text: "[unfinished](draft.pdf)" }),
      row({ ...base, type: "command_execution", input: "build", output: "[log](output.pdf)" }),
    ],
    "/repo",
    [],
  );
  expect(workAnchorId).toBeUndefined();
  expect(files.map((file) => [file.key, file.source, file.environmentId])).toEqual([
    ["attachment:upload", "upload", environmentId],
    ["attachment:pinned", "routine", environmentId],
    ["attachment:answer", "upload", environmentId],
    ["attachment:bot", "attachment", environmentId],
    ["path:/repo/report.pdf", "linked", environmentId],
  ]);
});

it("only offers local Markdown destinations as downloads on the bot's host", () => {
  const text = [
    "[export][final] ![plot](plots/result%201.png) [again](plots/result%201.png#L2)",
    "[web](https://example.com/file.pdf) [share](//server/path.pdf) [unc](file://server/path.pdf)",
    "[outside](../outside.pdf) [encoded](%2E%2E/other.pdf) [dir](src/) [bad](file:relative.pdf)",
    "`[inline](inline.pdf)`",
    "```",
    "[sample](sample.pdf)",
    "```",
    "",
    "[final]: file:///tmp/exports/final.pdf",
    "[unused]: ./unused.pdf",
  ].join("\n");
  const { files } = botConversationFiles(thread, [row({ ...reply, text })], "/repo", []);
  expect(files.map((file) => file.resource)).toEqual(
    ["/tmp/exports/final.pdf", "/repo/plots/result 1.png"].map((path) => ({
      _tag: "media-file",
      path,
      threadId,
      hostOnly: true,
      disposition: "attachment",
    })),
  );
});

it("tracks completed edits and root checkpoints without reviving removed or unrelated files", () => {
  const root: OrchestrationV2CheckpointScope = {
    id: CheckpointScopeId.make("root"),
    threadId,
    runId: null,
    nodeId: NodeId.make("node"),
    parentScopeId: null,
    providerThreadId: null,
    kind: "root_run",
    ordinalWithinParent: 0,
    advancesAppRunCount: true,
    cwd: "/repo/src",
    createdAt: at,
  };
  const child = { ...root, kind: "subagent", id: CheckpointScopeId.make("child") } as const;
  const foreign = { ...root, threadId: other, id: CheckpointScopeId.make("foreign") };
  const change = { ...base, type: "file_change", fileName: "skipped.ts" } as const;
  const checkpoint = {
    ...base,
    type: "checkpoint",
    checkpointId: CheckpointId.make("checkpoint"),
  } as const;
  const modified = { path: "other.ts", additions: 2, deletions: 0, kind: "modified" };
  const { files } = botConversationFiles(
    thread,
    [
      row({
        ...change,
        changes: [
          { operation: "create", path: "report.pdf" },
          { operation: "edit", path: "old.ts" },
          { operation: "rename", oldPath: "old.ts", path: "new.ts" },
          { operation: "add", path: "tmp.ts" },
          { operation: "delete", path: "tmp.ts" },
          { operation: "write", path: "/repo-other/debug.log" },
          { operation: "write", path: ".git/config" },
          { operation: "edit", path: "node_modules/a.js" },
          { operation: "edit", path: "../escape.ts" },
        ],
      }),
      row(reply),
      row({ ...change, toolNonExecutionKind: "denied" }),
      row({ ...change, status: "failed" }),
      row({ ...checkpoint, scopeId: child.id, files: [modified] }),
      row({ ...checkpoint, scopeId: foreign.id, files: [modified] }),
      row({
        ...checkpoint,
        scopeId: root.id,
        files: [
          { ...modified, path: "source.ts" },
          { ...modified, path: "/repo/tmp.ts", additions: 0, deletions: 1 },
        ],
      }),
    ],
    "/repo",
    [root, child, foreign],
  );
  expect(files.map((file) => [file.location, file.source])).toEqual([
    ["report.pdf", "created"],
    ["new.ts", "changed"],
    ["src/source.ts", "changed"],
  ]);
});

it("links only the saved versions evidenced by this chat’s own completed replies", () => {
  const first = RunId.make("first");
  const second = RunId.make("second");
  const active = RunId.make("active");
  const streaming = RunId.make("streaming");
  const foreign = RunId.make("foreign");
  const { replies } = botConversationFiles(
    thread,
    [
      row({ ...reply, runId: first, messageId: MessageId.make("progress") }),
      row({ ...reply, runId: first, messageId: MessageId.make("final") }),
      row({ ...reply, runId: second, messageId: MessageId.make("updated") }),
      row({ ...reply, runId: second, text: " " }),
      row({ ...reply, runId: active }),
      row({ ...reply, runId: streaming }),
      row({ ...reply, runId: streaming, streaming: true }),
      { ...row({ ...reply, runId: foreign }), visibility: "inherited" },
      { ...row({ ...reply, runId: foreign }), sourceThreadId: other },
      row({ ...reply, runId: foreign, threadId: other }),
    ],
    undefined,
    [],
    active,
  );
  const artifact = {
    id: "saved",
    botId: "bot",
    kind: "react",
    title: "Private current title",
    version: 8,
    createdAt: "",
    updatedAt: "",
    turns: [first, second, active, streaming, foreign].map((runId, index) => ({
      runId,
      version: index + 1,
      title: "Title " + runId,
      excerpt: "Private excerpt",
    })),
  } as const;
  const references = botArtifactReferences("bot", [
    artifact,
    { ...artifact, id: "unrelated", botId: "other" },
    { ...artifact, id: "unlinked", turns: [] },
  ]);
  expect(JSON.stringify(references)).not.toContain("Private");
  const revisions = botConversationArtifacts(replies, references);
  expect(
    revisions.map(({ key, name, version, messageId }) => [key, name, version, messageId]),
  ).toEqual([
    ["artifact:saved:1", "Title first", 1, "final"],
    ["artifact:saved:2", "Title second", 2, "updated"],
  ]);
});
