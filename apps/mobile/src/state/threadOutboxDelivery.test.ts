import {
  acknowledgedThreadMessagesAtom,
  pruneCaughtUpAcknowledgedThreadMessages,
} from "./acknowledged-thread-messages";
import * as Effect from "effect/Effect";
import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "@effect/vitest";
import { afterEach, beforeEach, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  canOperate: true,
  threadLinkMetadata: {} as Record<string, { readonly title: string; readonly projectId: null }>,
  threadState: null as unknown as import("effect/reactivity").Atom.Writable<{
    readonly data: import("effect/Option").Option<{
      readonly messages: ReadonlyArray<{ readonly id: string }>;
    }>;
    readonly sequence: number;
  }>,
  manager: null as unknown as ReturnType<
    typeof import("./thread-outbox-manager").createThreadOutboxManager
  >,
  removePersistedFile: vi.fn(async () => undefined),
  removeOutboxMessage: vi.fn(async (_message: QueuedThreadMessage) => undefined),
  prepareTurnAttachments: vi.fn<typeof import("../lib/attachmentUpload").prepareTurnAttachments>(),
  draftFile: (() => {
    let document = "";
    let writeError: Error | null = null;
    return {
      setDocument(value: unknown) {
        document = JSON.stringify(value);
      },
      getDocument: () => document,
      setWriteError(error: Error | null) {
        writeError = error;
      },
      Directory: class {
        create() {}
      },
      File: class {
        exists = true;
        parentDirectory = null;

        create() {}

        moveSync() {}

        async text() {
          return document;
        }

        write(value: string) {
          if (writeError) {
            throw writeError;
          }
          document = value;
        }
      },
    };
  })(),
}));

vi.mock("react-native", () => ({ Alert: { alert: vi.fn() } }));

vi.mock("expo-file-system", () => ({
  Directory: harness.draftFile.Directory,
  File: harness.draftFile.File,
  Paths: { document: "/documents" },
}));

vi.mock("../lib/composerImages", () => ({
  removePersistedComposerAttachmentFile: harness.removePersistedFile,
}));

vi.mock("../lib/uuid", () => ({
  uuidv4: () => "00000000-0000-4000-8000-000000000000",
}));

vi.mock("../lib/attachmentUpload", () => ({
  prepareTurnAttachments: harness.prepareTurnAttachments,
}));
vi.mock("./composer-attachment-uploads", () => ({ uploadComposerAttachmentShared: vi.fn() }));

vi.mock("./projects", () => ({ environmentProjects: {} }));

vi.mock("./workspace", () => ({ workspaceConnections: {} }));

vi.mock("./server", async () => {
  const { Atom } = await import("effect/reactivity");
  return { serverEnvironment: { configValueAtom: Atom.family(() => Atom.make(null)) } };
});

vi.mock("./git", () => ({ gitEnvironment: {} }));

vi.mock("./orchestration", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    orchestrationEnvironment: {
      threadLinkMetadata: () => Atom.make(() => AsyncResult.success(harness.threadLinkMetadata)),
    },
  };
});

vi.mock("./threads", async () => {
  const { Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  harness.threadState = Atom.make({
    data: Option.none<{ readonly messages: ReadonlyArray<{ readonly id: string }> }>(),
    sequence: 0,
  }).pipe(Atom.keepAlive);
  return {
    threadEnvironment: {},
    environmentThreadDetails: { stateAtom: () => harness.threadState },
  };
});

vi.mock("./session", () => ({
  environmentSession: {},
  readEnvironmentScope: () => harness.canOperate,
  sessionHasScope: () => harness.canOperate,
}));

vi.mock("./use-thread-outbox", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    editingQueuedMessageIdsAtom: Atom.make<Record<string, boolean>>({}).pipe(Atom.keepAlive),
    dispatchingQueuedMessageIdsAtom: Atom.make({}).pipe(Atom.keepAlive),
    retryingQueuedMessageIdsAtom: Atom.make({}).pipe(Atom.keepAlive),
    threadOutboxShellStatusesAtom: Atom.make(new Map()),
  };
});

