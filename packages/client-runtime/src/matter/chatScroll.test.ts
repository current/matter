import { describe, expect, it } from "vite-plus/test";
import {
  chatAnswerLimit,
  chatAnswerRest,
  chatScroll,
  initialChatScroll,
  parseStoredSendToTop,
  SEND_TO_TOP_STORAGE_KEY,
  unreadChatRow,
  type ChatScrollFrame,
  type ChatScrollEvent,
  type ChatScrollReadRow,
  type ChatScrollState,
} from "./chatScroll.ts";

const message = { id: "a", top: 6000, height: 60 };
function step(
  s: ChatScrollState,
  patch: Partial<ChatScrollFrame> = {},
  event: ChatScrollEvent = "layout",
) {
  return chatScroll(
    s,
    { now: 2000, viewport: 600, end: 6060, top: s.top, message, ...patch },
    event,
  );
}
const start = step(initialChatScroll(), { end: 6000 });
const held = step(start, {}, "open");
const later = { now: 5000, kind: "answer", answerTop: 6100 } as const;
const work = step(held, { kind: "work", working: true, end: 6700 });
describe("lifting the sent message", () => {
  it.each([0, 299, 1200, 5000])(
    "reserves the landing space before animating from %i px away",
    (distance) => {
      const lift = step(start, { top: 5400 - distance, now: 0 }, "send");
      expect(lift).toMatchObject({ mode: "LIFTING", room: 401, pill: null });
      expect(lift.top).toBe(distance < 1800 ? 5400 - distance : 5261);
      const halfway = step(lift, { now: 100 });
      expect(halfway.top).toBeGreaterThan((lift.top + 5861) / 2);
      expect(step(halfway, { now: 200 })).toMatchObject({ top: 5861, mode: "HOLD", room: 401 });
    },
  );
  it("uses the shorter viewport and gives up the peek before a tall message's first line", () => {
    expect(step(start, { viewport: 400 }, "open").top).toBe(5900);
    const near = { ...message, height: 440 };
    expect(step(start, { message: near, end: 6440 }, "open")).toMatchObject({
      top: 5960,
      room: 120,
    });
    const tall = { message: { ...message, height: 800 }, kind: "work", working: true } as const;
    const sent = step(start, { ...tall, end: 6850 }, "open");
    expect(sent).toMatchObject({ mode: "HOLD", top: 6000, room: 0, pill: "working" });
    expect(step(sent, { ...tall, end: 7400 }).top).toBe(6000);
  });
  it("leaves the first and already visible messages in place", () => {
    for (const top of [0, 180])
      expect(
        step(initialChatScroll(), { message: { ...message, top }, end: top + 60 }, "send"),
      ).toMatchObject({ mode: "HOLD", top: 0 });
  });
  it("retargets without turning around or starting a second animation", () => {
    const a = step(start, { now: 0 }, "send");
    const b = step(a, { now: 160 }, "send");
    expect(b.lift?.start).toBe(0);
    const c = step(b, { now: 170, message: { ...message, top: 5900 } });
    expect(c.top).toBeGreaterThanOrEqual(b.top);
    expect(step(c, { now: 200, viewport: 400 })).toMatchObject({ mode: "HOLD", top: 5900 });
    expect(step(a, {}, "finish").top).toBe(5861);
    expect(
      step(a, { now: 50, message: { ...message, id: "b", top: 6100 } }, "send").messageId,
    ).toBe("b");
  });
  it("goes back to the end when the held message leaves for the queue, unless the reader moved", () => {
    const left = { message: { id: "older", top: 4000, height: 60 }, end: 6000 };
    expect(step(held, left, "withdrawn")).toMatchObject({ mode: "FOLLOW", top: 5400, room: 0 });
    const moved = step(held, { top: 5000 }, "input");
    expect(step(moved, { ...left, top: 5000 }, "withdrawn")).toMatchObject({
      mode: "FREE",
      top: 5000,
    });
  });
  it("cancels for input and failures, retries only offscreen", () => {
    const a = step(start, {}, "send");
    for (const event of ["failed", "input"] as const) {
      const b = step(a, { top: 5600 }, event);
      expect(step(b, { end: 8300 })).toMatchObject({ mode: "FREE", top: 5600 });
      expect(step(b, {}, "retry").top).toBe(5600);
      expect(step(b, { top: 200 }, "retry").mode).toBe("LIFTING");
    }
  });
  it("skips animation on open, reduced motion or restoring unread content", () => {
    expect(step(start, { reducedMotion: true }, "send").top).toBe(held.top);
    expect(step(start, {}, "unread").top).toBe(held.top);
  });
});
describe("the row a reopened chat shows first", () => {
  const row = (id: string, kind: ChatScrollReadRow["kind"] = "answer") => ({ id, kind });
  const read = new Set(["ask", "read"]);
  const reopen = (rows: ChatScrollReadRow[], grown?: string) => {
    const found = unreadChatRow(rows, read, ({ id }) => id === grown);
    return found === null || found === "end" ? found : found.id;
  };
  const older = [row("older-ask", "user"), row("older")];
  const seen = [row("ask", "user"), row("read")];
  it("never counts a row before the last one read", () => {
    expect(reopen([...older, ...seen])).toBeNull();
    expect(reopen([...older, ...seen, row("tool", "work")])).toBeNull();
    expect(reopen([...older, ...seen], "ask")).toBeNull();
    expect(reopen([...older, ...seen], "read")).toBe("read");
  });
  it("prefers a new prompt, then the newest answer, then the newest prose", () => {
    const turns = [...seen, row("p1", "prose"), row("a1"), row("a2"), row("p2", "prose")];
    expect(reopen(turns)).toBe("a2");
    expect(reopen([...turns, row("ask-2", "user"), row("a3")])).toBe("ask-2");
    expect(reopen([...seen, row("p1", "prose"), row("p2", "prose")])).toBe("p2");
  });
  it("goes by the last row left, and to the end when none is", () => {
    expect(reopen([...older, row("ask", "user"), row("a1"), row("a2")])).toBe("a2");
    expect(reopen([...older, row("a1")])).toBe("end");
  });
});
describe("reading and streaming", () => {
  it("consumes room one for one and follows only overflowing work", () => {
    expect(step(held, { end: 6160, kind: "work" })).toMatchObject({ room: 301, top: 5861 });
    expect(work).toMatchObject({ mode: "FOLLOW", top: 6100, room: 0 });
    expect(step(held, { end: 7100, kind: "answer" })).toMatchObject({
      mode: "ANSWER_HOLD",
      top: 5861,
    });
  });
  it("holds the answer at the peek after following tools", () => {
    const short = step(work, { end: 6900, kind: "answer", answerTop: 6700 });
    expect(short.top).toBe(6300);
    const long = step(short, { end: 7800, kind: "answer", answerTop: 6700 });
    expect(long).toMatchObject({ mode: "ANSWER_HOLD", top: 6561 });
    expect(step(long, { kind: "answer", end: 8100 }).top).toBe(6561);
    expect(step(long, { working: false, anchorDelta: -700, end: 7100 }).top).toBe(5861);
  });
  it.each([80, 81])("resumes work only when at most 80px of prose was hidden (%i)", (hidden) => {
    const prose = step(held, { kind: "prose", end: 6461 + hidden });
    const next = step(prose, { kind: "work", end: 6800 });
    expect(next.mode).toBe(hidden === 80 ? "FOLLOW" : "FREE");
    expect(step(next, { kind: "prose", end: 7900, answerTop: 6800 }).top).toBe(
      hidden === 80 ? 6661 : 5861,
    );
  });
  it("protects selection, user input, and the quiet period", () => {
    expect(step(work, { selected: true, end: 7500 }).top).toBe(work.top);
    const free = step(work, { top: 5300 }, "input");
    expect(step(free, { now: 5000, end: 5800 }).mode).toBe("FREE");
    const back = step(free, { top: 6092, end: 6700 }, "scroll");
    expect(back.mode).toBe("FOLLOW");
    expect(step(back, { now: 2999, end: 6900 }).top).toBe(6092);
    expect(step(back, { now: 3000, end: 6900, kind: "answer" }).top).toBe(6300);
    expect(step(held, {}, "scroll").mode).toBe("HOLD");
  });
  it("preserves the visible anchor on prepend, end, shrink and restore", () => {
    expect(step(held, { anchorDelta: 1000, end: 7060 }).top).toBe(6861);
    expect(step(work, { working: false, end: 6300 })).toMatchObject({ top: 6100, room: 400 });
    expect(step(held, { viewport: 800 }, "restore")).toMatchObject({ room: 601, top: 5861 });
    expect(step(work, { viewport: 500, end: 6700 }).top).toBe(6200);
  });
  it("follows live work the composer grows over, and leaves a hidden end alone", () => {
    const live = step(held, { kind: "work", working: true, end: 6440 });
    expect(live).toMatchObject({ mode: "HOLD", top: 5861 });
    const covered = { kind: "work", working: true, end: 6440, viewport: 540 } as const;
    expect(step(live, covered)).toMatchObject({ mode: "FOLLOW", top: 5900 });
    expect(step({ ...live, end: 6500 }, { ...covered, end: 6500 })).toMatchObject({ top: 5861 });
  });
  it("keeps following when a queued message joins the running turn", () => {
    const steer = { ...message, id: "b", top: 6640 };
    const folded = {
      kind: "work",
      working: true,
      message: steer,
      end: 6760,
      steered: true,
    } as const;
    expect(work.mode).toBe("FOLLOW");
    // It rises to the end from where the chat stood, while the queued line folds away under it.
    const joins = step(work, { ...folded, viewport: 560, now: 0 }, "dequeue");
    expect(joins).toMatchObject({ mode: "LIFTING", top: work.top, messageId: "b" });
    const rising = step(joins, { ...folded, viewport: 580, now: 100 });
    expect(rising.top).toBeGreaterThan(work.top);
    expect(rising.top).toBeLessThan(6180);
    expect(step(rising, { ...folded, now: 1000 })).toMatchObject({
      mode: "FOLLOW",
      top: 6160,
      room: 0,
    });
    expect(step(work, { ...folded, steered: false }, "dequeue").mode).toBe("LIFTING");
    // A photo over the keyboard is taller than the page, and rises from there all the same.
    const photo = step(work, { ...folded, viewport: 206, end: 6974, now: 0 }, "dequeue");
    expect(photo).toMatchObject({ mode: "LIFTING", top: work.top });
  });
  it("rises once to where it rests when the line it waited on leaves", () => {
    const line = (left: number) => ({ viewport: 600 - left, leaving: left });
    const waited = step(work, { kind: "work", viewport: 544, now: 0 }, "queue");
    const over = step(waited, { kind: "work", viewport: 544, now: 0 });
    const frame = {
      kind: "work",
      working: true,
      steered: true,
      message: { ...message, id: "b", top: over.end + 16 },
      end: over.end + 83,
      liftMs: 290,
    } as const;
    let state = step(over, { ...frame, ...line(56), now: 0 }, "dequeue");
    const tops = [over.top, state.top];
    for (const [now, left] of [
      [0, 56],
      [40, 45],
      [80, 24],
      [160, 9],
      [290, 3],
      [340, 1],
      [400, 0],
    ] as const) {
      state = step(state, { ...frame, ...line(left), now });
      tops.push(state.top);
    }
    expect(tops).toEqual(tops.toSorted((a, b) => a - b));
    expect(tops.slice(-3)).toEqual([1, 1, 1].map(() => frame.end - 600));
    // With no message to carry, the words come down with the line.
    expect(step(over, { kind: "work", ...line(20), now: 100 }).top).toBe(over.end - 580);
  });
  it("holds still while a send empties the message box, then rises over the room it left", () => {
    const box = (dock: number, leaving: number) => ({
      dock,
      viewport: 700 - dock,
      leaving,
      end: 6700,
    });
    const typed = step(work, { kind: "work", ...box(210, 0) });
    const emptied = step(typed, { kind: "work", ...box(182, 56) });
    expect(emptied.top).toBe(typed.top);
    const frame = {
      kind: "work",
      steered: true,
      message: { ...message, id: "b", top: emptied.end + 16 },
      end: emptied.end + 170,
      liftMs: 290,
    } as const;
    let state = step(emptied, { ...box(170, 44), ...frame, now: 0 }, "dequeue");
    const tops = [typed.top, state.top];
    for (const [now, left] of [
      [40, 30],
      [160, 9],
      [290, 0],
    ] as const) {
      state = step(state, { ...box(126 + left, left), ...frame, now });
      tops.push(state.top);
    }
    expect(tops).toEqual(tops.toSorted((a, b) => a - b));
    expect(state.top).toBe(frame.end - 574);
    // The keyboard that closes meanwhile brings the words down with it.
    expect(step(emptied, { kind: "work", ...box(182, 0), viewport: 800 }).top).toBe(
      emptied.end - 800,
    );
  });
  it("moves only enough for cards, then resumes without a dismissal jump", () => {
    const card = step(work, { card: { top: 6600, height: 250 }, end: 7000 });
    expect(card.top).toBe(6250);
    expect(step(card, { end: 6700 }).top).toBe(6250);
    expect(step(work, { card: { top: 6500, height: 900 }, end: 7400 }).top).toBe(6500);
    const free = step(work, { top: 5500, end: 6700 }, "input");
    expect(
      step(free, { needsInput: true, card: { top: 6500, height: 100 }, end: 6700 }),
    ).toMatchObject({ top: 5500, pill: "input" });
  });
  it("holds the page while an answered card folds and the composer comes back over it", () => {
    const card = step(work, { card: { top: 6600, height: 250 }, end: 6900 });
    expect(card.top).toBe(6300);
    // The composer covers the card's foot before the card has begun to fold.
    const covered = step(step(card, { end: 6900, viewport: 470 }), { end: 6900, viewport: 470 });
    const folded = step(covered, { end: 6690, viewport: 470 });
    expect([covered.top, folded.top]).toEqual([6300, 6300]);
    // The next rows take the room the fold left, then carry the end with them.
    expect(step(folded, { end: 6760, viewport: 470 }).top).toBe(6300);
    const kept = step(folded, { end: 6900, kept: 100, viewport: 470 });
    expect(kept.top).toBe(6330);
    const past = step(kept, { end: 6950, viewport: 470 });
    expect(past).toMatchObject({ mode: "FOLLOW", top: 6480, answeredEnd: null });
  });
  it("shows words said over a waiting card whole, unless the reader scrolled away", () => {
    const card = { top: 6100, height: 300 };
    const said = (id: string, end: number) => ({
      card,
      end,
      said: true,
      message: { id, top: end - 70, height: 60 },
    });
    // The orb took the room under the card, so its end is off the page before anything is said.
    const waits = step(work, { card, end: 6500, viewport: 320 });
    expect(waits.top + 320).toBeLessThan(6500);
    let state = waits;
    for (const [id, end] of [
      ["one", 6580],
      ["two", 6660],
      ["three", 6740],
    ] as const) {
      const words = { ...said(id, end), viewport: 320 };
      state = step(step(state, { ...words, now: 0 }, "remote"), { ...words, now: 0 });
      expect(state.mode).toBe("LIFTING");
      state = step(state, { ...words, now: 5000 });
      expect(state.top).toBe(end - 320);
      // Its Not sent line joins under it.
      state = step(state, { ...said(id, end + 20), viewport: 320, now: 5000 });
      expect(state.top).toBe(end + 20 - 320);
    }
    const away = step(state, { ...said("three", 6760), viewport: 320, top: 6100 }, "input");
    const next = { ...said("four", 6840), viewport: 320 };
    expect(step(away, next, "remote")).toMatchObject({ mode: "FREE", top: 6100 });
  });
  it("brings the next card into view once the reader answered the one on the page", () => {
    const first = { card: { top: 6600, height: 250 }, end: 6900, kind: "work" } as const;
    const next = { card: { top: 7300, height: 250 }, end: 7600, kind: "work", now: 9000 } as const;
    const answered = (top: number) => {
      const scrolled = step(step(work, first), { ...first, top }, "input");
      return step(step(scrolled, { end: 6700, kind: "work", now: 8000 }), next);
    };
    expect(answered(6200).top).toBe(7000);
    // With that card off the page the reader is somewhere else, and stays there.
    expect(answered(5500)).toMatchObject({ mode: "FREE", top: 5500 });
  });
  it("keeps the line under a card in view as the chat opens and the composer takes its size", () => {
    const request = { card: { top: 6100, height: 300 }, end: 6440 };
    const opened = step(initialChatScroll(), request);
    expect(opened.top).toBe(5840);
    expect(step(opened, { ...request, viewport: 570 }).top).toBe(5870);
    // A card too tall for the page keeps its first line instead.
    const short = step(opened, { ...request, viewport: 220 });
    expect(short.top).toBe(6100);
    // One a little too tall slips its heading away, so its buttons stay free.
    expect(step(opened, { ...request, viewport: 270 }).top).toBe(6130);
    // Turned or unfolded, or opened again on the taller page, it leaves no blank under the card.
    for (const event of ["layout", "restore"] as const)
      expect(step(short, request, event)).toMatchObject({ top: 5840, room: 0 });
  });
  it("shows no pill over a waiting card, whose buttons it would cover", () => {
    const request = { card: { top: 6100, height: 300 }, end: 6440, needsInput: true };
    expect(step(work, { ...request, viewport: 300 }).pill).toBeNull();
    expect(step(work, { ...request, viewport: 200 }).pill).toBeNull();
    expect(step(work, { ...request, top: 5480 }, "input").pill).toBe("input");
  });
  it("shows the end under a short answer as the keyboard comes, while its first line stays", () => {
    const answered = { ...later, working: true, end: 6240 } as const;
    const following = step(work, { ...answered, end: 6640, answerTop: 6500 });
    expect(following).toMatchObject({ mode: "FOLLOW", top: 6040 });
    const typing = { ...answered, end: 6640, answerTop: 6500, viewport: 180 };
    expect(step(following, typing)).toMatchObject({ mode: "ANSWER_HOLD", top: 6460, room: 0 });
    // So does one that lands whole over it, but one that grows past stops at its first lines.
    const next = { ...typing, end: 6760, answerTop: 6620 };
    expect(step({ ...following, top: 6460, viewport: 180 }, next).top).toBe(6580);
    const growing = { ...following, answerTop: 6620, top: 6460, viewport: 180 };
    expect(step(growing, next).top).toBe(6575);
    // Too tall for that, it still stops with its first lines in view.
    const tall = { ...typing, end: 6900 };
    expect(step(following, tall).top).toBe(6455);
  });
  it("brings a reply that starts at the foot of a short page up to its first lines", () => {
    // The first message of a chat, its steps filling the page the keyboard leaves.
    const asked = { message: { ...message, top: 20 }, viewport: 193, working: true } as const;
    const sent = step(initialChatScroll(), { ...asked, end: 80 }, "send");
    const steps = step(sent, { ...asked, kind: "work", end: 177 });
    expect(steps).toMatchObject({ mode: "HOLD", top: 0 });
    const reply = { ...asked, now: 5000, kind: "answer", answerTop: 177 } as const;
    const lands = step(steps, { ...reply, end: 193 });
    expect(lands).toMatchObject({ top: 0, room: 0 });
    const grows = step(lands, { ...reply, end: 240 });
    expect(grows).toMatchObject({ mode: "FOLLOW", top: 47, pill: null });
    const past = step(grows, { ...reply, end: 700 });
    expect(past).toMatchObject({ mode: "ANSWER_HOLD", top: 128.75, pill: "working" });
    expect(step(past, { ...reply, end: 900 }).top).toBe(128.75);
    // A page with room for it stays with the message, as does one the reader has moved.
    const tall = { ...reply, viewport: 441 };
    const held = step({ ...steps, viewport: 441 }, { ...tall, end: 440 });
    expect(step(held, { ...tall, end: 700 }).top).toBe(0);
    const moved = step(lands, { ...reply, end: 193, top: 0 }, "input");
    expect(step(moved, { ...reply, now: 9000, end: 700 })).toMatchObject({ mode: "FREE", top: 0 });
  });
  it("shows a reply that lands whole under a held message to its end, or says there is more", () => {
    // Closed Duo with the keyboard up: the typing row fits, its four-line reply ends under the field.
    const page = { viewport: 220, working: true } as const;
    const typing = { ...page, kind: "work", end: 6140 } as const;
    const held = step(step(start, { viewport: 220 }, "open"), typing);
    expect(held).toMatchObject({ mode: "HOLD", top: 5960 });
    const reply = { ...page, kind: "answer", answerTop: 6080 } as const;
    expect(step(held, { ...reply, end: 6200 })).toMatchObject({ top: 5980, room: 0, pill: null });
    // As the run ends with it, too.
    expect(step(held, { ...reply, end: 6200, working: false }).top).toBe(5980);
    // It lands while the message still rises.
    const rising = step(step(start, { viewport: 220 }), { viewport: 220, now: 0 }, "send");
    const lands = step(rising, { ...reply, end: 6200, now: 300 });
    expect(lands).toMatchObject({ mode: "FOLLOW", top: 5980 });
    // One that grew there stays, and so does the page, but never without the pill.
    const high = { ...reply, answerTop: 6060 } as const;
    const first = step(held, { ...high, end: 6140 });
    expect(step(first, { ...high, end: 6200 })).toMatchObject({ top: 5960, pill: "working" });
    const read = step(held, { ...typing, top: 5900 }, "input");
    expect(step(read, { ...reply, end: 6200 }).top).toBe(5900);
  });
  it("keeps the sent message on a short page while a room's bots work under it", () => {
    const page = { viewport: 220, working: true } as const;
    const sent = step(start, { viewport: 220 }, "open");
    const four = { ...page, kind: "work", typingTop: 6060, end: 6240 } as const;
    const typing = step(sent, four);
    expect(typing).toMatchObject({ top: 6000, pill: "working" });
    // A reply still owed to an older message lands over the other rows, which stay below the page.
    const reply = { ...page, kind: "answer", answerTop: 6060 } as const;
    const lands = step(typing, { ...reply, typingTop: 6120, end: 6255 });
    expect(lands).toMatchObject({ top: 6000, pill: "working" });
    // One that ends below the page still comes up whole.
    const next = { ...reply, answerTop: 6120, typingTop: 6260, end: 6350 };
    expect(step(lands, next).top).toBe(6040);
    expect(step(typing, four, "latest")).toMatchObject({ top: 6020, pill: null });
    // Rows that fit under the message bring the page up as far as they need.
    const fits = { ...four, end: 6200 };
    expect(step(sent, fits)).toEqual({ ...step(sent, { ...fits, typingTop: undefined }) });
    expect(step(sent, fits)).toMatchObject({ top: 5980, pill: null });
  });
  it("holds the page still as a line or a notice leaves the dock, until rows need the room", () => {
    const docked = { ...step(start, { dock: 150, viewport: 450 }), explicitFollow: true };
    expect(docked.top).toBe(5610);
    const left = step(docked, { dock: 90, viewport: 510 });
    expect(left).toMatchObject({ mode: "FOLLOW", top: 5610, room: 60, pill: null });
    expect(step(left, { dock: 116, viewport: 484 }).top).toBe(5610);
    expect(step(left, { dock: 90, viewport: 510, end: 6100 }).top).toBe(5610);
    expect(step(left, { dock: 90, viewport: 510, end: 6200 }).top).toBe(5690);
    // More than left it, or the keyboard, moves the end as ever.
    expect(step(left, { dock: 180, viewport: 420 }).top).toBe(5640);
    expect(step(left, { dock: 90, viewport: 800 }).top).toBe(5260);
  });
  it("opens at an unread answer even with a step under it", () => {
    const unread = { kind: "work", working: false, end: 7400, now: 9000 } as const;
    expect(step(start, unread, "unread")).toMatchObject({ mode: "HOLD", top: 5861 });
  });
  it("shows why a turn failed whole, on a page too short to follow its work", () => {
    const short = { viewport: 160, kind: "work" } as const;
    const sent = step(start, { ...short, end: 6070 }, "open");
    expect(sent).toMatchObject({ mode: "HOLD", top: 6000 });
    const running = step(sent, { ...short, working: true, end: 6110 });
    const failed = step(running, { ...short, working: false, end: 6190 });
    expect(failed).toMatchObject({ mode: "FOLLOW", top: 6030, pill: null });
    expect(step(failed, { ...short, working: false, end: 6230 }).top).toBe(6070);
    // With the end off the page the reader is elsewhere, and stays there.
    const free = step(running, { ...short, working: true, end: 6500, top: 6000 }, "input");
    expect(step(free, { ...short, working: false, end: 6600, now: 9000 }).top).toBe(6000);
  });
  it("bounds an answer so the end it is held by never passes its stop", () => {
    const answer = { kind: "answer", working: true, answerTop: 6200 } as const;
    const following = step(work, { ...answer, end: 6400 });
    const limit = chatAnswerLimit(
      following,
      { ...answer, now: 0, viewport: 600, end: 6400, top: 0 },
      40,
    )!;
    const grown = { ...answer, now: 0, viewport: 600, top: 0, end: 6200 + limit + 40 };
    expect(grown.end - grown.viewport).toBe(chatAnswerRest(grown));
    expect(chatAnswerLimit(step(work, {}, "latest"), grown, 40)).toBeNull();
  });
  it("never cuts an answer the reader has scrolled to the end of", () => {
    // The reopened chat rests at the start of an answer that ran on well below the page.
    const read = { kind: "answer", working: false, answerTop: 6500, viewport: 1480 / 3 } as const;
    const answer = { ...read, end: 8661.7, message: { ...message, top: 6500, height: 0 } };
    let state = step(step(initialChatScroll(), { ...answer, end: 6400 }), answer, "unread");
    expect(state.top).toBeCloseTo(6376.67);
    const bottom = answer.end - answer.viewport;
    state = step(state, { ...answer, top: state.top }, "input");
    for (const top of [7400, bottom + 40, bottom + 16, bottom]) {
      state = step(state, { ...answer, top }, "scroll");
      const limit = chatAnswerLimit(state, { ...answer, now: 0, top }, 0);
      if (limit !== null) expect(limit).toBeGreaterThanOrEqual(answer.end - answer.answerTop);
      state = step(state, { ...answer, top });
    }
    expect(state).toMatchObject({ mode: "FOLLOW", explicitFollow: true });
    expect(state.top).toBeCloseTo(bottom);
  });
  it("does not steal a queued turn back from the reader", () => {
    const queued = step(start, { end: 6000 }, "queue");
    expect(step(queued, {}, "dequeue").mode).toBe("LIFTING");
    const moved = step(queued, { top: 5100 }, "input");
    expect(step(moved, {}, "dequeue")).toMatchObject({ mode: "FREE", top: 5100, pill: "new" });
  });
  it("bounds remote lifts and never overrides FREE", () => {
    for (const gap of [300, 301]) {
      const next = step(
        start,
        { message: { ...message, top: 6000 + gap }, end: 6060 + gap },
        "remote",
      );
      expect(next.mode).toBe(gap === 300 ? "LIFTING" : "FREE");
    }
    expect(step(step(start, {}, "input"), { now: 5000 }, "remote").mode).toBe("FREE");
  });
  it("excludes blank room from pill thresholds and obeys explicit latest", () => {
    const free = step(held, {}, "input");
    expect(step(free, { end: 6501 }).pill).toBeNull();
    expect(step(free, { end: 6502 }).pill).toBe("latest");
    expect(step(free, { end: 6502, working: true }).pill).toBe("working");
    expect(step(free, {}, "latest")).toMatchObject({
      mode: "FOLLOW",
      top: 5460,
      room: 0,
      pill: null,
    });
  });
  it("honors the saved switch and the reader's previous position", () => {
    expect(parseStoredSendToTop(JSON.stringify({ [SEND_TO_TOP_STORAGE_KEY]: false }))).toBe(false);
    expect(parseStoredSendToTop(null)).toBe(true);
    const sent = step(start, { enabled: false }, "send");
    expect(step(sent, { enabled: false, now: 9000 })).toMatchObject({ mode: "FOLLOW", top: 5460 });
    expect(step(step(start, { top: 500 }, "input"), { enabled: false }, "send")).toMatchObject({
      mode: "FREE",
      top: 500,
      pill: "new",
    });
  });
});

