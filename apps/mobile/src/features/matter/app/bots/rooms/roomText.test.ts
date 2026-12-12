import { botPinKey, withBotPin } from "@t3tools/client-runtime/matter/bot-pins";
import { describe, expect, it } from "vite-plus/test";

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
