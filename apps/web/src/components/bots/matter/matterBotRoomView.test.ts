import {
  roomMachineLabels,
  roomArchiveKind,
  roomGroups,
  openDiscussions,
  createdDiscussion,
} from "@t3tools/client-runtime/matter/room-discussions";
import { VoiceInputController } from "@t3tools/client-runtime/voice-input";
import { botPinKey, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import {
  EnvironmentId,
  ProjectId,
  MessageId,
  NodeId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import {
  matterRoomThreadId,
  type MatterBotRoom,
  type MatterBotRoomDetail,
} from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { buildUserMessageReplyRecord } from "../../chat/matterMessageReply.matter";
import { roomDictationDraft } from "./useRoomDictation";
import { matterBotRoomsApi } from "./matterBotRoomsApi";
import { clearSentRoomDraft, currentRoomDraft } from "./matterRoomUploads";
import {
  makeStreamingTimelineFixture,
  makeThreadProjectionFixture,
  makeThreadFixture,
} from "../../../test-fixtures";
import { readComposerDraftPrompt, useComposerDraftStore } from "../../../composerDraftStore";
import {
  completeRoomMention,
  matterBotRoomDraftRef,
  roomAudienceNames,
  roomMessageRuns,
  roomDeliveryChat,
  roomDeliveryDecision,
  roomDeliveryThread,
  roomHistoryAccess,
  roomMentionDismissalAfter,
  roomMentionQuery,
  roomMessageAudience,
  roomPostPins,
  roomReplySource,
  roomRoster,
  roomSearchMatches,
  roomSends,
  canRetryRoomSend,
  canRunRoomGoal,
  roomSendAttempt,
  roomStopShortcut,
  matchesRoomDraft,
} from "./matterBotRoomView";

const message = (id: string, speaker: string, parentId: string | null = null) => ({
  id,
  speaker,
  parentId,
});

it("keeps one roster per host and routes unread counts and restores to the right discussion", () => {
  const mac = EnvironmentId.make("mac");
  const other = EnvironmentId.make("other");
  const labels = roomMachineLabels(
    [
      { environmentId: mac, label: "Mac" },
      { environmentId: other, label: "Mac" },
    ],
    { id: mac, label: "Local" },
  );
  expect([...labels.values()]).toEqual(["Local · Mac", "other · Mac"]);
  const main: MatterBotRoom = {
    id: "main",
    title: "Nature study",
    memberIds: ["finch", "heron"],
    state: "paused",
    maxMessages: 10,
    maxRounds: 3,
    used: 0,
    inFlight: 0,
    held: 0,
    lastSeq: 3,
    createdAt: "2026-12-10T00:00:00Z",
    lastMessageAt: "2026-12-13T00:00:00Z",
    lastMessagePreview: null,
    archivedAt: null,
  };
  const child: MatterBotRoom = {
    ...main,
    id: "transport",
    title: "Transport",
    inFlight: 1,
    discussion: { rootId: main.id, roomTitle: main.title, linked: true, hasOpenDiscussions: true },
    lastMessageAt: "2026-12-11T00:00:00Z",
    read: { throughSeq: 1, unreadCount: 2, firstUnreadSeq: 2 },
  };
  const archived = { ...child, id: "notes", archivedAt: main.lastMessageAt };
  const rooms = [child, archived, main];
  const macChild = { environmentId: mac, room: child };
  const groups = roomGroups([
    ...rooms.map((room) => ({ environmentId: mac, room })),
    { environmentId: other, room: main },
    { environmentId: EnvironmentId.make("orphan"), room: child },
  ]);
  expect(groups).toHaveLength(2);
  expect(groups.find(({ main }) => main.environmentId === mac)).toMatchObject({
    main: { room: main },
    target: macChild,
    unreadCount: 2,
    working: true,
  });
  expect(groups.find(({ main }) => main.environmentId === other)).toMatchObject({
    target: { room: main },
    unreadCount: 0,
    working: false,
  });
  expect(openDiscussions(rooms, main.id)).toEqual([main, child]);
  expect(roomArchiveKind([archived])).toBe("discussions");
  expect(roomArchiveKind([archived, { ...main, archivedAt: main.lastMessageAt }])).toBe("mixed");
  expect(createdDiscussion(mac, main.id, macChild)).toBe(child);
  expect(createdDiscussion(other, main.id, macChild)).toBeNull();
  expect(createdDiscussion(mac, "other", macChild)).toBeNull();
  expect(createdDiscussion(mac, main.id, { environmentId: mac, room: archived })).toBeNull();
});

describe("matterBotRoomDraftRef", () => {
  const mac = EnvironmentId.make("env-mac");
  const vps = EnvironmentId.make("env-vps");
  beforeEach(() => {
    useComposerDraftStore.setState({ draftsByThreadKey: {}, draftThreadsByThreadKey: {} });
  });

  it("keeps one draft per room and host", () => {
    const { setPrompt } = useComposerDraftStore.getState();
    setPrompt(matterBotRoomDraftRef(mac, "room-1"), "cut the onboarding tour?");
    setPrompt(matterBotRoomDraftRef(mac, "room-2"), "@scout check the build");

    expect(readComposerDraftPrompt(matterBotRoomDraftRef(mac, "room-1"))).toBe(
      "cut the onboarding tour?",
    );
    expect(readComposerDraftPrompt(matterBotRoomDraftRef(mac, "room-2"))).toBe(
      "@scout check the build",
    );
    expect(readComposerDraftPrompt(matterBotRoomDraftRef(vps, "room-1"))).toBe("");
  });

  it("inserts dictation at the captured caret without losing the quote or a later edit", async () => {
    const ref = matterBotRoomDraftRef(mac, "discussion");
    const field = { value: "@scout now", selectionStart: 7, selectionEnd: 7 };
    const store = useComposerDraftStore.getState();
    store.setPrompt(ref, field.value);
    const quote = buildUserMessageReplyRecord({
      threadRef: ref,
      messageId: MessageId.make("post"),
      itemId: undefined,
      rawText: "When?",
    });
    store.setReplyTo(ref, quote);
    const file = new File(["notes"], "notes.txt", { type: "text/plain" });
    store.addFiles(
      ref,
      [
        {
          type: "file",
          id: "notes",
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          file,
        },
      ],
      { appendReference: false },
    );
    const inserted = vi.fn();
    const draft = roomDictationDraft(ref, field, () => true, inserted);
    const controller = new VoiceInputController({
      recorder: {
        uri: "fixture",
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      getTranscriber: () => ({
        prepare: async () => ({ locale: "en", transcribe: async () => "stop" }),
      }),
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => {},
      releaseRecording: async () => {},
      deleteRecording: () => {},
      readDraft: () => ({ ownerKey: "discussion", ...draft.readDraft() }),
      commitDraft: draft.commitDraft,
      onStateChange: () => {},
    });
    await controller.start();
    field.value += " please";
    field.selectionStart = field.selectionEnd = field.value.length;
    store.setPrompt(ref, field.value);
    await controller.stop();
    expect(inserted).toHaveBeenCalledWith("@scout stop now please", { start: 12, end: 12 });
    expect(currentRoomDraft(ref)?.prompt).toBe("@scout stop now please");
    expect(currentRoomDraft(ref)?.replyTo?.citation.messageId).toBe("post");
    expect(currentRoomDraft(ref)?.files[0]?.file).toBe(file);
  });

  it("drops a late transcript after losing ownership or before a new store edit renders", () => {
    const ref = matterBotRoomDraftRef(mac, "discussion");
    const field = { value: "", selectionStart: 0, selectionEnd: 0 };
    let current = true;
    const inserted = vi.fn();
    const draft = roomDictationDraft(ref, field, () => current, inserted);
    useComposerDraftStore.getState().setPrompt(ref, "a newer draft");
    draft.commitDraft("stop");
    expect(readComposerDraftPrompt(ref)).toBe("a newer draft");
    field.value = "a newer draft";
    current = false;
    draft.commitDraft("a newer draft stop");
    expect(readComposerDraftPrompt(ref)).toBe("a newer draft");
    expect(inserted).not.toHaveBeenCalled();
  });

  it("drops the draft once it is cleared", () => {
    const ref = matterBotRoomDraftRef(mac, "room-1");
    useComposerDraftStore.getState().setPrompt(ref, "hello");
    useComposerDraftStore.getState().setPrompt(ref, "");
    expect(useComposerDraftStore.getState().draftsByThreadKey).toEqual({});
  });
});

const botId = "19cb4c20-876a-4bbd-a64f-3c5a679ca9e1";
const roomId = "84322cf7-8c57-4d74-96d8-db8699ae1852";
const rootId = "6043ea56-5aa1-4582-a452-641623d78eb6";
const room = { id: roomId, memberIds: [botId], discussion: { rootId } };
const bot = {
  id: botId,
  mainThreadId: matterBotMainThreadId(botId),
  enabled: true,
  archivedAt: null,
  projectId: null,
};
const lineage = {
  rootThreadId: bot.mainThreadId,
  parentThreadId: null,
  relationshipToParent: null,
};
const environmentId = EnvironmentId.make("mac");
const mainShell = makeThreadFixture({ environmentId, id: bot.mainThreadId, lineage });

it("only links a missed reply to its verified discussion on the current host", () => {
  const threadId = matterRoomThreadId(room.id, bot.id);
  const delivery = {
    id: "delivery",
    botId,
    messageId: "post",
    state: "failed",
    threadId,
    runId: "run",
  } as const;
  const ref = roomDeliveryThread(environmentId, room, bot, delivery, true)!;
  expect(ref).toEqual({ environmentId, threadId });
  expect(roomDeliveryThread(environmentId, room, bot, delivery, false)).toBeNull();
  expect(
    roomDeliveryThread(environmentId, { ...room, memberIds: [] }, bot, delivery, true),
  ).toBeNull();
  expect(
    roomDeliveryThread(
      environmentId,
      { ...room, id: "7e529294-b321-4ab5-8085-aa84bda21524" },
      bot,
      delivery,
      true,
    ),
  ).toBeNull();
  expect(
    roomDeliveryThread(environmentId, room, bot, { ...delivery, threadId: null }, true),
  ).toBeNull();
  expect(
    roomDeliveryThread(
      environmentId,
      room,
      bot,
      { ...delivery, threadId: matterRoomThreadId(rootId, botId) },
      true,
    ),
  ).toBeNull();
  expect(
    roomDeliveryThread(
      environmentId,
      room,
      bot,
      { ...delivery, threadId: matterRoomThreadId(room.id, rootId) },
      true,
    ),
  ).toBeNull();
  const shell = makeThreadFixture({ environmentId, id: threadId, lineage });
  const chat = (target: typeof shell, main = mainShell) =>
    roomDeliveryChat(ref, room.id, bot.id, target, main, bot.projectId);
  expect(chat(shell)?.ref).toEqual(ref);
  expect(chat(mainShell)).toBeNull();
  expect(chat({ ...shell, environmentId: EnvironmentId.make("other") })).toBeNull();
  expect(
    chat(
      shell,
      makeThreadFixture({
        environmentId,
        id: bot.mainThreadId,
        projectId: ProjectId.make("other"),
      }),
    ),
  ).toBeNull();
  expect(
    chat(
      makeThreadFixture({
        environmentId,
        id: threadId,
        lineage: { ...lineage, parentThreadId: bot.mainThreadId, relationshipToParent: "fork" },
      }),
    ),
  ).toBeNull();
  expect(chat(makeThreadFixture({ environmentId, id: threadId }))).toBeNull();
  expect(
    roomDeliveryChat(ref, room.id, bot.id, shell, mainShell, ProjectId.make("other")),
  ).toBeNull();
});

it("returns to the exact discussion on read access and requires operate to answer or stop", () => {
  const threadId = matterRoomThreadId(room.id, bot.id);
  const ref = { environmentId, threadId };
  const shell = makeThreadFixture({ environmentId, id: threadId, lineage });
  const projection = makeThreadProjectionFixture();
  const detail = {
    environmentId,
    projection: { ...projection, thread: { ...projection.thread, id: threadId, lineage } },
  };
  const access = { canRead: true, canOperate: true };
  expect(roomHistoryAccess(ref, shell, mainShell, detail, access)).toEqual({
    roomId,
    canOperate: true,
  });
  expect(
    roomHistoryAccess(ref, shell, mainShell, detail, { ...access, canOperate: false }),
  ).toEqual({ roomId, canOperate: false });
  expect(
    roomHistoryAccess(ref, shell, mainShell, detail, { ...access, canRead: false }),
  ).toBeNull();
  expect(roomHistoryAccess(ref, shell, mainShell, null, access)).toBeNull();
  expect(
    roomHistoryAccess(
      ref,
      shell,
      mainShell,
      { ...detail, environmentId: EnvironmentId.make("other") },
      access,
    ),
  ).toBeNull();
  expect(
    roomHistoryAccess(
      ref,
      shell,
      mainShell,
      {
        ...detail,
        projection: {
          ...detail.projection,
          thread: { ...detail.projection.thread, id: matterRoomThreadId(rootId, bot.id) },
        },
      },
      access,
    ),
  ).toBeNull();
  expect(
    roomHistoryAccess(
      { environmentId, threadId: mainShell.id },
      mainShell,
      mainShell,
      detail,
      access,
    ),
  ).toBeNull();
});

it.each([bot.mainThreadId, matterRoomThreadId(room.id, bot.id)])(
  "only flags the room delivery's own live decision on %s",
  (threadId) => {
    const runId = RunId.make("current");
    const delivery = {
      id: "delivery",
      botId: bot.id,
      messageId: "post",
      state: "dispatched",
      threadId,
      runId,
    } as const;
    const ref = roomDeliveryThread(environmentId, room, bot, delivery, true)!;
    expect(ref).toEqual({ environmentId, threadId });
    expect(
      roomDeliveryThread(environmentId, room, bot, { ...delivery, state: "held" }, true),
    ).toBeNull();
    expect(
      roomDeliveryThread(environmentId, room, bot, { ...delivery, runId: null }, true),
    ).toBeNull();
    expect(
      roomDeliveryThread(environmentId, room, bot, { ...delivery, threadId: "topic" }, true),
    ).toBeNull();
    const shell = makeThreadFixture({ environmentId, id: threadId, lineage });
    const chat = roomDeliveryChat(ref, room.id, bot.id, shell, mainShell, bot.projectId)!;

    const projection = makeThreadProjectionFixture();
    const { updatedAt: createdAt, thread } = projection;
    const run = {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId: thread.providerInstanceId,
      modelSelection: thread.modelSelection,
      providerThreadId: null,
      userMessageId: MessageId.make("matter-room:delivery"),
      rootNodeId: null,
      activeAttemptId: null,
      status: "waiting",
      requestedAt: createdAt,
      startedAt: createdAt,
      completedAt: null,
      checkpointId: null,
      contextHandoffId: null,
    } as const;
    const request = {
      id: RuntimeRequestId.make("ask"),
      kind: "command",
      createdAt,
      nodeId: NodeId.make("node"),
      providerTurnId: null,
      nativeRequestRef: null,
      status: "pending",
      responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("session") },
      resolvedAt: null,
    } as const;
    const base = {
      ...makeStreamingTimelineFixture().base("request", runId, 1),
      threadId,
      nodeId: request.nodeId,
      status: "waiting",
      completedAt: null,
      requestId: request.id,
    } as const;
    const item = {
      ...base,
      type: "approval_request",
      requestKind: request.kind,
      prompt: "private arguments",
    } as const;
    const detail = {
      environmentId,
      projection: {
        ...projection,
        thread: { ...thread, id: threadId, lineage },
        runs: [run],
        runtimeRequests: [request],
        turnItems: [item],
      },
    };
    const decision = (changes: Partial<OrchestrationV2ThreadProjection>) =>
      roomDeliveryDecision(chat, delivery, request, {
        environmentId,
        projection: { ...detail.projection, ...changes },
      });
    expect(decision({})).toBe("approval");
    expect(decision({ thread: { ...thread, id: threadId } })).toBeNull();
    expect(
      decision({ thread: { ...detail.projection.thread, projectId: ProjectId.make("other") } }),
    ).toBeNull();
    expect(
      roomDeliveryDecision(chat, delivery, request, {
        ...detail,
        environmentId: EnvironmentId.make("other"),
      }),
    ).toBeNull();
    expect(decision({ thread: { ...thread, id: ThreadId.make("topic") } })).toBeNull();
    expect(decision({ turnItems: [{ ...item, runId: RunId.make("earlier") }] })).toBeNull();
    expect(
      decision({ runs: [{ ...run, userMessageId: MessageId.make("another-room") }] }),
    ).toBeNull();
    expect(decision({ runs: [{ ...run, status: "completed" }] })).toBeNull();
    expect(decision({ runs: [{ ...run, status: "queued" }] })).toBeNull();
    expect(
      decision({ runtimeRequests: [{ ...request, id: RuntimeRequestId.make("other") }] }),
    ).toBeNull();
    expect(decision({ runtimeRequests: [{ ...request, status: "resolved" }] })).toBeNull();
    expect(
      decision({
        runtimeRequests: [
          { ...request, responseCapability: { type: "not_resumable", reason: "restart" } },
        ],
      }),
    ).toBeNull();

    const question = { ...request, kind: "user_input" } as const;
    const asking = {
      ...detail.projection,
      runtimeRequests: [question],
      turnItems: [
        {
          ...base,
          type: "user_input_request",
          questions: [
            { id: "choice", header: "Choice", question: "Private question", options: [] },
          ],
        } as const,
      ],
    };
    expect(
      roomDeliveryDecision(chat, delivery, question, { environmentId, projection: asking }),
    ).toBe("question");
    const other = RuntimeRequestId.make("first");
    expect(
      roomDeliveryDecision(chat, delivery, question, {
        environmentId,
        projection: {
          ...asking,
          runtimeRequests: [{ ...question, id: other }, question],
          turnItems: [{ ...asking.turnItems[0]!, requestId: other }, ...asking.turnItems],
        },
      }),
    ).toBeNull();
    expect(
      roomDeliveryDecision(
        chat,
        delivery,
        { ...question, blocking: false },
        { environmentId, projection: asking },
      ),
    ).toBeNull();
  },
);

describe("roomMentionQuery", () => {
  it("reads the handle being typed at the caret", () => {
    expect(roomMentionQuery("ask @Scou", 9, null)).toBe("scou");
    expect(roomMentionQuery("@", 1, null)).toBe("");
    expect(roomMentionQuery("ask @scout now", 10, null)).toBe("scout");
  });

  it("finds none outside a mention", () => {
    expect(roomMentionQuery("ask scout", 9, null)).toBeUndefined();
    expect(roomMentionQuery("mail me@scou", 12, null)).toBeUndefined();
    expect(roomMentionQuery("ask @scout now", 14, null)).toBeUndefined();
  });

  it("stays dismissed until the text or the caret changes", () => {
    const dismissed = { text: "ask @scou", caret: 9 };
    expect(roomMentionQuery("ask @scou", 9, dismissed)).toBeUndefined();
    expect(roomMentionQuery("ask @scout", 10, dismissed)).toBe("scout");
    expect(roomMentionQuery("ask @scou", 7, dismissed)).toBe("sc");
  });
});

describe("roomMentionDismissalAfter", () => {
  const dismissed = { text: "ask @cri", caret: 8 };

  it("holds while nothing moved", () => {
    expect(roomMentionDismissalAfter(dismissed, "ask @cri", 8)).toBe(dismissed);
  });

  it("ends at the first move, so returning to the same spot shows suggestions again", () => {
    const afterLeft = roomMentionDismissalAfter(dismissed, "ask @cri", 7);
    expect(afterLeft).toBeNull();
    expect(
      roomMentionQuery("ask @cri", 8, roomMentionDismissalAfter(afterLeft, "ask @cri", 8)),
    ).toBe("cri");
    expect(roomMentionDismissalAfter(dismissed, "ask @crit", 9)).toBeNull();
  });
});

describe("roomSends", () => {
  it("remembers a send on its way per room and tells its listeners", () => {
    let calls = 0;
    const stop = roomSends.subscribe(() => {
      calls += 1;
    });
    roomSends.set("env-mac:room-1", true);
    expect(roomSends.has("env-mac:room-1")).toBe(true);
    expect(roomSends.has("env-mac:room-2")).toBe(false);
    roomSends.set("env-mac:room-1", false);
    expect(roomSends.has("env-mac:room-1")).toBe(false);
    expect(calls).toBe(2);
    stop();
    roomSends.set("env-mac:room-1", false);
    expect(calls).toBe(2);
  });
});

describe("room send recovery", () => {
  const bots = ["b", "a"].map((id) => ({ id, handle: id, enabled: true, archivedAt: null }));
  const detail: MatterBotRoomDetail = {
    checksRecipients: true,
    acceptsContext: true,
    replyRevision: "a".repeat(64),
    messages: [],
    deliveries: [],
    room: {
      id: "discussion",
      title: "Review",
      memberIds: ["b", "a"],
      state: "running",
      controls: { revision: 1, heldBotIds: [] },
      maxMessages: 10,
      maxRounds: 3,
      used: 1,
      inFlight: 1,
      held: 0,
      lastSeq: 1,
      createdAt: "2026-12-10T00:00:00Z",
      lastMessageAt: null,
      lastMessagePreview: null,
      archivedAt: null,
    },
  };
  const input = { text: "ship it", recipientIds: ["b", "a"], heldIds: [] };
  const key = JSON.stringify(["env-mac", "session", "discussion"]);

  it("never falls back after a stale Stop or accepts a receipt from a sibling discussion", async () => {
    const environmentId = EnvironmentId.make("mac");
    const config = { baseUrl: "https://room.invalid", headers: {} };
    using post = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected request"));
    post.mockResolvedValueOnce(Response.json({ error: "conflict" }, { status: 409 }));
    await expect(
      matterBotRoomsApi.replies(
        config,
        detail.room.id,
        environmentId,
        "stop",
        detail.replyRevision,
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post.mock.calls[0]?.[0]).toBe(
      "https://room.invalid/api/mattr/native-bot-rooms/discussion/replies",
    );
    expect(post.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ environmentId, action: "stop", expectedRevision: detail.replyRevision }),
    );
    post.mockResolvedValueOnce(Response.json({ environmentId, roomId: "main", messageId: "post" }));
    await expect(
      matterBotRoomsApi.receipt(config, detail.room.id, {
        environmentId,
        clientNonce: "first",
      }),
    ).rejects.toThrow("Invalid room receipt");
    post.mockResolvedValueOnce(Response.json({ room: detail.room }));
    await matterBotRoomsApi.replies(config, detail.room.id, environmentId, "continue", undefined);
    expect(post.mock.calls[2]?.[0]).toBe(
      "https://room.invalid/api/mattr/native-bot-rooms/discussion/continue",
    );
  });

  it("rechecks the whole goal before asking any bot, even when room counters look idle", () => {
    const room: MatterBotRoom = { ...detail.room, state: "stopped", inFlight: 0 };
    const idle = { ...detail, goals: [], room };
    const goal = {
      expectedRevision: detail.replyRevision!,
      coordinatorId: "a",
      contributorIds: ["b"],
    };
    expect(canRunRoomGoal(goal, idle, bots)).toBe(true);
    expect(canRunRoomGoal(goal, { ...detail, room }, bots)).toBe(false);
    expect(canRunRoomGoal(goal, { ...idle, replyRevision: "b".repeat(64) }, bots)).toBe(false);
    const working: MatterBotRoomDetail = {
      ...idle,
      deliveries: [
        { id: "work", messageId: "old", botId: "b", state: "pending", threadId: null, runId: null },
      ],
    };
    expect(canRunRoomGoal(goal, working, bots)).toBe(false);
    expect(canRunRoomGoal(goal, idle, [{ ...bots[0]!, enabled: false }, bots[1]!])).toBe(false);
    expect(
      canRunRoomGoal(
        goal,
        { ...idle, room: { ...room, controls: { revision: 2, heldBotIds: ["a"] } } },
        bots,
      ),
    ).toBe(false);
    expect(canRunRoomGoal({ ...goal, coordinatorId: "b" }, idle, bots)).toBe(false);
    const oneRound = { ...idle, room: { ...room, maxRounds: 1 } };
    expect(canRunRoomGoal(goal, oneRound, bots)).toBe(false);
    expect(canRunRoomGoal({ ...goal, contributorIds: [] }, oneRound, bots)).toBe(true);
    expect(canRunRoomGoal(goal, { ...idle, room: { ...room, maxMessages: 1 } }, bots)).toBe(false);
  });

  it("keeps a lost goal separate from chat and rejects an acknowledgement with different roles", async () => {
    const config = { baseUrl: "https://room.invalid", headers: {} };
    const coordinatorId = "965f89f6-f0cb-497d-816d-8d99118033fe";
    const contributor = "38f4d229-1aca-4a63-8281-e3856dfc31ba";
    const request = {
      environmentId: EnvironmentId.make("env-mac"),
      expectedRevision: detail.replyRevision!,
      clientNonce: "c35e9171-183c-469a-886d-cfadf68de9d5",
      coordinatorId,
      contributorIds: [contributor],
      text: "Review @all",
    };
    const message = {
      id: "post",
      roomId: detail.room.id,
      speaker: "user",
      seq: 1,
      text: request.text,
      goalCoordinatorId: coordinatorId,
      recipients: [coordinatorId, contributor],
      parentId: null,
      createdAt: detail.room.createdAt,
    };
    const response = { environmentId: request.environmentId, message };
    using post = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected request"));
    post.mockResolvedValueOnce(
      Response.json(
        { ...response, message: { ...message, recipients: [contributor, coordinatorId] } },
        { status: 201 },
      ),
    );
    await expect(matterBotRoomsApi.goal(config, detail.room.id, request)).rejects.toThrow(
      "Invalid room goal acknowledgement",
    );
    roomSends.setGoal(key, request);
    expect(roomSends.pending().some((item) => item.key === key)).toBe(false);
    expect(roomSends.goal(JSON.stringify(["env-mac", "other", "discussion"]))).toBeUndefined();
    const original = roomSends.goal(key)!;
    roomSends.setGoal(key, undefined);
    post.mockResolvedValueOnce(Response.json(response, { status: 201 }));
    await expect(matterBotRoomsApi.goal(config, detail.room.id, original)).resolves.toEqual(
      message,
    );
    expect(post.mock.calls).toHaveLength(2);
    for (const [url, init] of post.mock.calls) {
      expect(url).toBe("https://room.invalid/api/mattr/native-bot-rooms/discussion/goals");
      expect(init?.body).toBe(JSON.stringify(request));
    }
  });

  it("only offers a choice for locally typed, bare stop commands during visible work", () => {
    const shortcut = (text: string) =>
      roomStopShortcut(text, detail.room, detail.replyRevision, true, false);
    expect(shortcut("stop")).toBe(true);
    expect(shortcut("/stop")).toBe(true);
    for (const text of [
      "@b stop",
      "stop @a",
      "don't stop",
      "stop the server",
      "> stop",
      "stop\n",
      "`stop`",
    ]) {
      expect(shortcut(text)).toBe(false);
    }
    expect(roomStopShortcut("stop", detail.room, undefined, true, false)).toBe(false);
    expect(roomStopShortcut("stop", detail.room, detail.replyRevision, false, false)).toBe(false);
    expect(roomStopShortcut("stop", detail.room, detail.replyRevision, true, true)).toBe(false);
    expect(
      roomStopShortcut("stop", { ...detail.room, inFlight: 0 }, detail.replyRevision, true, false),
    ).toBe(false);
    expect(
      roomStopShortcut(
        "stop",
        { state: "paused", inFlight: 0, held: 1 },
        detail.replyRevision,
        true,
        false,
      ),
    ).toBe(true);
  });

  it("keeps the original nonce through intervening edits and sends, settling only its own draft", () => {
    const target = matterBotRoomDraftRef(EnvironmentId.make("env-mac"), detail.room.id);
    const { setPrompt } = useComposerDraftStore.getState();
    setPrompt(target, input.text);
    const draft = currentRoomDraft(target)!;
    const first = roomSendAttempt(key, detail, bots, input, [], draft);
    const edited = roomSendAttempt(key, detail, bots, { ...input, text: "ship it now" }, [], {});
    roomSends.remember(first);
    roomSends.remember(edited);
    const nonce = first.request.clientNonce;
    expect(edited.request.clientNonce).not.toBe(nonce);
    expect(first.request.recipientIds).toEqual(["a", "b"]);
    expect(matchesRoomDraft(first, " ship it ", undefined, [])).toBe(true);
    expect(matchesRoomDraft(first, edited.request.text, undefined, [])).toBe(false);
    expect(canRetryRoomSend(first, detail, bots.toReversed())).toBe(true);
    expect(canRetryRoomSend(first, { ...detail, room: { ...detail.room, id: "main" } }, bots)).toBe(
      false,
    );
    expect(canRetryRoomSend(first, detail, [{ ...bots[0]!, enabled: false }, bots[1]!])).toBe(
      false,
    );
    roomSends.forget(edited);
    expect(roomSends.pending().find((item) => item.key === key)?.request.clientNonce).toBe(nonce);
    setPrompt(target, edited.request.text);
    clearSentRoomDraft(target, first, true);
    expect(readComposerDraftPrompt(target)).toBe(edited.request.text);
    setPrompt(target, input.text);
    clearSentRoomDraft(target, first, true);
    expect(readComposerDraftPrompt(target)).toBe(input.text);
    roomSends.forget(first);
    expect(roomSends.pending()).toEqual([]);
    const fresh = roomSendAttempt(key, detail, bots, input, [], currentRoomDraft(target)!);
    expect(fresh.request.clientNonce).not.toBe(nonce);
    clearSentRoomDraft(target, fresh, true);
    expect(readComposerDraftPrompt(target)).toBe("");
  });

  it("keeps quote, ordered file identities and only the originally disclosed waiting replies", () => {
    const waiting = {
      id: "held",
      messageId: "post",
      botId: "a",
      state: "held",
      threadId: null,
      runId: null,
    } as const;
    const paused = {
      ...detail,
      room: { ...detail.room, state: "paused", held: 1 },
      deliveries: [waiting],
    } as const;
    const file = {
      type: "file",
      id: "upload",
      name: "report.pdf",
      mimeType: "application/pdf",
      sizeBytes: 12,
    } as const;
    const request = { ...input, replyTo: "answer", attachments: [file], heldIds: ["held"] };
    const files = [{ id: "local" }];
    const original = roomSendAttempt(key, paused, bots, request, files, {});
    expect(matchesRoomDraft(original, input.text, "answer", files)).toBe(true);
    expect(matchesRoomDraft(original, input.text, "other", files)).toBe(false);
    expect(matchesRoomDraft(original, input.text, undefined, files)).toBe(false);
    expect(matchesRoomDraft(original, input.text, "answer", [{ id: "other" }])).toBe(false);
    expect(canRetryRoomSend(original, paused, bots)).toBe(true);
    expect(
      canRetryRoomSend(original, { ...paused, deliveries: [{ ...waiting, id: "other" }] }, bots),
    ).toBe(false);
    expect(
      canRetryRoomSend(original, { ...paused, room: { ...paused.room, state: "stopped" } }, bots),
    ).toBe(false);
    expect(
      canRetryRoomSend(
        original,
        { ...paused, room: { ...paused.room, controls: { revision: 2, heldBotIds: [] } } },
        bots,
      ),
    ).toBe(false);
    const { checksRecipients: _check, ...legacy } = paused;
    expect(canRetryRoomSend(original, legacy, bots)).toBe(false);
    const { replyRevision: _revision, ...downgrade } = paused;
    expect(canRetryRoomSend(original, downgrade, bots)).toBe(false);
    expect(original.request).toMatchObject({ ...request, recipientIds: ["a", "b"] });
  });
});

describe("completeRoomMention", () => {
  it("completes the handle being typed and leaves the caret after one space", () => {
    expect(completeRoomMention("ask @sc", 7, "scout")).toEqual({ text: "ask @scout ", caret: 11 });
  });

  it("replaces the whole handle when the caret sits inside it", () => {
    expect(completeRoomMention("@critic can you check?", 4, "critic")).toEqual({
      text: "@critic can you check?",
      caret: 8,
    });
    expect(completeRoomMention("ask @cri first", 6, "critic")).toEqual({
      text: "ask @critic first",
      caret: 12,
    });
  });
});

describe("roomReplySource", () => {
  it("shows an explicit human reply even directly below the source", () => {
    expect(roomReplySource([message("a1", "scout"), message("q2", "user", "a1")], 1)?.id).toBe(
      "a1",
    );
  });

  it("needs no quote when the reply follows its source", () => {
    const messages = [message("q1", "user"), message("a1", "scout", "q1")];
    expect(roomReplySource(messages, 1)).toBeNull();
  });

  it("needs no quote when only other answers to the same message sit between", () => {
    const messages = [
      message("q1", "user"),
      message("a1", "scout", "q1"),
      message("a2", "builder", "q1"),
    ];
    expect(roomReplySource(messages, 2)).toBeNull();
  });

  it("quotes the source once a newer request sits between", () => {
    const messages = [
      message("q1", "user"),
      message("a1", "scout", "q1"),
      message("q2", "user"),
      message("a2", "builder", "q1"),
    ];
    expect(roomReplySource(messages, 3)?.id).toBe("q1");
  });

  it("quotes a bot's message when a hand-off's answer comes late", () => {
    const messages = [
      message("q1", "user"),
      message("a1", "scout", "q1"),
      message("a2", "critic", "q1"),
      message("a3", "builder", "a1"),
    ];
    expect(roomReplySource(messages, 3)?.id).toBe("a1");
  });

  it("quotes nothing for the user, a post with no source, or a source not loaded", () => {
    const messages = [
      message("q2", "user"),
      message("p1", "scout"),
      message("a1", "builder", "q0"),
    ];
    expect(roomReplySource(messages, 0)).toBeNull();
    expect(roomReplySource(messages, 1)).toBeNull();
    expect(roomReplySource(messages, 2)).toBeNull();
  });
});

describe("roomMessageAudience", () => {
  it("has no line for a message every member heard", () => {
    expect(roomMessageAudience(["b", "a"], ["a", "b"])).toBeNull();
    expect(roomMessageAudience([], ["a", "b"])).toBeNull();
  });

  it("names the recipients of a message only some members heard", () => {
    expect(roomMessageAudience(["a"], ["a", "b"])).toEqual(["a"]);
  });

  it("keeps the line when the room has as many members but not the same ones", () => {
    expect(roomMessageAudience(["a", "b"], ["a", "c"])).toEqual(["a", "b"]);
  });

  it("keeps the line when a member joined after the message", () => {
    expect(roomMessageAudience(["a", "b"], ["a", "b", "c"])).toEqual(["a", "b"]);
  });
});

describe("roomAudienceNames", () => {
  const names: Record<string, string> = { a: "Scout", b: "Builder" };
  it("resolves names in order and counts the ones that are gone", () => {
    expect(roomAudienceNames(["b", "gone", "a", "also-gone"], (id) => names[id])).toEqual({
      names: ["Builder", "Scout"],
      former: 2,
    });
  });
});

describe("roomRoster", () => {
  const bot = (id: string, enabled = true, archivedAt: string | null = null) => ({
    id,
    enabled,
    archivedAt,
  });

  it("lists members in the room's order with who a message can reach", () => {
    const roster = roomRoster(
      ["c", "a", "b", "d"],
      [bot("a"), bot("b", false), bot("d")],
      [bot("c", true, "2026-12-01T00:00:00.000Z")],
      ["d"],
    );
    expect(roster.map((m) => [m.id, m.availability])).toEqual([
      ["c", "retired"],
      ["a", "active"],
      ["b", "paused"],
      ["d", "held"],
    ]);
    expect(roster[0]!.bot?.id).toBe("c");
  });

  it("calls a member with no bot behind it retired", () => {
    expect(roomRoster(["gone"], [bot("a")], [])).toEqual([
      { id: "gone", bot: null, availability: "retired" },
    ]);
  });
});

describe("room search", () => {
  it("finds a post once across its text, author, and files without matching routing or quoted text", () => {
    const posts = [
      { id: "a", text: "Draft [v2]", speaker: "user", recipients: ["bot-id"] },
      { id: "b", text: "Review ready", speaker: "bot-id", parentId: "a" },
      {
        id: "c",
        text: "See attached",
        speaker: "user",
        attachments: [
          {
            type: "file" as const,
            id: "file-1",
            name: "Review [v2].pdf",
            sizeBytes: 42,
            mimeType: "application/pdf",
          },
        ],
      },
    ];
    const find = (query: string) =>
      roomSearchMatches(posts, query, (id) => (id === "user" ? "You" : "Review Bot @scout")).map(
        (post) => post.id,
      );
    expect(find("  [V2] ")).toEqual(["a", "c"]);
    expect(find("review")).toEqual(["b", "c"]);
    expect(find("@SCOUT")).toEqual(["b"]);
    expect(find("you")).toEqual(["a", "c"]);
    expect(find("bot-id")).toEqual([]);
    expect(find("  ")).toEqual([]);
  });
});

it("keeps room post pins local to the exact host and room, even when the post is missing", () => {
  const other = [
    botPinKey("a:b", "c"),
    roomPostPins("a", "b:c", []).key("post"),
    roomPostPins("a:b", "c2", []).key("post"),
  ];
  const scoped = (pins: readonly string[]) => roomPostPins("a:b", "c", pins);
  const saved = withBotPin(other, scoped(other).key("post"), true);
  expect([...scoped(other).ids]).toEqual([]);
  const post = { roomId: "c", id: "post", text: "private" };
  expect(scoped(saved).rows([{ ...post, roomId: "c2" }])).toEqual([
    { id: "post", post: undefined },
  ]);
  expect(scoped(saved).rows([post])).toEqual([{ id: "post", post }]);
  expect(saved).toEqual([...other, 'room-post:["a:b","c"]:post']);
  expect(withBotPin(saved, scoped(saved).key("post"), false)).toEqual(other);
});

it("runs one speaker's consecutive messages together until the time, the speaker or New replies parts them", () => {
  const post = (seq: number, speaker: string, minutes: number) => ({
    seq,
    speaker,
    createdAt: new Date(Date.UTC(2026, 11, 23, 9, minutes)).toISOString(),
  });
  const posts = [
    post(1, "user", 0),
    post(2, "rex", 1),
    post(3, "rex", 1),
    post(4, "milo", 1),
    post(5, "milo", 1),
    post(6, "milo", 55),
  ];
  const joined = (firstUnread?: number) =>
    roomMessageRuns(posts, firstUnread).map(
      (run) => `${run.joinsPrevious ? "<" : ""}${run.joinsNext ? ">" : ""}`,
    );
  expect(joined()).toEqual(["", ">", "<", ">", "<", ""]);
  expect(joined(3)).toEqual(["", "", "", ">", "<", ""]);
  expect(roomMessageRuns(posts).map((run) => run.opensCluster)).toEqual([
    true,
    false,
    false,
    false,
    false,
    true,
  ]);
});