describe("a reader who scrolled to the end", () => {
  // UIKit rests on whole pixels, a fraction short of the end the rows add up to.
  const page = { viewport: 493.7, end: 6700 } as const;
  const bottom = page.end - page.viewport;
  let read = step(start, { ...page, top: 5000 }, "input");
  for (const top of [6100, bottom + 30, bottom + 4, bottom - 0.3])
    read = step(read, { ...page, top }, "scroll");
  it("is at the end wherever its pixels round to", () => {
    expect(read).toMatchObject({ mode: "FOLLOW", explicitFollow: true, pill: null });
  });
  it("keeps the last line over the keyboard and follows what the turn adds", () => {
    expect(step(read, { ...page, viewport: 205.7 }).top).toBeCloseTo(page.end - 205.7);
    const grown = { ...page, end: 7100, kind: "work", working: true, now: 9000 } as const;
    expect(step(read, grown)).toMatchObject({ mode: "FOLLOW", pill: null });
  });
  it.each([2100, 9000])("sees a message from another device arrive at %i ms", (now) => {
    const sent = { ...message, id: "b", top: 6720 };
    const arrived = step(read, { ...page, message: sent, end: 6790, now }, "remote");
    expect(arrived).toMatchObject({ mode: "LIFTING", messageId: "b", unread: false });
  });
});

