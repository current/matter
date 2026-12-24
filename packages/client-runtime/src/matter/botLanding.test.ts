import { describe, expect, it } from "vite-plus/test";

import {
  BOT_SPRING_MS,
  botAwaitingReply,
  botLandingChange,
  botLandingKind,
  botSpringAt,
  NO_ROOM_ROWS,
  pairRoomLanding,
  roomLandingChange,
  roomNotePlaces,
  type BotLandingRow,
} from "./botLanding.ts";

const other = (id: string): BotLandingRow => ({ id, kind: "other" });
const reply = (id: string): BotLandingRow => ({ id, kind: "reply" });
const typing: BotLandingRow = { id: "working", kind: "typing" };

describe("botLandingChange", () => {
  it("moves a reply that lands while its run is watched", () => {
    expect(botLandingChange([other("u1"), typing], [other("u1"), reply("a1"), typing])).toEqual({
      arrived: ["a1"],
      left: [],
      typingLeft: false,
      typingEntered: false,
    });
  });

  it("lands each line a bot sends through its message tool, and the reply after them", () => {
    const row = (id: string, kind: string, role?: string): BotLandingRow => ({
      id,
      kind: botLandingKind({ kind, ...(role ? { message: { role } } : {}) }),
    });
    const [asked, first, second, answer, working] = [
      row("u1", "message", "user"),
      row("tell-1", "sent-message"),
      row("tell-2", "sent-message"),
      row("a1", "message", "assistant"),
      row("working", "working"),
    ] as const;
    const commits = [
      [asked, working],
      [asked, first, working],
      [asked, first, second, working],
      [asked, first, second, answer, working],
    ];
    expect(
      commits.slice(1).map((after, index) => botLandingChange(commits[index]!, after).arrived),
    ).toEqual([["tell-1"], ["tell-2"], ["a1"]]);
    // Opening the chat on those same rows still moves nothing.
    expect(botLandingChange([], commits[3]!).arrived).toEqual([]);
  });

  it("lands a first line in whatever order it and its typing row arrive", () => {
    const [old, asked, line]: BotLandingRow[] = [
      reply("a0"),
      { id: "u1", kind: "user" },
      reply("tell-1"),
    ];
    const landed = (commits: readonly (readonly BotLandingRow[])[]) => {
      let awaiting = false;
      return commits.flatMap((after, index) => {
        const before = commits[index - 1] ?? [];
        const change = botLandingChange(before, after, null, awaiting);
        awaiting = botAwaitingReply(before, after, awaiting);
        return change.arrived;
      });
    };
    const idle = [old!];
    const sent = [old!, asked!];
    const done = [old!, asked!, line!];
    expect(landed([idle, sent, [...sent, typing], [...done, typing]])).toEqual(["tell-1"]);
    expect(landed([idle, sent, [...done, typing]])).toEqual(["tell-1"]);
    expect(landed([idle, sent, done, [...done, typing]])).toEqual(["tell-1"]);
    // Opened on an unanswered message: what a sync then brings is history.
    expect(landed([sent, [...done, typing]])).toEqual([]);
    expect(landed([[], sent, done])).toEqual([]);
  });

  it("reports the reply and the run's end when they arrive together", () => {
    expect(botLandingChange([other("u1"), typing], [other("u1"), reply("a1")])).toEqual({
      arrived: ["a1"],
      left: [],
      typingLeft: true,
      typingEntered: false,
    });
  });

  it("moves nothing when a chat opens, switches, pages history or syncs", () => {
    const open = [other("u1"), reply("a1"), typing];
    expect(botLandingChange([], open).arrived).toEqual([]);
    expect(botLandingChange([other("x1"), typing], open).arrived).toEqual([]);
    expect(botLandingChange([other("u1"), typing], [reply("a0"), other("u1"), typing])).toEqual({
      arrived: [],
      left: [],
      typingLeft: false,
      typingEntered: false,
    });
    const synced = [other("u1"), reply("a1"), other("u2"), reply("a2"), other("u3"), reply("a3")];
    expect(botLandingChange([other("u1"), typing], synced).arrived).toEqual([]);
    // No run was live: the reply was not being watched arriving.
    expect(botLandingChange([other("u1")], [other("u1"), reply("a1")]).arrived).toEqual([]);
  });
});