vi.mock("./thread-outbox", async () => {
  const { createThreadOutboxManager } = await import("./thread-outbox-manager");
  const { appAtomRegistry } = await import("./atom-registry");
  harness.manager = createThreadOutboxManager({
    registry: appAtomRegistry,
    storage: {
      load: async () => ({ messages: [], errors: [] }),
      write: async () => undefined,
      remove: (message) => harness.removeOutboxMessage(message),
    },
  });
  const manager = harness.manager;
  return {
    threadOutboxManager: manager,
    flushThreadOutbox: async () => undefined,
    confirmThreadOutboxMessageQueued: (message: never) => manager.confirmQueued(message),
    updateThreadOutboxMessage: (message: never, expectedRevision?: number) =>
      manager.update(message, expectedRevision),
    threadOutboxRevision: (messageId: never) => manager.revisionOf(messageId),
  };
});

import * as Option from "effect/Option";
import { scopedThreadKey } from "../lib/scopedEntities";
import { appAtomRegistry } from "./atom-registry";
import {
  markFailedThreadCreationSeen,
  pendingThreadCreationOutcomesAtom,
} from "./pending-thread-creation";
import { threadComposerErrorsAtom } from "./thread-composer-error";
import type { QueuedThreadMessage } from "./thread-outbox-model";
import * as composerDrafts from "./use-composer-drafts";
import { refusedChatShells } from "../features/matter/app/chats/refusedChats";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import { recoverFailedThreadDraft } from "./recover-failed-thread-draft";
import { editingQueuedMessageIdsAtom } from "./use-thread-outbox";
import {
  MATTER_HOME_DRAFT_FLOW_KEY,
  moveTypedAfterSend,
  orchestratesAlready,
  prepareHomeDraft,
  putBackRefusedChat,
  sendIds,
  waitingRefusedChat,
} from "../features/matter/app/composer/carriedDrafts";
import {
  draftOrchestrates,
  setDraftOrchestrate,
} from "../features/matter/app/orchestrate/draftOrchestrate";
import { updateNewTaskFlowState } from "../features/threads/new-task-flow-state";
import {
  completeQueuedMessageDelivery,
  discardSentNewTaskDrafts,
  prepareQueuedMessageAttachments,
  restoreRejectedQueuedMessage,
} from "./threadOutboxDelivery";

function queuedMessage(input: {
  readonly messageId: string;
  readonly text: string;
  readonly fileUri?: string;
}): QueuedThreadMessage {
  return {
    environmentId: EnvironmentId.make("environment-1"),
    threadId: ThreadId.make("thread-1"),
    messageId: MessageId.make(input.messageId),
    commandId: CommandId.make(`command-${input.messageId}`),
    text: input.text,
    attachments: input.fileUri
      ? [
          {
            id: `file-${input.messageId}`,
            type: "file",
            name: "report.pdf",
            mimeType: "application/pdf",
            sizeBytes: 42,
            fileUri: input.fileUri,
          },
        ]
      : [],
    createdAt: "2026-08-24T12:00:00.000Z",
  };
}

function remainingMessages(): ReadonlyArray<QueuedThreadMessage> {
  return Object.values(appAtomRegistry.get(harness.manager.queuedMessagesByThreadKeyAtom)).flat();
}

beforeEach(() => {
  appAtomRegistry.set(acknowledgedThreadMessagesAtom, []);
  appAtomRegistry.set(harness.threadState, { data: Option.none(), sequence: 0 });
  harness.canOperate = true;
  harness.draftFile.setDocument({ schemaVersion: 1, drafts: {} });
});

afterEach(() => {
  appAtomRegistry.set(harness.manager.queuedMessagesByThreadKeyAtom, {});
  appAtomRegistry.set(composerDrafts.composerDraftsAtom, {});
  appAtomRegistry.set(composerDrafts.composerCloudDraftsAtom, { accountId: null, signedOut: {} });
  appAtomRegistry.set(editingQueuedMessageIdsAtom, {});
  appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {});
  appAtomRegistry.set(threadComposerErrorsAtom, {});
  harness.draftFile.setWriteError(null);
  harness.removePersistedFile.mockClear();
  harness.removeOutboxMessage.mockClear();
  harness.prepareTurnAttachments.mockReset();
});