describe("identity and layout changes", () => {
  it("keeps the original clock when the optimistic row is acknowledged under a server id", () => {
    const lift = step(start, { now: 0 }, "send");
    const accepted = step(lift, { now: 100, message: { ...message, id: "server" } });
    expect(accepted.lift?.start).toBe(0);
    expect(step(accepted, { now: 200, message: { ...message, id: "server" } }).top).toBe(5861);
  });
  it("retains the room visible to a reader while releasing the rest", () => {
    const released = step(held, { top: 5700 }, "input");
    expect(released).toMatchObject({ top: 5700, room: 240, mode: "FREE" });
    expect(step(released, { top: 5400 }, "scroll")).toMatchObject({ room: 0, mode: "FREE" });
  });
  it("keeps the reader's line as a typing row, a reply or a notice arrives under it", () => {
    const answered = step(held, { kind: "answer", answerTop: 6100, end: 6200 });
    for (const reading of [step(work, { top: 5400, end: 6700 }, "input"), answered]) {
      const end = reading.end + 74;
      const typing = step(reading, { ...later, end });
      const paused = step(typing, { ...later, end, viewport: 524 });
      expect([typing.top, paused.top]).toEqual([reading.top, reading.top]);
    }
  });
  it("does not rearm on a tiny upward scroll at the bottom or a layout clamp", () => {
    const released = step(work, { top: 6100, end: 6700 }, "input");
    const up = step(released, { top: 6097, end: 6700 }, "scroll");
    expect(up.mode).toBe("FREE");
    expect(step(up, { top: 5000, end: 5600, now: 4000 })).toMatchObject({
      mode: "FREE",
      top: 6097,
      room: 1097,
    });
  });
  it("releases a lift for selection and holds a user jump through the answer", () => {
    const lift = step(start, {}, "send");
    expect(step(lift, { selected: true, top: 5500 })).toMatchObject({ mode: "FREE", top: 5500 });
    const latest = step(held, { end: 7200 }, "latest");
    expect(step(latest, { end: 8000, kind: "answer", answerTop: 6500 })).toMatchObject({
      top: 7400,
      mode: "FOLLOW",
    });
  });
  it("keeps following for the reader through the run's end and what loads after it", () => {
    const latest = step(work, {}, "latest");
    const done = step(latest, { working: false, kind: "answer", answerTop: 6700, end: 7900 });
    expect(done).toMatchObject({ mode: "FOLLOW", top: 7300, pill: null });
    expect(step(done, { working: false, end: 8200 }).top).toBe(7600);
  });
  it("shows an answer that lands with the run's end after following its tools", () => {
    const answered = { working: false, kind: "answer", answerTop: 6700 } as const;
    expect(step(work, { ...answered, end: 7900 }).top).toBe(6561);
    expect(step(work, { ...answered, end: 6900 }).top).toBe(6300);
  });
  it("does not double-count the anchor on a fresh send", () => {
    const lifted = step(start, { anchorDelta: 180, now: 0 }, "send");
    expect(lifted.top).toBe(5400);
    expect(
      step(lifted, { now: 200, anchorDelta: 40, message: { ...message, top: 6040 } }).top,
    ).toBe(5901);
  });
  it("handles overlapping approval and lift without moving a FREE pane", () => {
    const lifting = step(start, {}, "send");
    const request = { card: { top: 6050, height: 300 }, end: 6350 };
    const free = step(lifting, { top: 5150 }, "input");
    expect(step(lifting, request).top).toBe(5750);
    expect(step(free, request).top).toBe(5150);
    expect(step(lifting, { viewport: 0 })).toBe(lifting);
  });
});

