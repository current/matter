import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import { restoredNewTaskDraftKey } from "../../../../state/new-task-draft-key";
import type { QueuedThreadMessage } from "../../../../state/thread-outbox-model";
import {
  chatPreloadTarget,
  resolveChatCreationDetail,
  resolveChatTranscriptOpening,
} from "./chatCreation";

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-new-1");
const threadRef = { environmentId, threadId };
const threadKey = `${environmentId}:${threadId}`;

const queuedCreation: QueuedThreadMessage = {
  environmentId,
  threadId,
  messageId: MessageId.make("msg-1"),
  commandId: CommandId.make("cmd-1"),
  text: "Investigate mobile chat startup latency",
  attachments: [],
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
  creation: {
    projectId: ProjectId.make("project-1"),
    workspaceMode: "local",
    branch: "main",
    worktreePath: null,
  },
  createdAt: "2026-12-15T22:00:00.000Z",
};

describe("resolveChatCreationDetail", () => {
  it("withholds server detail subscription while creation is queued, then unlocks immediately on delivery", () => {
    const queued = resolveChatCreationDetail({
      thread: threadRef,
      queuedMessagesByThreadKey: { [threadKey]: [queuedCreation] },
      outcomes: {},
    });
    expect(queued.detailRef).toBeNull();
    expect(queued.failedCreation).toBeNull();
    expect(queued.pendingCreation?.message).toBe(queuedCreation);

    const delivered = resolveChatCreationDetail({
      thread: threadRef,
      queuedMessagesByThreadKey: {},
      outcomes: { [threadKey]: { kind: "delivered", message: queuedCreation } },
    });
    expect(delivered.detailRef).toEqual(threadRef);
    expect(delivered.failedCreation).toBeNull();
  });

  it("exposes failed creation without subscribing to a nonexistent server thread and keeps the recovery draft key stable", () => {
    const failure = {
      kind: "failed" as const,
      message: queuedCreation,
      reason: "Selected model is unavailable",
    };
    const failed = resolveChatCreationDetail({
      thread: threadRef,
      queuedMessagesByThreadKey: {},
      outcomes: { [threadKey]: failure },
    });

    expect(failed.detailRef).toBeNull();
    expect(failed.failedCreation).toEqual(failure);
    expect(restoredNewTaskDraftKey(failed.failedCreation!.message.messageId)).toBe(
      restoredNewTaskDraftKey(queuedCreation.messageId),
    );
  });

  it("never withholds server detail subscription for existing threads with queued follow-ups", () => {
    const { creation: _creation, ...followUp } = queuedCreation;
    const existing = resolveChatCreationDetail({
      thread: threadRef,
      queuedMessagesByThreadKey: { [threadKey]: [followUp] },
      outcomes: {},
    });
    expect(existing.detailRef).toEqual(threadRef);
    expect(existing.pendingCreation).toBeNull();
    expect(existing.failedCreation).toBeNull();
  });
});

describe("resolveChatTranscriptOpening", () => {
  it("marks a queued new thread immediately drawable from its outbox row without a server snapshot", () => {
    expect(
      resolveChatTranscriptOpening({ rowCount: 1, status: "empty", failedCreation: false }),
    ).toEqual({ loading: false, drawable: true });
  });

  it("marks a failed creation immediately drawable and not loading so it never spins forever", () => {
    expect(
      resolveChatTranscriptOpening({ rowCount: 0, status: "empty", failedCreation: true }),
    ).toEqual({ loading: false, drawable: true });
  });

  it("preserves loading and drawable states for existing server threads", () => {
    expect(
      resolveChatTranscriptOpening({ rowCount: 0, status: "empty", failedCreation: false }),
    ).toEqual({ loading: true, drawable: false });
    expect(
      resolveChatTranscriptOpening({
        rowCount: 0,
        status: "synchronizing",
        failedCreation: false,
      }),
    ).toEqual({ loading: true, drawable: true });
    expect(
      resolveChatTranscriptOpening({ rowCount: 0, status: "live", failedCreation: false }),
    ).toEqual({ loading: false, drawable: true });
    expect(
      resolveChatTranscriptOpening({ rowCount: 0, status: "deleted", failedCreation: false }),
    ).toEqual({ loading: false, drawable: true });
  });
});

describe("chatPreloadTarget", () => {
  it("returns a scoped thread ref for regular chats and skips Aside sessions", () => {
    expect(chatPreloadTarget({ environmentId: "env-1", threadId: "thread-123" })).toEqual({
      environmentId: "env-1",
      threadId: "thread-123",
    });
    expect(chatPreloadTarget({ environmentId: "env-1", threadId: "aside:session-1" })).toBeNull();
  });
});