describe("timing", () => {
  it("springs to rest without turning back, also when a move joins one under way", () => {
    let spring = { x: 107, v: 0 };
    const seen = [spring.x];
    for (let ms = 0; ms < 100; ms += 8) seen.push((spring = botSpringAt(spring, 8)).x);
    spring = { x: spring.x + 40, v: spring.v };
    const joined = [spring.x];
    for (let ms = 0; ms < BOT_SPRING_MS; ms += 8) joined.push((spring = botSpringAt(spring, 8)).x);
    for (const run of [seen, joined]) {
      expect(run.every((x, index) => index === 0 || x <= run[index - 1]!)).toBe(true);
    }
    expect(Math.abs(joined.at(-1)!)).toBeLessThan(0.5);
  });

  it("reports the interim lines a settling turn drops, and nothing a reader folds later", () => {
    const live = [other("u1"), reply("a1"), reply("a2"), reply("a3"), typing];
    const settled = [other("u1"), reply("a3")];
    expect(botLandingChange(live, settled).left).toEqual(["a1", "a2"]);
    const rested = [other("u1"), reply("a1"), reply("a3")];
    expect(botLandingChange(rested, settled, 200).left).toEqual(["a1"]);
    expect(botLandingChange(rested, settled, 5_000).left).toEqual([]);
    expect(botLandingChange(rested, settled).left).toEqual([]);
  });
});

describe("pairRoomLanding", () => {
  it("lands each reply out of its own bot's live row, the one answering that message first", () => {
    const messages = [
      { id: "m1", speaker: "user", parentId: null },
      { id: "m2", speaker: "nova", parentId: "m1" },
      { id: "m3", speaker: "rex", parentId: null },
    ];
    const row = (id: string, botId: string, messageId: string) => ({ id, botId, messageId });
    const { landed, ended } = pairRoomLanding(["m2", "m3"], messages, [
      row("d0", "nova", "m0"),
      row("d1", "nova", "m1"),
      row("d2", "juno", "m1"),
    ]);
    expect([...landed]).toEqual([
      ["m2", "d1"],
      ["m3", null],
    ]);
    expect(ended).toEqual(["d0", "d2"]);
  });
});

describe("roomLandingChange", () => {
  const post = (id: string, speaker: string) => ({ id, speaker, parentId: "m1" });
  const row = (id: string, botId: string) => ({ id, botId, messageId: "m1" });
  const asked = [post("m1", "user")];
  const both = [row("d1", "nova"), row("d2", "rex")];

  it("lands a watched reply beside the bots still answering, and moves nothing for history", () => {
    const opened = roomLandingChange(NO_ROOM_ROWS, asked, both);
    expect(opened.landing).toBeNull();
    const answered = [...asked, post("m2", "rex")];
    const next = roomLandingChange(opened.shown, answered, [both[0]!]);
    expect([...next.landing!.landed]).toEqual([["m2", "d2"]]);
    expect(next.landing!.ended).toEqual([]);
    // Four replies at once are a sync.
    const synced = [...asked, ...["a", "b", "c", "d"].map((id) => post(id, "nova"))];
    expect(roomLandingChange(opened.shown, synced, []).landing).toBeNull();
    // A bot that passes ends its row and lands nothing.
    expect(roomLandingChange(next.shown, answered, []).landing).toEqual({
      landed: new Map(),
      ended: ["d1"],
    });
  });
});

describe("roomNotePlaces", () => {
  const post = (id: string, speaker: string) => ({ id, speaker, parentId: null });
  const asked = [post("m1", "user")];
  const answered = [...asked, post("m2", "rex")];
  const note = { id: "d1", messageId: "m1" };

  it("puts a note in its bot's row's place unless something shown would move", () => {
    const placed = { inPlace: new Set(["d1"]), under: -1 };
    expect(roomNotePlaces(asked, [note], null, false)).toEqual(placed);
    // Another bot's reply lands with it: it stood under the same live rows.
    expect(roomNotePlaces(answered, [note], "m2", false)).toEqual(placed);
    // That reply takes over the first row's face, which stays where it was.
    expect(roomNotePlaces(answered, [note], "m2", true).inPlace.size).toBe(0);
    // The reply was there before: the note comes in over it.
    expect(roomNotePlaces(answered, [note], null, false)).toEqual({
      inPlace: new Set(),
      under: 0,
    });
  });
});