describe("native measurements and gestures", () => {
  it("ignores rubber-band travel and its rebound at the end", () => {
    const rubber = step(work, { top: 6250, end: 6700 }, "scroll");
    expect(rubber).toMatchObject({ mode: "FOLLOW", top: 6100, room: 0 });
    const settled = step(rubber, { top: 6100, end: 6700 }, "scroll");
    expect(step(settled, { end: 7000, now: 3200 })).toMatchObject({ mode: "FOLLOW", top: 6400 });
  });
  it("adds prepended history to an in-progress drag exactly once", () => {
    const drag = step(work, { top: 4500, end: 6700 }, "input");
    const next = step(drag, { top: 4480, end: 7500, anchorDelta: 800 }, "scroll");
    expect(next).toMatchObject({ mode: "FREE", top: 5280 });
    expect(step(next, { end: 7500 }).top).toBe(5280);
  });
  it("keeps the bottom visible through a rewrap or keyboard within the quiet period", () => {
    expect(step(work, { end: 7000, anchorDelta: 120 }).top).toBe(6400);
    const back = step(work, { end: 6700, top: 6100 }, "scroll");
    expect(step(back, { end: 6700, viewport: 300, now: 2100 })).toMatchObject({
      mode: "FOLLOW",
      top: 6400,
    });
  });
  it("preserves the full animation when web layout blocks the first paint", () => {
    const sent = step(start, { now: 0, deferLift: true }, "send");
    const layout = step(sent, { now: 600, deferLift: true });
    expect(layout).toMatchObject({ top: 5400, room: 401, mode: "LIFTING" });
    const painted = step(layout, { now: 750 });
    expect(painted.lift?.start).toBe(750);
    const midway = step(painted, { now: 850, deferLift: true });
    expect(midway.top).toBeGreaterThan(5400);
    expect(midway.top).toBeLessThan(5861);
    expect(step(midway, { now: 950 })).toMatchObject({ top: 5861, mode: "HOLD" });
  });
  it("rises from rest over the adapter's own time", () => {
    const rise = { liftMs: 290 };
    const sent = step(start, { now: 0, ...rise }, "send");
    const frame = step(sent, { now: 17, ...rise });
    expect(frame.top - sent.top).toBeLessThan(30);
    expect(step(frame, { now: 200, ...rise }).mode).toBe("LIFTING");
    expect(step(frame, { now: 290, ...rise })).toMatchObject({ top: 5861, mode: "HOLD" });
  });
  it("starts a lift only after the native spacer mounts", () => {
    const startLift = step(start, { now: 0, mountedRoom: 0 }, "send");
    expect(startLift).toMatchObject({ top: 5400, room: 401, mode: "LIFTING" });
    const waiting = step(startLift, { now: 310, mountedRoom: 0 });
    expect(waiting.top).toBe(5400);
    const ready = step(waiting, { now: 340, mountedRoom: 401 });
    expect(ready.lift?.start).toBe(340);
    expect(step(ready, { now: 440, mountedRoom: 401 }).mode).toBe("LIFTING");
    expect(step(ready, { now: 540, mountedRoom: 401 })).toMatchObject({ top: 5861, mode: "HOLD" });
  });
});