describe("thread outbox attachment preparation", () => {
  it.effect("uses the known next revision after persisting uploaded references", () =>
    Effect.gen(function* () {
      const message = queuedMessage({
        messageId: "message-new-upload-revision",
        text: "upload this file",
        fileUri: "file:///documents/t3-composer-attachments/new.pdf",
      });
      const uploadedAttachments = message.attachments.map((attachment) =>
        attachment.type === "file"
          ? {
              ...attachment,
              uploadedAttachmentId: "pending-new-upload",
              uploadEnvironmentId: message.environmentId,
            }
          : attachment,
      );
      harness.prepareTurnAttachments.mockImplementationOnce((input) =>
        Effect.gen(function* () {
          expect(yield* input.persistUploadedReferences!(uploadedAttachments)).toBe("persisted");
          return {
            status: "ready",
            attachments: [],
            draftAttachments: uploadedAttachments,
            pendingAttachmentIds: ["pending-new-upload"],
          } as const;
        }),
      );
      yield* Effect.promise(() => harness.manager.enqueue(message));
      const revision = harness.manager.revisionOf(message.messageId);

      const result = yield* prepareQueuedMessageAttachments(message);

      expect(result).toMatchObject({
        status: "ready",
        persistedMessage: { attachments: uploadedAttachments },
        deliveryRevision: revision + 1,
      });
      expect(harness.manager.revisionOf(message.messageId)).toBe(revision + 1);
    }),
  );

  it.effect("does not prepare a payload that was already replaced", () =>
    Effect.gen(function* () {
      const message = queuedMessage({ messageId: "message-stale-before-upload", text: "old" });
      yield* Effect.promise(() => harness.manager.enqueue(message));
      const edited = { ...message, text: "new" };
      yield* Effect.promise(() => harness.manager.update(edited));

      expect(yield* prepareQueuedMessageAttachments(message)).toEqual({
        status: "abandoned",
      });
      expect(harness.prepareTurnAttachments).not.toHaveBeenCalled();
      expect(remainingMessages()).toEqual([edited]);
    }),
  );
});

describe("thread outbox drain delivery cleanup", () => {
  it("drops the draft a queued task was sent from when a kill left both on disk", async () => {
    const draft = { text: "Fix the build", attachments: [] };
    const other = { text: "Not sent yet", attachments: [] };
    appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
      "new-task:sent": draft,
      "new-task:other": other,
    });
    await harness.manager.enqueue({
      ...queuedMessage({ messageId: "message-sent", text: draft.text }),
      sourceDraftKey: "new-task:sent",
    });

    await discardSentNewTaskDrafts();

    expect(appAtomRegistry.get(composerDrafts.composerDraftsAtom)).toEqual({
      "new-task:other": other,
    });
    expect(remainingMessages()).toHaveLength(1);
  });

  it.effect(
    "drops an acknowledged row once the open thread catches up, so a reload cannot resurrect it",
    () =>
      Effect.gen(function* () {
        const message = queuedMessage({ messageId: "paged-out-later", text: "Delivered" });
        yield* Effect.promise(() => harness.manager.enqueue(message));
        yield* completeQueuedMessageDelivery(
          message,
          harness.manager.revisionOf(message.messageId),
          7,
        );

        pruneCaughtUpAcknowledgedThreadMessages(
          scopedThreadKey(message.environmentId, message.threadId),
          {
            sequence: 6,
            messages: [],
          },
        );
        expect(appAtomRegistry.get(acknowledgedThreadMessagesAtom)).toEqual([
          { ...message, sequence: 7 },
        ]);

        pruneCaughtUpAcknowledgedThreadMessages(
          scopedThreadKey(message.environmentId, message.threadId),
          {
            sequence: 7,
            messages: [],
          },
        );
        expect(appAtomRegistry.get(acknowledgedThreadMessagesAtom)).toEqual([]);
      }),
  );

  it.effect(
    "keeps an edited message and its files when delivery cleanup loses the revision race",
    () =>
      Effect.gen(function* () {
        const message = queuedMessage({
          messageId: "message-edited",
          text: "original",
          fileUri: "file:///documents/t3-composer-attachments/report.pdf",
        });
        yield* Effect.promise(() => harness.manager.enqueue(message));
        const deliveryRevision = harness.manager.revisionOf(message.messageId);
        const edited = { ...message, text: "edited while the turn delivered" };
        yield* Effect.promise(() => harness.manager.update(edited));

        expect(yield* completeQueuedMessageDelivery(message, deliveryRevision, undefined)).toBe(
          "edited",
        );

        expect(remainingMessages()).toEqual([edited]);
        expect(harness.removePersistedFile).not.toHaveBeenCalled();
      }),
  );

  it.effect("removes the delivered message when no edit was accepted", () =>
    Effect.gen(function* () {
      const message = queuedMessage({ messageId: "message-clean", text: "hello" });
      yield* Effect.promise(() => harness.manager.enqueue(message));
      const deliveryRevision = harness.manager.revisionOf(message.messageId);

      expect(yield* completeQueuedMessageDelivery(message, deliveryRevision, undefined)).toBe(
        "removed",
      );

      expect(remainingMessages()).toEqual([]);
      expect(appAtomRegistry.get(acknowledgedThreadMessagesAtom)).toEqual([message]);
    }),
  );
});

