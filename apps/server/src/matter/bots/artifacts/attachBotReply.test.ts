import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderThreadId,
  RunAttemptId,
  RunId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { type ChatAttachment, ChatAttachmentId } from "@t3tools/contracts/chatAttachment";
import { type MatterBot, matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2Run } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Sessions from "@t3tools/provider-core/server/McpProviderSessions";
import { findTerminalTurnFoldAssistantIndex } from "@t3tools/shared/turnFoldReplies";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Ref from "effect/Ref";
import type * as McpSchema from "effect/ai/McpSchema";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as UploadOwners from "../../../assets/PendingUploadOwners.ts";
import { createPendingAttachmentId, resolveAttachmentPath } from "../../../attachmentStore.ts";
import * as Config from "../../../config.ts";
import { McpClientInput } from "../../../mcp/McpClientInput.ts";
import * as Invocation from "../../../mcp/McpInvocationContext.ts";
import { deliverReplyFile } from "../../../mcp/toolkits/matterBots/replyFile.ts";
import * as Threads from "../../../orchestration-v2/ThreadManagementService.ts";
import { PreviewBrowser } from "../../../preview/PreviewBrowser.ts";
import { DocumentText } from "../../../provider/DocumentText.ts";
import { MatterBotService } from "../MatterBotService.ts";
import { MatterBotArtifacts } from "./MatterBotArtifacts.ts";
import * as EventSink from "../../../orchestration-v2/EventSink.ts";
import * as EventStore from "../../../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../../../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../../../persistence/Sqlite.ts";
import { attachBotReply } from "./attachBotReply.ts";

const layer = EventSink.layer.pipe(
  Layer.provideMerge([ProjectionStore.layer, EventStore.layer, IdAllocator.layer]),
  Layer.provideMerge([Sqlite.layerMemory, NodeCrypto.layerDigest, NodeCrypto.layerSecureRandom]),
);
const attachment: ChatAttachment = {
  type: "file",
  id: "bot-report",
  name: "report.pdf",
  mimeType: "application/pdf",
  sizeBytes: 1234,
};

const botId = "c15736c4-98bd-4207-a41e-690d812db297";
const setup = Effect.fn("setup")(function* (status: "running" | "waiting" = "running") {
  const ids = yield* IdAllocator.IdAllocatorV2;
  const sink = yield* EventSink.EventSinkV2;
  const store = yield* ProjectionStore.ProjectionStoreV2;
  const now = yield* DateTime.now;
  const threadId = matterBotMainThreadId(botId);
  const runId = RunId.make("run:bot");
  const providerInstanceId = ProviderInstanceId.make("codex");
  const modelSelection = { instanceId: providerInstanceId, model: "test" };
  const event = { threadId, occurredAt: now };
  const item = {
    threadId,
    runId,
    nodeId: NodeId.make("node:bot"),
    providerThreadId: ProviderThreadId.make("provider-thread:bot"),
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status: "completed" as const,
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
  };
  yield* sink.write({
    events: [
      {
        ...event,
        id: yield* ids.allocate.event({ threadId }),
        type: "thread.created",
        payload: {
          id: threadId,
          projectId: ProjectId.make("project:bot"),
          title: "Bot",
          providerInstanceId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: item.providerThreadId,
          lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
          forkedFrom: null,
          createdBy: "user",
          creationSource: "web",
          createdAt: now,
          updatedAt: now,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        },
      },
      {
        ...event,
        id: yield* ids.allocate.event({ threadId }),
        type: "run.created",
        runId,
        payload: {
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId,
          modelSelection,
          providerThreadId: item.providerThreadId,
          userMessageId: MessageId.make("message:prompt"),
          rootNodeId: item.nodeId,
          activeAttemptId: RunAttemptId.make("attempt:first"),
          status,
          requestedAt: now,
          startedAt: now,
          completedAt: null,
          checkpointId: null,
          contextHandoffId: null,
        },
      },
    ],
  });
  const run = (yield* store.getThreadRecords(threadId, ["runs"])).runs[0]!;
  const read = store.getThreadRecords(threadId, ["runs", "messages", "turnItems"]);
  return { run, read, ids, store, sink, event, item, threadId, runId };
});