it("keeps each queued send tied to the input that followed it", () => {
  const pending = step(start, { queuedIds: ["a", "b"] }, "queue");
  const moved = step(pending, { queuedIds: ["a", "b"], top: 5000 }, "input");
  const first = step(moved, { queuedIds: ["b"] }, "dequeue");
  expect(first.mode).toBe("FREE");
  const second = step(first, { message: { ...message, id: "b" }, queuedIds: [] }, "dequeue");
  expect(second.mode).toBe("FREE");
  const replacement = step(moved, { queuedIds: ["c"] }, "queue");
  expect(
    step(replacement, { message: { ...message, id: "c" }, queuedIds: [] }, "dequeue").mode,
  ).toBe("LIFTING");
});
it("holds prose in a running thread opened during tool work", () => {
  const opened = step(initialChatScroll(), { kind: "work", working: true, end: 6700 });
  expect(opened.top).toBe(6100);
  expect(step(opened, { kind: "answer", answerTop: 6700, end: 8000 })).toMatchObject({
    mode: "ANSWER_HOLD",
    top: 6561,
  });
});
it("follows a thread opened in the middle of its answer until the reader moves or sends", () => {
  const answering = { kind: "answer", working: true, answerTop: 6100 } as const;
  const opened = step(initialChatScroll(), { ...answering, end: 9000 });
  expect(opened.top).toBe(8400);
  const grown = step(opened, { ...answering, end: 9300 });
  expect(grown).toMatchObject({ mode: "FOLLOW", top: 8700 });
  expect(step(grown, { ...answering, working: false, end: 9500 }).top).toBe(8900);
  expect(step(grown, { ...answering, top: 8000, end: 9300 }, "input").mode).toBe("FREE");
});