describe("thread outbox recovery rollback", () => {
  it("reopens a rejected task with setup edits and every attachment, even above the send cap", async () => {
    const message = queuedMessage({ messageId: "failed-setup", text: "Original prompt" });
    const sourceKey = `${message.environmentId}:${message.threadId}`;
    const targetKey = "new-task:restored-failed-setup";
    const files = Array.from(
      { length: 10 },
      (_, index) =>
        queuedMessage({
          messageId: `attachment-${index}`,
          text: "",
          fileUri: `file:///file-${index}`,
        }).attachments[0]!,
    );
    appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
      [targetKey]: { text: message.text, attachments: files.slice(0, 8) },
      [sourceKey]: { text: "Please include tests", attachments: files.slice(8) },
    });
    await recoverFailedThreadDraft(message);
    expect(composerDrafts.getComposerDraftSnapshot(targetKey)).toMatchObject({
      text: "Original prompt\n\nPlease include tests",
      attachments: files,
    });
    expect(composerDrafts.getComposerDraftSnapshot(sourceKey)).toMatchObject({
      text: "",
      attachments: [],
    });
    await recoverFailedThreadDraft(message);
    expect(composerDrafts.getComposerDraftSnapshot(targetKey).text).toBe(
      "Original prompt\n\nPlease include tests",
    );
  });

  it.effect("restores a rejected new task as its own draft for the project", () =>
    Effect.gen(function* () {
      const message: QueuedThreadMessage = {
        ...queuedMessage({ messageId: "message-creation-restore", text: "new task text" }),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
        creation: {
          projectId: ProjectId.make("project-1"),
          workspaceMode: "local",
          branch: null,
          worktreePath: null,
        },
      };
      yield* Effect.promise(() => harness.manager.enqueue(message));

      expect(yield* restoreRejectedQueuedMessage(message, "rejected by server")).toBe("restored");

      expect(
        composerDrafts.getComposerDraftSnapshot(`new-task:restored-${message.messageId}`),
      ).toMatchObject({
        text: message.text,
        attachments: message.attachments,
        modelSelection: message.modelSelection,
        project: {
          environmentId: message.environmentId,
          projectId: message.creation!.projectId,
          createdAt: message.createdAt,
        },
      });
      expect(remainingMessages()).toEqual([]);
      expect(appAtomRegistry.get(threadComposerErrorsAtom)).toEqual({});
      expect(
        appAtomRegistry.get(pendingThreadCreationOutcomesAtom)[
          `${message.environmentId}:${message.threadId}`
        ],
      ).toMatchObject({ kind: "failed", message, reason: "rejected by server" });
    }),
  );

  it.effect("rolls a failed recovery merge back so the retry cannot duplicate the text", () =>
    Effect.gen(function* () {
      const message = queuedMessage({ messageId: "message-restore", text: "queued text" });
      const draftKey = `${message.environmentId}:${message.threadId}`;
      appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
        [draftKey]: { text: "typed offline", attachments: [] },
      });
      yield* Effect.promise(() => harness.manager.enqueue(message));

      harness.draftFile.setWriteError(new Error("disk full"));
      expect(yield* restoreRejectedQueuedMessage(message, "too large")).toBe("retry");

      expect(composerDrafts.getComposerDraftSnapshot(draftKey).text).toBe("typed offline");
      expect(remainingMessages()).toEqual([message]);

      harness.draftFile.setWriteError(null);
      expect(yield* restoreRejectedQueuedMessage(message, "too large")).toBe("restored");

      expect(composerDrafts.getComposerDraftSnapshot(draftKey).text).toBe(
        "typed offline\n\nqueued text",
      );
      expect(remainingMessages()).toEqual([]);
      expect(appAtomRegistry.get(threadComposerErrorsAtom)[draftKey]?.message).toBe("too large");
    }),
  );
});