it.effect.each(["running", "waiting"] as const)(
  "retains files in both projections without replacing the %s run's answer",
  (status) =>
    Effect.gen(function* () {
      const { run, read, ids, store, sink, event, item, threadId, runId } = yield* setup(status);
      const answer = {
        threadId,
        runId,
        nodeId: item.nodeId,
        text: "The report is ready.",
        streaming: false,
        updatedAt: event.occurredAt,
      };
      const answerId = MessageId.make("message:answer");
      yield* sink.write({
        events: [
          {
            ...event,
            id: yield* ids.allocate.event({ threadId }),
            type: "message.updated",
            runId,
            payload: {
              ...answer,
              id: answerId,
              role: "assistant",
              createdBy: "agent",
              creationSource: "server",
              attachments: [],
              createdAt: event.occurredAt,
            },
          },
          {
            ...event,
            id: yield* ids.allocate.event({ threadId }),
            type: "turn-item.updated",
            runId,
            payload: {
              ...item,
              id: TurnItemId.make("item:answer"),
              type: "assistant_message",
              ...answer,
              messageId: answerId,
            },
          },
        ],
      });
      const files = [
        attachment,
        { ...attachment, id: "bot-data", name: "data.csv", mimeType: "text/csv" },
      ];
      const messageIds = yield* Effect.forEach(files, (file) =>
        attachBotReply({ run, attachment: file }),
      );
      const records = yield* read;
      expect(records.runs).toEqual([run]);
      expect(records.messages.find((message) => message.id === answerId)).toMatchObject({
        ...answer,
        attachments: [],
      });
      expect(new Set(messageIds).size).toBe(2);
      const replies = records.turnItems.filter((entry) => entry.type === "assistant_message");
      expect(replies).toHaveLength(3);
      for (const [index, file] of files.entries()) {
        const id = messageIds[index];
        const common = {
          threadId,
          runId,
          nodeId: run.rootNodeId,
          text: "",
          streaming: false,
          attachments: [file],
        };
        expect(records.messages.find((message) => message.id === id)).toMatchObject({
          ...common,
          id,
          role: "assistant",
          createdBy: "agent",
          creationSource: "server",
        });
        expect(replies[index + 1]).toMatchObject({
          ...common,
          messageId: id,
          delivery: "async",
          status: "completed",
          providerThreadId: run.providerThreadId,
        });
        expect(replies[index + 1]!.ordinal).toBeGreaterThan(replies[index]!.ordinal);
      }
      const terminal = findTerminalTurnFoldAssistantIndex(
        replies.map((reply) => ({ ...reply, kind: "assistant" })),
      );
      expect(replies[terminal]?.text).toBe("The report is ready.");
      expect((yield* store.getThreadAttachmentIds(threadId)).toSorted()).toEqual([
        "bot-data",
        "bot-report",
      ]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "refuses a retired attempt, a status change, an interrupt in flight and an inactive run",
  () =>
    Effect.gen(function* () {
      const { run, read, ids, store, event, item, threadId, runId } = yield* setup();
      const update = (payload: OrchestrationV2Run) =>
        Effect.gen(function* () {
          yield* store.apply({
            ...event,
            id: yield* ids.allocate.event({ threadId }),
            type: "run.updated",
            runId,
            payload,
          });
          return (yield* read).runs[0]!;
        });
      const inactive = yield* update({
        ...run,
        status: "interrupted",
        completedAt: event.occurredAt,
      });
      expect(yield* attachBotReply({ run: inactive, attachment })).toBeNull();
      const retry = yield* update({ ...run, activeAttemptId: RunAttemptId.make("attempt:retry") });
      expect(yield* attachBotReply({ run, attachment })).toBeNull();
      const waiting = yield* update({ ...retry, status: "waiting" });
      expect(yield* attachBotReply({ run: retry, attachment })).toBeNull();
      yield* store.apply({
        ...event,
        id: yield* ids.allocate.event({ threadId }),
        type: "turn-item.updated",
        runId,
        payload: {
          ...item,
          id: ids.derive.runSignalTurnItem({ runId, signal: "interrupt-request" }),
          type: "run_interrupt_request",
          message: "Stop",
        },
      });
      expect(yield* attachBotReply({ run: waiting, attachment })).toBeNull();
      const records = yield* read;
      expect(records.messages).toEqual([]);
      expect(records.turnItems.map((entry) => entry.type)).toEqual(["run_interrupt_request"]);
      expect(yield* store.getThreadAttachmentIds(threadId)).toEqual([]);
    }).pipe(Effect.provide(layer)),
);

it.effect(
  "propagates a typed write failure and rolls back the first projection if the second fails",
  () =>
    Effect.gen(function* () {
      const { run, read } = yield* setup();
      const sql = yield* SqlClient.SqlClient;
      const events = yield* EventStore.EventStoreV2;
      const before = yield* events.latestSequence();
      yield* sql`CREATE TEMP TRIGGER reject_reply BEFORE INSERT ON orchestration_v2_projection_turn_items
      BEGIN SELECT RAISE(ABORT, 'reject reply'); END`;
      const error = yield* Effect.flip(attachBotReply({ run, attachment }));
      expect(error._tag).toBe("EventSinkWriteError");
      expect(yield* events.latestSequence()).toBe(before);
      const records = yield* read;
      expect(records.messages).toEqual([]);
      expect(records.turnItems).toEqual([]);
    }).pipe(Effect.provide(layer)),
);

it.effect("binds a prepared upload to one live bot reply even when calls overlap", () =>
  Effect.gen(function* () {
    const { threadId, run, store, read } = yield* setup();
    const bot: MatterBot = {
      id: botId,
      name: "Finch",
      handle: "finch",
      avatar: { kind: "mascot", shape: 1, color: "cyan" },
      projectId: ProjectId.make("project:bot"),
      providerInstanceId: run.providerInstanceId,
      model: "test",
      options: [],
      rolePrompt: "Summarize observations",
      enabled: true,
      mainThreadId: threadId,
      archivedAt: null,
      usageCap: null,
      createdAt: "2026-01-01T00:00:00Z",
      createdBy: "user",
      grants: { delegate: false, createBots: false, browser: false, messageBots: false },
    };
    const scope = Invocation.McpInvocationContext.of({
      environmentId: EnvironmentId.make("host"),
      capabilities: new Set(["orchestration"]),
      issuedAt: 0,
      requestNamespace: "test",
      client: undefined,
      thread: {
        threadId,
        providerSessionId: "current",
        providerInstanceId: run.providerInstanceId,
      },
    });
    const sessions = yield* Sessions.McpProviderSessions;
    const setSession = (id: string) =>
      sessions.set({
        environmentId: scope.environmentId,
        threadId,
        providerSessionId: id,
        providerInstanceId: run.providerInstanceId,
        botScoped: true,
        endpoint: "http://127.0.0.1",
        authorizationHeader: "test",
        browserToolsAvailable: false,
      });
    const owners = yield* UploadOwners.PendingUploadOwners;
    const config = yield* Config.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const request = yield* Ref.make<McpSchema.InputRequired | undefined>(undefined);
    const upload = {
      type: "file" as const,
      id: ChatAttachmentId.make(createPendingAttachmentId("txt")),
      name: "notes.txt",
      mimeType: "text/plain",
      sizeBytes: 4,
    };
    const path = resolveAttachmentPath({
      attachmentsDir: config.attachmentsDir,
      attachment: upload,
    })!;
    yield* fs.makeDirectory(config.attachmentsDir, { recursive: true });
    yield* fs.writeFileString(path, "week");
    let owner = bot;
    const handlers = Layer.mergeAll(
      Layer.succeed(Invocation.McpInvocationContext, scope),
      Layer.succeed(McpClientInput, { request, sessions }),
      Layer.mock(Threads.ThreadManagementService)({
        getThreadShell: (id) => store.getThreadShell(id).pipe(Effect.orDie),
        getProjectThreadRecords: ({ threadId }, fields, filter) =>
          store.getThreadRecords(threadId, fields, filter).pipe(Effect.orDie),
      }),
      Layer.mock(MatterBotService)({ botForThread: () => Effect.succeed(owner) }),
      Layer.mock(MatterBotArtifacts)({}),
      Layer.mock(PreviewBrowser)({ installed: Effect.succeedNone }),
      Layer.mock(DocumentText)({ ensure: () => Effect.undefined }),
    );
    const publish = deliverReplyFile(bot, { upload }).pipe(Effect.provide(handlers));
    yield* setSession("previous");
    yield* owners.record(upload.id, "another-chat");
    expect((yield* Effect.flip(publish)).code).toBe("capability_denied");
    yield* setSession("current");
    expect((yield* Effect.flip(publish)).code).toBe("invalid_request");
    yield* owners.record(upload.id, threadId);
    owner = { ...bot, enabled: false };
    expect((yield* Effect.flip(publish)).code).toBe("capability_denied");
    expect(owners.owns(upload.id, threadId)).toBe(true);
    expect(yield* fs.readDirectory(config.attachmentsDir)).toHaveLength(1);
    owner = bot;
    const completed = yield* Effect.all([Effect.exit(publish), Effect.exit(publish)], {
      concurrency: 2,
    });
    expect(completed.filter(Exit.isSuccess)).toHaveLength(1);
    expect(owners.owns(upload.id, threadId)).toBe(false);
    expect((yield* Effect.flip(publish)).code).toBe("invalid_request");
    expect((yield* read).messages).toHaveLength(1);
  }).pipe(
    Effect.provide([
      layer,
      Sessions.layer,
      UploadOwners.layer,
      Config.layerTest(process.cwd(), { prefix: "bot-attach-" }),
    ]),
    Effect.provide(NodeServices.layer),
  ),
);
