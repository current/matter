import { botPinKey, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  EnvironmentId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RunId,
  RuntimeRequestId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import { matterRoomThreadId, type MatterBotRoomDetail } from "@t3tools/contracts/matterBotRooms";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import type {
  OrchestrationV2ThreadShell,
  OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { describe, expect, it } from "vite-plus/test";

import { makeRawThreadShell } from "../../../../../test-fixtures";
import {
  canRetrySubmission,
  canRunRoomGoal,
  roomReceiptDecision,
  receiptUnavailable,
  roomRosterKey,
  roomStopShortcut,
  sameRoomDraft,
} from "./roomSubmission";
import {
  liveRoomThread,
  roomDeliveryActivity,
  roomDeliveryDecision,
  roomDeliveryStillCurrent,
  roomDeliveryThread,
} from "./roomDelivery";
import {
  completeMention,
  giveBackDraft,
  mentionOptions,
  mentionQuery,
  nearestMember,
  putBackDraft,
  replaceMention,
  roomAudienceNames,
  roomDraftRouting,
  roomMessageAudience,
  roomPostPins,
  roomReplySources,
  roomSendGate,
  roomSearch,
  roomSendNonce,
  roomStackHeights,
} from "./roomText";

const members = [
  { handle: "ravi", name: "Ravi" },
  { handle: "scout", name: "Scout" },
];

describe("room mentions", () => {
  it("reads the handle being typed at the caret", () => {
    expect(mentionQuery("ask @ra", 7)).toBe("ra");
    expect(mentionQuery("@", 1)).toBe("");
    expect(mentionQuery("mail me@ra", 10)).toBeNull();
    expect(mentionQuery("ask @ra now", 11)).toBeNull();
  });

  it("completes the handle and moves the caret after it", () => {
    expect(completeMention("ask @ra please", 7, "ravi")).toEqual({
      text: "ask @ravi please",
      caret: 10,
    });
  });

  it("replaces the whole handle when the caret stands inside it", () => {
    expect(completeMention("ask @builder now", 8, "builder")).toEqual({
      text: "ask @builder now",
      caret: 13,
    });
    expect(completeMention("@scuot", 3, "scout")).toEqual({ text: "@scout ", caret: 7 });
    // The line break after the handle is not the space the new one brings.
    expect(completeMention("ask @bui\nthen ship", 6, "builder")).toEqual({
      text: "ask @builder \nthen ship",
      caret: 13,
    });
    // Words after the handle stay, and a handle typed at the end gains only its space.
    expect(completeMention("@ra, then", 3, "ravi").text).toBe("@ravi , then");
    expect(completeMention("hi @ra", 6, "ravi")).toEqual({ text: "hi @ravi ", caret: 9 });
  });

  it("offers matching members, then Everyone", () => {
    expect(mentionOptions("", members, "Everyone").map((option) => option.handle)).toEqual([
      "ravi",
      "scout",
      "all",
    ]);
    expect(mentionOptions("s", members, "Everyone").map((option) => option.handle)).toEqual([
      "scout",
    ]);
    expect(mentionOptions(null, members, "Everyone")).toEqual([]);
  });

  const room = [
    { id: "a", handle: "scout", name: "Scout", enabled: true },
    { id: "b", handle: "builder", name: "Builder", enabled: true },
    { id: "c", handle: "critic", name: "Critic", enabled: true },
  ];

  it("routes a draft as the server will, and names a handle that matches nobody", () => {
    expect(roomDraftRouting("ship it", room, 0)).toMatchObject({
      recipientIds: ["a", "b", "c"],
      unknown: [],
      everyone: true,
      nobody: false,
    });
    expect(roomDraftRouting("ship it", room, 0, [], "mentions").nobody).toBe(true);
    expect(roomDraftRouting("ship it", room, 0, [], "a").recipientIds).toEqual(["a"]);
    expect(roomDraftRouting("@all", room, 0, [], "a").everyone).toBe(true);
    expect(roomDraftRouting("ship it", room, 0, ["a"], "a").recipientIds).toEqual([]);
    expect(roomDraftRouting("@critic look", room, 0)).toMatchObject({
      recipientIds: ["c"],
      unknown: [],
      everyone: false,
    });
    expect(roomDraftRouting("@critic look", room, 0, ["c"])).toMatchObject({
      recipientIds: [],
      nobody: true,
      everyone: false,
    });
    expect(roomDraftRouting("@all", room, 0, ["c"])).toMatchObject({
      recipientIds: ["a", "b"],
      nobody: false,
      everyone: false,
      readers: 1,
    });
    // A typo reaches everyone unless the composer holds it back.
    expect(roomDraftRouting("@crtiic look", room, 0)).toMatchObject({
      recipientIds: ["a", "b", "c"],
      unknown: ["crtiic"],
    });
    expect(roomDraftRouting("@scout and @crtiic", room, 0)).toMatchObject({
      recipientIds: ["a"],
      unknown: ["crtiic"],
    });
  });

  it("skips paused and retired bots, and says when nobody is left", () => {
    const paused = room.map((bot) => (bot.id === "c" ? { ...bot, enabled: false } : bot));
    expect(roomDraftRouting("ship it", paused, 0)).toMatchObject({
      recipientIds: ["a", "b"],
      everyone: false,
      nobody: false,
    });
    // A paused bot's handle reaches nobody, so it is held like a typo.
    expect(roomDraftRouting("@critic look", paused, 0).unknown).toEqual(["critic"]);
    expect(roomDraftRouting("ship it", room, 1).everyone).toBe(false);
    expect(
      roomDraftRouting(
        "ship it",
        room.map((bot) => ({ ...bot, enabled: false })),
        0,
      ),
    ).toMatchObject({ recipientIds: [], nobody: true });
  });

  it("suggests the member a mistyped handle meant", () => {
    expect(nearestMember("crtiic", room)?.handle).toBe("critic");
    expect(nearestMember("bui", room)?.handle).toBe("builder");
    expect(nearestMember("types", room)).toBeNull();
    expect(nearestMember("x", [{ handle: "ab" }])).toBeNull();
  });

  it("never suggests a handle the room reads as everyone", () => {
    expect(nearestMember("rom", [{ handle: "room" }, { handle: "ravi" }])).toBeNull();
  });

  it("rewrites every mention of a handle and nothing else", () => {
    expect(
      replaceMention("@Crtiic look, then @crtiic again; mail x@crtiic.com", "crtiic", "critic"),
    ).toBe("@critic look, then @critic again; mail x@crtiic.com");
  });
});

describe("a past message's recipients", () => {
  it("shows no line only when the recipients are exactly today's members", () => {
    expect(roomMessageAudience(["a", "b"], ["b", "a"])).toBeNull();
    expect(roomMessageAudience(["a"], ["a", "b"])).toEqual(["a"]);
    // One member was replaced since: the count matches, the bots don't.
    expect(roomMessageAudience(["a", "b"], ["a", "c"])).toEqual(["a", "b"]);
    expect(roomMessageAudience([], ["a", "b"])).toBeNull();
  });

  it("names the bots it still knows and counts the ones it doesn't", () => {
    const nameOf = (id: string) => ({ a: "@ana", b: "@ben" })[id];
    expect(roomAudienceNames(["a", "x", "b", "y", "a"], nameOf)).toEqual({
      names: ["@ana", "@ben"],
      former: 2,
    });
  });
});

describe("sending from the room's field", () => {
  const bot = (id: string, handle: string) => ({ id, handle, name: handle, enabled: true });
  const room = [bot("s", "scout"), bot("b", "builder"), bot("c", "critic")];
  const draft = { ready: true, hostChecks: true, sending: false, empty: false, nobody: false };

  it("says how many active bots a narrowed draft leaves out", () => {
    expect(roomDraftRouting("@scout look at this", room, 0).unaddressed).toBe(2);
    expect(roomDraftRouting("@scout @scout and @builder", room, 0).unaddressed).toBe(1);
    expect(roomDraftRouting("look at this", room, 0).unaddressed).toBe(0);
    expect(roomDraftRouting("@all look at this", room, 0).unaddressed).toBe(0);
    // A paused member is not sent it, and can read it all the same.
    const [scout, ...rest] = room;
    const paused = [{ ...scout!, enabled: false }, ...rest];
    const routing = roomDraftRouting(`@${rest[0]!.handle} look at this`, paused, 0);
    expect([routing.unaddressed, routing.readers]).toEqual([1, 2]);
  });

  it("holds every send to a machine that can't check it, to one bot or to the room", () => {
    for (const text of ["@critic is the rollback written yet?", "is the rollback written yet?"]) {
      const { unknown } = roomDraftRouting(text, room, 0);
      const old = { ...draft, hostChecks: false, unknown: unknown.length, flagged: unknown.length };
      expect(roomSendGate(old)).toEqual({
        outdated: true,
        sendable: false,
        ready: false,
        held: false,
      });
      expect(roomSendGate({ ...old, hostChecks: true })).toMatchObject({
        outdated: false,
        ready: true,
      });
    }
    // The update note stands in for the typo note: sending anyway is not on offer either.
    expect(roomSendGate({ ...draft, hostChecks: false, unknown: 1, flagged: 1 })).toMatchObject({
      held: false,
      sendable: false,
    });
    // Before the bots are read, and with nobody to hear it, the To line says why instead.
    expect(
      roomSendGate({ ...draft, hostChecks: false, ready: false, unknown: 0, flagged: 0 }),
    ).toMatchObject({ outdated: false, ready: false });
    expect(
      roomSendGate({ ...draft, hostChecks: false, nobody: true, unknown: 0, flagged: 0 }),
    ).toMatchObject({ outdated: false, ready: false });
  });

  it("holds a typo until it is fixed, but lets it be sent on purpose", () => {
    expect(roomSendGate({ ...draft, unknown: 1, flagged: 1 })).toEqual({
      outdated: false,
      sendable: true,
      ready: false,
      held: true,
    });
    // A handle still being typed is not flagged yet, and Send waits for it all the same.
    expect(roomSendGate({ ...draft, unknown: 1, flagged: 0 })).toMatchObject({
      ready: false,
      held: false,
    });
    expect(roomSendGate({ ...draft, sending: true, unknown: 0, flagged: 0 }).ready).toBe(false);
  });

  it("keeps a refused message and the draft typed meanwhile apart, each with its own bots", () => {
    const first = "@scout is Friday still fine?";
    const second = "@builder who owns the changelog?";
    // The machine answers 409 to the first while the second is in the field.
    const refused = giveBackDraft(second, [], first);
    expect(refused).toEqual({ text: second, unsent: [first] });
    expect(roomDraftRouting(refused.text, room, 0).recipientIds).toEqual(["b"]);
    // Put Back trades them: neither text is merged into the other, and the audience follows.
    const traded = putBackDraft(refused.text, refused.unsent);
    expect(traded).toEqual({ text: first, unsent: [second] });
    expect(roomDraftRouting(traded!.text, room, 0).recipientIds).toEqual(["s"]);
    expect(putBackDraft(traded!.text, traded!.unsent)).toEqual(refused);
    // With an empty field the refused message simply comes back, and nothing waits.
    expect(giveBackDraft("", [], first)).toEqual({ text: first, unsent: [] });
    expect(putBackDraft("  ", [first, second])).toEqual({ text: first, unsent: [second] });
    expect(putBackDraft(second, [])).toBeNull();
  });

  it("reuses a message's nonce until it goes through, across another send", () => {
    const nonces = new Map<string, string>();
    let made = 0;
    const make = () => `nonce-${++made}`;
    // The answer to the first try is lost, so its nonce stays.
    const withFile = (id: string) =>
      roomSendNonce(nonces, "see this", ["s"], make, ["answer", id]).nonce;
    const first = withFile("upload");
    expect(withFile("upload")).toBe(first);
    expect(withFile("other")).not.toBe(first);
    const lost = roomSendNonce(nonces, "ship it", ["s", "b"], make);
    // Another message is sent, and goes through, meanwhile.
    const other = roomSendNonce(nonces, "who owns the changelog?", ["b"], make);
    // It waits under Not sent with a line break typed after it.
    other.sent(["ship it\n"]);
    const retry = roomSendNonce(nonces, "ship it", ["b", "s"], make);
    expect(retry.nonce).toBe(lost.nonce);
    expect(other.nonce).not.toBe(lost.nonce);
    // The same words to other bots are another message.
    expect(roomSendNonce(nonces, "ship it", ["s"], make).nonce).not.toBe(lost.nonce);
    // Once it went through, saying it again is a new message too.
    retry.sent([]);
    expect(roomSendNonce(nonces, "ship it", ["s", "b"], make).nonce).not.toBe(lost.nonce);
  });

  it("gives the same words a new nonce once the first try was given up", () => {
    const nonces = new Map<string, string>();
    let made = 0;
    const make = () => `nonce-${++made}`;
    // The answer is lost, the draft comes back, and it is rewritten into another message.
    const lost = roomSendNonce(nonces, "@scout go ahead", ["s"], make);
    roomSendNonce(nonces, "@scout wait for the review", ["s"], make).sent([]);
    // Typed again later, the same words are a new instruction, not the one the Mac may hold.
    expect(roomSendNonce(nonces, "@scout go ahead", ["s"], make).nonce).not.toBe(lost.nonce);
  });

  it("offers Stop only for the exact locally typed shortcut with visible guarded work", () => {
    const revision = "a".repeat(64);
    expect(roomStopShortcut("stop", true, false, revision)).toBe(true);
    expect(roomStopShortcut("/stop", true, false, revision)).toBe(true);
    for (const text of ["@scout stop", "stop the server", "stop\n", "`stop`", "Stop"]) {
      expect(roomStopShortcut(text, true, false, revision)).toBe(false);
    }
    expect(roomStopShortcut("stop", true, true, revision)).toBe(false);
    expect(roomStopShortcut("stop", false, false, revision)).toBe(false);
    expect(roomStopShortcut("stop", true, false, undefined)).toBe(false);
  });

  it("only allows deliberate retries after a scoped negative receipt or transport loss", () => {
    const host = EnvironmentId.make("here");
    const miss = { environmentId: host, roomId: "main", messageId: null };
    expect(roomReceiptDecision(host, "main", miss, "retry")).toBe("retry");
    expect(roomReceiptDecision(host, "main", receiptUnavailable, "retry")).toBe("retry");
    expect(roomReceiptDecision(host, "main", receiptUnavailable, "reconnect")).toBe("invalid");
    expect(roomReceiptDecision(host, "main", miss, "check")).toBe("unconfirmed");
    expect(roomReceiptDecision(host, "main", miss, "reconnect")).toBe("unconfirmed");
    expect(roomReceiptDecision(host, "main", { ...miss, messageId: "saved" }, "retry")).toBe(
      "confirmed",
    );
    expect(roomReceiptDecision(host, "other", miss, "retry")).toBe("invalid");
    expect(
      roomReceiptDecision(
        host,
        "main",
        { ...miss, environmentId: "other", messageId: "saved" },
        "retry",
      ),
    ).toBe("invalid");
    expect(roomReceiptDecision(host, "main", { ...miss, messageId: "" }, "retry")).toBe("invalid");
  });

  const waitingRoom: MatterBotRoomDetail = {
    room: {
      id: "main",
      title: "Main",
      memberIds: room.map((bot) => bot.id),
      state: "paused",
      controls: { revision: 4, heldBotIds: [] },
      maxMessages: 3,
      maxRounds: 1,
      used: 3,
      inFlight: 0,
      held: 1,
      lastSeq: 4,
      lastMessageAt: null,
      lastMessagePreview: null,
      createdAt: "",
      archivedAt: null,
    },
    messages: [],
    checksRecipients: true,
    acceptsContext: true,
    replyRevision: "a".repeat(64),
    deliveries: [
      {
        id: "waiting",
        messageId: "prior",
        botId: "s",
        state: "held",
        threadId: null,
        runId: null,
      },
    ],
  };
  it("requires a current, idle discussion and enough rounds for every selected goal reply", () => {
    const members = room.map((bot) => ({ ...bot, archivedAt: null }));
    const detail: MatterBotRoomDetail = {
      ...waitingRoom,
      goals: [],
      room: { ...waitingRoom.room, state: "stopped", held: 0, maxMessages: 2, maxRounds: 2 },
      deliveries: [],
    };
    const input = {
      environmentId: EnvironmentId.make("here"),
      clientNonce: "original",
      text: "@all review",
      expectedRevision: detail.replyRevision!,
      coordinatorId: "s",
      contributorIds: ["b"],
    };
    expect(canRunRoomGoal(input, detail, members)).toBe(true);
    expect(canRunRoomGoal(input, { ...detail, replyRevision: "b".repeat(64) }, members)).toBe(
      false,
    );
    expect(canRunRoomGoal(input, { ...detail, deliveries: waitingRoom.deliveries }, members)).toBe(
      false,
    );
    expect(canRunRoomGoal({ ...input, contributorIds: ["s"] }, detail, members)).toBe(false);
    expect(canRunRoomGoal({ ...input, contributorIds: ["b", "c"] }, detail, members)).toBe(false);
    const held = {
      ...detail,
      room: { ...detail.room, controls: { revision: 5, heldBotIds: ["b"] } },
    };
    expect(canRunRoomGoal(input, held, members)).toBe(false);
    const single = { ...detail, room: { ...detail.room, maxRounds: 1 } };
    expect(canRunRoomGoal(input, single, members)).toBe(false);
    expect(canRunRoomGoal({ ...input, contributorIds: [] }, single, members)).toBe(true);
  });

  it("binds a retry to the original files, quote, members and waiting replies", () => {
    const detail = waitingRoom;
    const file = {
      id: "file",
      type: "file" as const,
      name: "review.pdf",
      sizeBytes: 13,
      mimeType: "application/pdf",
      fileUri: "file:///review.pdf",
    };
    const context = { replyTo: "prior", files: [file] };
    const attempt = {
      roomId: "main",
      text: "Review",
      recipientIds: ["b", "c", "s"],
      heldIds: ["waiting"],
      nonce: "original",
      context,
      roster: roomRosterKey(detail, room),
    };
    expect(sameRoomDraft(attempt, "Review", context)).toBe(true);
    expect(sameRoomDraft(attempt, "Edited", context)).toBe(false);
    expect(sameRoomDraft(attempt, "Review", { ...context, replyTo: "other" })).toBe(false);
    expect(sameRoomDraft(attempt, "Review", { ...context, files: [{ ...file, id: "new" }] })).toBe(
      false,
    );
    expect(canRetrySubmission(attempt, detail, [...room].reverse())).toBe(true);
    expect(
      canRetrySubmission(
        attempt,
        detail,
        room.map((member) => ({ ...member, enabled: member.id !== "b" })),
      ),
    ).toBe(false);
    expect(
      canRetrySubmission(
        attempt,
        { ...detail, deliveries: [{ ...detail.deliveries[0]!, id: "new" }] },
        room,
      ),
    ).toBe(false);
    expect(
      canRetrySubmission(attempt, { ...detail, room: { ...detail.room, state: "stopped" } }, room),
    ).toBe(false);
    expect(
      canRetrySubmission(
        attempt,
        { ...detail, room: { ...detail.room, controls: { revision: 5, heldBotIds: [] } } },
        room,
      ),
    ).toBe(false);
    expect(
      canRetrySubmission(attempt, { ...detail, room: { ...detail.room, id: "other" } }, room),
    ).toBe(false);
    expect(
      canRetrySubmission(
        attempt,
        { room: detail.room, messages: [], deliveries: detail.deliveries },
        room,
      ),
    ).toBe(false);
  });

  it("keeps Put Back, a mention, the first fix and the override over the keyboard", () => {
    const panels = { unsent: 0, outdated: 0, mentions: 4, mentionRow: 44, held: true } as const;
    const typos = { ...panels, note: 60, fixes: 3, fixRow: 44, anyway: 44 };
    // Room to spare: every fix shows, and the mentions take what is left.
    expect(roomStackHeights({ ...typos, room: 600 })).toEqual({
      scrolls: false,
      mentionHeight: 44 * 4.5 + 4,
      fixHeight: 60 + 44 * 3,
    });
    expect(roomStackHeights({ ...typos, room: 328 })).toEqual({
      scrolls: false,
      mentionHeight: 44 + 32,
      fixHeight: 60 + 44 * 3,
    });
    // A refused message above them: the fixes give way to one, the mentions to one row, and
    // all of it still fits.
    const worst = roomStackHeights({ ...typos, unsent: 104, room: 328 });
    expect(worst).toEqual({ scrolls: false, mentionHeight: 44, fixHeight: 60 + 44 + 8 });
    expect(104 + worst.mentionHeight + worst.fixHeight + 44 + 8 * 3).toBe(328);
    // Accessibility sizes: the least no longer fits, so the stack scrolls and nothing is cut
    // below a whole row.
    expect(
      roomStackHeights({
        ...typos,
        unsent: 146,
        mentionRow: 64,
        note: 130,
        fixRow: 57,
        anyway: 96,
        room: 218,
      }),
    ).toEqual({ scrolls: true, mentionHeight: 64, fixHeight: 130 + 57 });
    // Nothing to fix: the mentions have the room to themselves.
    expect(
      roomStackHeights({
        ...panels,
        held: false,
        note: 60,
        fixes: 0,
        fixRow: 44,
        anyway: 0,
        room: 120,
      }),
    ).toEqual({ scrolls: false, mentionHeight: 112, fixHeight: 60 });
  });
});

it("keeps late replies linked to the earlier post in this room, even after another late reply", () => {
  const post = (id: string, speaker: string, parentId: string | null = null) => ({
    id,
    roomId: "here",
    speaker,
    parentId,
  });
  const first = post("first", "user");
  const direct = post("direct", "scout", first.id);
  const quotes = roomReplySources("here", [
    { ...post("elsewhere", "user"), roomId: "other" },
    first,
    direct,
    post("also-direct", "builder", first.id),
    post("question", "user", "also-direct"),
    post("late", "scout", first.id),
    post("later", "builder", first.id),
    post("hand-off", "builder", direct.id),
    post("missing", "user", "elsewhere"),
    post("partial", "scout", "unloaded"),
  ]);
  expect(quotes.has("direct")).toBe(false);
  expect(quotes.has("also-direct")).toBe(false);
  expect(quotes.get("question")?.id).toBe("also-direct");
  expect(quotes.get("late")).toBe(first);
  expect(quotes.get("later")).toBe(first);
  expect(quotes.get("hand-off")).toBe(direct);
  expect(quotes.get("missing")).toBeNull();
  expect(quotes.get("partial")).toBeNull();
});

describe("room search", () => {
  it("keeps the exact hit as history grows on either side and steps between matching posts only", () => {
    const posts = [
      { id: "a", text: "Outline", speaker: "retired" },
      { id: "b", text: "Copy ready", speaker: "user" },
      {
        id: "c",
        text: "Update",
        speaker: "user",
        attachments: [
          {
            type: "file" as const,
            id: "file-1",
            name: "Copy.pdf",
            sizeBytes: 42,
            mimeType: "application/pdf",
          },
        ],
      },
      { id: "d", text: "Looks good", speaker: "user" },
      { id: "e", text: "Copy approved", speaker: "retired" },
    ];
    const author = (speaker: string) => (speaker === "retired" ? "Editor @copy" : "You");
    const initial = roomSearch(posts.slice(1, 3), " COPY ", null, author);
    expect(initial.post?.id).toBe("c");
    expect(initial.hint).toBe("Copy.pdf");
    expect(initial.attachmentId).toBe("file-1");
    expect(roomSearch(posts, "Update", "c", author).attachmentId).toBeNull();
    const refreshed = roomSearch(posts, "copy", initial.post!.id, author);
    expect(refreshed).toMatchObject({
      count: 4,
      active: 2,
      previous: "b",
      next: "e",
      post: { id: "c" },
    });
    expect(roomSearch(posts, "copy", refreshed.next, author).next).toBe("a");
    expect(roomSearch(posts, "@copy", "a", author).previous).toBe("e");
    expect(roomSearch(posts, "missing", "a", author)).toMatchObject({
      count: 0,
      next: null,
      previous: null,
    });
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

describe.each(["legacy Main", "discussion"])("room delivery decisions in %s", (kind) => {
  const environmentId = EnvironmentId.make("mac");
  const roomId = "1836ac96-46ff-4711-956a-79dfa34f2498";
  const botId = "b75164d7-2850-4141-860a-2398abe66dbd";
  const mainThreadId = matterBotMainThreadId(botId);
  const discussionId = matterRoomThreadId(roomId, botId);
  const threadId = kind === "legacy Main" ? mainThreadId : discussionId;
  const bot = { id: botId, mainThreadId, enabled: true, archivedAt: null };
  const runId = RunId.make("reply");
  const delivery = {
    id: "delivery",
    messageId: "post",
    botId: bot.id,
    threadId,
    runId,
    state: "dispatched",
  } as const;
  const ref = roomDeliveryThread(environmentId, roomId, bot, delivery);
  const main = makeRawThreadShell({ id: mainThreadId });
  const receiving = { ...main, id: threadId, status: "waiting", lastVisitedAt: null } as const;
  const { projectId, createdAt } = main;
  const request = {
    id: RuntimeRequestId.make("ask"),
    nodeId: NodeId.make("node"),
    createdAt,
    kind: "command",
    providerTurnId: null,
    nativeRequestRef: null,
    status: "pending",
    responseCapability: { type: "live", providerSessionId: ProviderSessionId.make("session") },
    resolvedAt: null,
  } as const;
  const activity = (changes: Partial<OrchestrationV2ThreadShell>) =>
    roomDeliveryActivity(
      liveRoomThread(
        ref,
        roomId,
        bot.id,
        projectId,
        presentThreadShell(environmentId, {
          ...receiving,
          pendingRuntimeRequest: request,
          ...changes,
        }),
        presentThreadShell(environmentId, main),
      ),
      delivery,
    );

  it("only considers the exact live target and a possible blocking request on this run", () => {
    expect(ref).toEqual({ environmentId, threadId });
    expect(
      roomDeliveryThread(environmentId, roomId, bot, { ...delivery, state: "pending" }),
    ).toBeNull();
    expect(
      roomDeliveryThread(environmentId, roomId, bot, { ...delivery, threadId: "topic" }),
    ).toBeNull();
    expect(roomDeliveryThread(environmentId, roomId, bot, { ...delivery, runId: null })).toBeNull();
    expect(activity({ activeRunId: runId, pendingRuntimeRequest: null })).toBe("typing");
    expect(activity({ activeRunId: RunId.make("other") })).toBeNull();
    expect(activity({ status: "completed" })).toBeNull();
    expect(activity({ projectId: ProjectId.make("moved") })).toBeNull();
    expect(activity({ pendingRuntimeRequest: { ...request, userOnly: true } })).toBeNull();
    expect(activity({ pendingRuntimeRequest: { ...request, blocking: false } })).toBeNull();
    expect(
      activity({
        lineage: {
          ...main.lineage,
          parentThreadId: mainThreadId,
          relationshipToParent: "subagent",
        },
      }),
    ).toBeNull();
    expect(activity({})).toMatchObject({ thread: ref, roomId, botId, pending: request });
    const missed = { ...delivery, state: "failed" } as const;
    expect(roomDeliveryThread(environmentId, roomId, bot, missed)).toEqual(ref);
    expect(roomDeliveryStillCurrent([missed], delivery)).toBe(false);
    expect(roomDeliveryStillCurrent([{ ...missed, id: "retry" }], missed)).toBe(false);
    expect(roomDeliveryStillCurrent([{ ...delivery, runId: "continuation" }], delivery)).toBe(
      false,
    );
    expect(roomDeliveryStillCurrent([{ ...delivery }], delivery)).toBe(true);
    expect(
      roomDeliveryThread(environmentId, roomId, bot, { ...missed, threadId: null }),
    ).toBeNull();
    const otherHost = EnvironmentId.make("another-mac");
    expect(
      liveRoomThread(
        ref,
        roomId,
        botId,
        null,
        presentThreadShell(otherHost, receiving),
        presentThreadShell(environmentId, main),
      ),
    ).toBeNull();
    if (kind === "discussion") {
      const sibling = "83389f99-aa0b-43c2-a28a-d28e876b7f6c";
      expect(roomDeliveryThread(environmentId, sibling, bot, delivery)).toBeNull();
      expect(roomDeliveryThread(environmentId, sibling, bot, missed)).toBeNull();
      const shell = presentThreadShell(environmentId, receiving);
      expect(
        liveRoomThread(ref, roomId, botId, null, shell, presentThreadShell(otherHost, main)),
      ).toBeNull();
      expect(
        liveRoomThread(
          ref,
          roomId,
          botId,
          null,
          shell,
          presentThreadShell(environmentId, { ...main, projectId: ProjectId.make("moved") }),
        ),
      ).toBeNull();
    }
  });

  it("matches the request item, live run and exact room prompt before linking to a decision", () => {
    const run = {
      id: runId,
      threadId,
      ordinal: 1,
      providerInstanceId: main.providerInstanceId,
      modelSelection: main.modelSelection,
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
    const base = {
      id: TurnItemId.make("item"),
      threadId,
      runId,
      nodeId: request.nodeId,
      requestId: request.id,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "waiting",
      title: null,
      startedAt: createdAt,
      completedAt: null,
      updatedAt: createdAt,
    } as const;
    const item = {
      ...base,
      type: "approval_request",
      requestKind: request.kind,
      prompt: "private command",
    } as const;
    const projection = {
      thread: receiving,
      runs: [run],
      runtimeRequests: [request],
      turnItems: [item],
      attempts: [],
      nodes: [],
      subagents: [],
      providerSessions: [],
      providerThreads: [],
      providerTurns: [],
      messages: [],
      plans: [],
      checkpointScopes: [],
      checkpoints: [],
      contextHandoffs: [],
      contextTransfers: [],
      visibleTurnItems: [],
      updatedAt: createdAt,
    };
    const candidate = activity({});
    if (!candidate || candidate === "typing") throw new Error("Missing candidate");
    const decision = (changes: Partial<OrchestrationV2ThreadProjection>) =>
      roomDeliveryDecision(candidate, delivery, {
        environmentId,
        projection: { ...projection, ...changes },
      });
    expect(decision({})).toBe("approval");
    expect(
      roomDeliveryDecision(
        candidate,
        { ...delivery, state: "interrupted" },
        { environmentId, projection },
      ),
    ).toBeNull();
    expect(
      decision({
        thread: {
          ...receiving,
          lineage: { ...receiving.lineage, rootThreadId: matterBotMainThreadId("other") },
        },
      }),
    ).toBeNull();
    expect(decision({ turnItems: [{ ...item, status: "completed" }] })).toBeNull();
    expect(
      roomDeliveryDecision(candidate, delivery, {
        environmentId: EnvironmentId.make("another-mac"),
        projection,
      }),
    ).toBeNull();
    expect(
      decision({ runs: [{ ...run, userMessageId: MessageId.make("matter-room:other") }] }),
    ).toBeNull();
    expect(decision({ runs: [{ ...run, status: "queued" }] })).toBeNull();
    expect(decision({ runs: [{ ...run, completedAt: createdAt }] })).toBeNull();
    expect(decision({ turnItems: [{ ...item, runId: RunId.make("other") }] })).toBeNull();
    expect(decision({ turnItems: [{ ...item, nodeId: NodeId.make("different") }] })).toBeNull();
    expect(decision({ runtimeRequests: [{ ...request, status: "resolved" }] })).toBeNull();
    expect(
      decision({
        runtimeRequests: [
          { ...request, responseCapability: { type: "not_resumable", reason: "restart" } },
        ],
      }),
    ).toBeNull();

    const question = { ...request, kind: "user_input" } as const;
    const input = {
      ...base,
      type: "user_input_request",
      questions: [{ id: "choice", header: "Choice", question: "Private question", options: [] }],
    } as const;
    const asking = { ...candidate, pending: question };
    const questionDetail = { ...projection, runtimeRequests: [question], turnItems: [input] };
    expect(
      roomDeliveryDecision(asking, delivery, { environmentId, projection: questionDetail }),
    ).toBe("question");
    expect(
      roomDeliveryDecision(asking, delivery, {
        environmentId,
        projection: { ...questionDetail, turnItems: [{ ...input, responseMode: "message" }] },
      }),
    ).toBeNull();
    const other = RuntimeRequestId.make("earlier");
    expect(
      roomDeliveryDecision(asking, delivery, {
        environmentId,
        projection: {
          ...questionDetail,
          runtimeRequests: [{ ...question, id: other }, question],
          turnItems: [{ ...input, requestId: other, id: TurnItemId.make("earlier") }, input],
        },
      }),
    ).toBeNull();
  });
});