describe("words written around a new chat's send", () => {
  const HOME = "new-task:home";
  const message: QueuedThreadMessage = {
    ...queuedMessage({ messageId: "refused", text: "Fix the build" }),
    interactionMode: "plan",
    creation: {
      projectId: ProjectId.make("project-1"),
      workspaceMode: "local",
      branch: null,
      worktreePath: null,
    },
  };
  const chatKey = scopedThreadKey(message.environmentId, message.threadId);
  const fresh = { commandId: "c", messageId: "m", threadId: "t", createdAt: "now" };
  const words = (text: string) => ({ text, attachments: [] });
  const draftOf = composerDrafts.getComposerDraftSnapshot;
  const textOf = (key: string) => draftOf(key).text;
  const drafts = () => appAtomRegistry.get(composerDrafts.composerDraftsAtom);
  const waiting = (busy = false, queued: string[] = []) =>
    waitingRefusedChat({
      drafts: drafts(),
      queuedMessageIds: new Set(queued),
      environmentIds: new Set([message.environmentId]),
      busy,
    });
  const refuse = (refused: QueuedThreadMessage, idTaken = false) =>
    Effect.gen(function* () {
      yield* Effect.promise(() => harness.manager.enqueue(refused));
      expect(yield* restoreRejectedQueuedMessage(refused, "refused", idTaken)).toBe("restored");
    });
  const relaunch = () =>
    appAtomRegistry.set(
      composerDrafts.composerDraftsAtom,
      composerDrafts.decodePersistedComposerState(JSON.parse(harness.draftFile.getDocument()))
        .drafts,
    );

  beforeEach(() => {
    updateNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY, { draftKey: HOME, submitting: false });
    setDraftOrchestrate(HOME, false);
  });

  it("puts letters typed after Send in front of the new chat's, Home's before the holder's", () => {
    appAtomRegistry.set(composerDrafts.composerDraftsAtom, {
      [HOME]: words("an"),
      [chatKey]: words("e more"),
    });
    moveTypedAfterSend(HOME, "d on", chatKey);
    expect([textOf(chatKey), textOf(HOME)]).toEqual(["and one more", ""]);
  });

  it.effect("puts a refused chat, whatever was typed since included, in Home's own draft", () =>
    Effect.gen(function* () {
      yield* refuse(message);
      relaunch();
      composerDrafts.setComposerDraftText(chatKey, "And the tests");
      composerDrafts.setComposerDraftText(HOME, "Something else");

      putBackRefusedChat(message.messageId);
      putBackRefusedChat(message.messageId);
      expect(Object.keys(drafts())).toEqual([HOME]);
      expect(draftOf(HOME)).toMatchObject({
        text: "Fix the build\n\nAnd the tests\n\nSomething else",
        interactionMode: "plan",
      });
      expect(sendIds(draftOf(HOME), fresh)).toEqual({
        ...fresh,
        threadId: message.threadId,
        messageId: message.messageId,
      });
    }),
  );

  it("puts a prepared message in front of what Home's draft holds, once", () => {
    composerDrafts.setComposerDraftText(HOME, "Something else");
    const project = {
      environmentId: EnvironmentId.make("environment-2"),
      projectId: ProjectId.make("project-2"),
    };
    prepareHomeDraft(project, "Look at these");
    prepareHomeDraft(project, "Look at these");
    expect(draftOf(HOME)).toMatchObject({
      text: "Look at these\n\nSomething else",
      project: { ...project, picked: true },
    });
    expect(draftOf(HOME).runtimeMode).toBeUndefined();
    // The project it moves to would allow more than Home showed; the person's own pick stands.
    prepareHomeDraft(project, "Look at these", "approval-required");
    expect(draftOf(HOME).runtimeMode).toBe("approval-required");
    prepareHomeDraft(project, "Look at these", "auto");
    expect(draftOf(HOME).runtimeMode).toBe("approval-required");
  });

  it.effect("lists a refused chat as failed until it is opened, and for as long as it waits", () =>
    Effect.gen(function* () {
      const listed = () =>
        refusedChatShells({
          outcomes: appAtomRegistry.get(pendingThreadCreationOutcomesAtom),
          drafts: drafts(),
        }).map((shell) => [resolveThreadListRowStatus(shell), hasUnseenCompletion(shell)]);
      yield* refuse({
        ...message,
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
      });
      expect(listed()).toEqual([["failed", true]]);
      markFailedThreadCreationSeen(chatKey);
      expect(listed()).toEqual([["ready", false]]);
      putBackRefusedChat(message.messageId);
      expect(listed()).toHaveLength(1);
      composerDrafts.clearComposerDraftContent(HOME);
      expect(listed()).toEqual([]);
    }),
  );

  it.effect("keeps a second refusal apart from what Home is writing by then", () =>
    Effect.gen(function* () {
      yield* refuse(message);
      putBackRefusedChat(message.messageId);
      composerDrafts.clearComposerDraftContent(HOME, {
        clearModelSelection: true,
        clearWorkspaceSelection: true,
        clearInteractionMode: true,
      });
      composerDrafts.setComposerDraftText(HOME, "A new chat");
      yield* refuse(message);

      expect(draftOf(HOME)).toEqual({ ...words("A new chat"), context: undefined });
      expect(sendIds(draftOf(HOME), fresh)).toEqual(fresh);
      expect(waiting()).toBe(message.messageId);
    }),
  );

  it.effect("brings a refused chat back once Home is free, unless it is on its way again", () =>
    Effect.gen(function* () {
      yield* refuse(message);
      expect([waiting(true), waiting(false, [message.messageId]), waiting()]).toEqual([
        null,
        null,
        message.messageId,
      ]);
      // The end of a send empties Home's box, so it takes nothing in until then.
      updateNewTaskFlowState(MATTER_HOME_DRAFT_FLOW_KEY, { submitting: true });
      putBackRefusedChat(message.messageId);
      expect([textOf(HOME), waiting()]).toEqual(["", message.messageId]);
    }),
  );

  it.effect("remembers Orchestrate for the machine that has it on, after a relaunch too", () =>
    Effect.gen(function* () {
      yield* refuse({ ...message, orchestrate: true });
      relaunch();
      putBackRefusedChat(message.messageId);
      expect(draftOrchestrates(HOME)).toBe(true);
      const { environmentId, threadId } = message;
      expect(orchestratesAlready(draftOf(HOME), { environmentId, threadId })).toBe(true);
      const elsewhere = { environmentId: EnvironmentId.make("environment-2"), threadId };
      expect(orchestratesAlready(draftOf(HOME), elsewhere)).toBe(false);
    }),
  );

  it.effect("sends under new ids once the machine says the chat's id is taken", () =>
    Effect.gen(function* () {
      yield* refuse(message, true);
      putBackRefusedChat(message.messageId);
      expect(sendIds(draftOf(HOME), fresh)).toEqual(fresh);
    }),
  );
});
