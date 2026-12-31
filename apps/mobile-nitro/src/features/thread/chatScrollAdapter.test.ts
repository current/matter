import { describe, expect, it, vi } from "@effect/vitest";
import {
  chatScrollTuning,
  SEND_TO_TOP_STORAGE_KEY,
} from "@t3tools/client-runtime/matter/chat-scroll";
import type { ChatMetrics } from "app-t3uikit";
import { m } from "gt-i18n";
import {
  decodeScrollToNewMessages,
  encodeScrollToNewMessages,
  NitroChatScrollSession,
} from "./chatScrollAdapter.logic.ts";

const rows = {
  keys: ["old", "answer"],
  revision: 100,
  user: 0,
  answer: 1,
  kinds: ["user", "answer"] as ("user" | "work" | "answer")[],
  card: -1,
  kind: "answer" as const,
  working: false,
  needsInput: false,
  enabled: true,
  openAtLastUserMessage: false,
  m,
};
const sent = {
  ...rows,
  keys: [...rows.keys, "sent"],
  user: 2,
  answer: -1,
  kinds: ["work", "answer", "user"] as (typeof rows)["kinds"],
  working: true,
  kind: "work" as const,
};
const metrics: ChatMetrics = {
  event: "layout",
  viewport: 600,
  end: 2400,
  endKnown: true,
  selected: false,
  lineDelta: 0,
  top: 0,
  userTop: 0,
  userHeight: 90,
  answerTop: 100,
  cardTop: -1,
  cardHeight: 0,
  visibleIndex: 1,
  visibleTop: 100,
  anchorTop: 100,
  reducedMotion: false,
};
const next = { ...metrics, top: 1800, end: 2500, userTop: 2400, answerTop: -1 };

function open(pane: string) {
  const session = new NitroChatScrollSession(pane, false);
  session.update(rows);
  expect(session.measure(metrics).top).toBe(1800);
  return session;
}

describe("Nitro chat scroll bridge", () => {
  it("reads the previous preference and defaults to enabled", () => {
    expect(decodeScrollToNewMessages(null)).toBe(true);
    expect(decodeScrollToNewMessages(JSON.stringify({ [SEND_TO_TOP_STORAGE_KEY]: false }))).toBe(
      false,
    );
    expect(decodeScrollToNewMessages(encodeScrollToNewMessages(false))).toBe(false);
  });
  it("reserves room before a measured lift and cancels on reader input", () => {
    const session = open("lift");
    session.signal({ kind: "send", messageId: "sent" });
    session.update(sent);
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      expect(session.measure(next)).toMatchObject({
        top: 1800,
        room: 361,
        animating: true,
        label: "",
      });
      clock.mockReturnValue(1000 + chatScrollTuning.duration / 2);
      expect(session.measure(next).top).toBeCloseTo(2203.375);
      expect(session.measure({ ...next, event: "input", top: 2100 }).animating).toBe(false);
      clock.mockReturnValue(4000);
      expect(session.measure({ ...next, end: 3000 }).top).toBe(2100);
    } finally {
      clock.mockRestore();
    }
  });
  it("opens from another screen and honors reduced motion without animating", () => {
    const session = new NitroChatScrollSession("new", true);
    session.update(sent);
    expect(session.measure(next)).toMatchObject({ top: 2261, animating: false });
    const other = open("reduced");
    other.signal({ kind: "send", messageId: "sent" });
    other.update(sent);
    expect(other.measure({ ...next, reducedMotion: true })).toMatchObject({
      top: 2261,
      animating: false,
    });
  });
  it("keeps a queued send still after a drag and routes the priority pill to latest", () => {
    const session = open("queued");
    session.signal({ kind: "queue", messageId: "sent" });
    session.measure(metrics);
    session.measure({ ...metrics, event: "input", top: 700 });
    session.update(sent);
    expect(session.measure(next)).toMatchObject({ top: 700, label: "New message" });
    session.update({ ...sent, needsInput: true });
    expect(session.measure(next).label).toBe("Needs your input");
    expect(session.measure({ ...next, event: "latest" })).toMatchObject({
      top: 1900,
      room: 0,
      label: "",
    });
  });
  it("restores a reading anchor and compensates for older history", () => {
    const session = open("back");
    session.measure({ ...metrics, event: "input", top: 800 });
    const restored = new NitroChatScrollSession("back", false);
    restored.update({ ...rows, keys: ["earlier", ...rows.keys], user: 1, answer: 2 });
    expect(
      restored.measure({ ...metrics, anchorTop: 350, visibleIndex: 2, visibleTop: 350, end: 2650 })
        .top,
    ).toBe(1050);
  });
  it("uses the measured keyboard viewport and glides to the end with lifting disabled", () => {
    const session = open("disabled");
    session.signal({ kind: "send", messageId: "sent" });
    session.update({ ...sent, enabled: false });
    const typing = { ...next, viewport: 350 };
    const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
    try {
      expect(session.measure(typing)).toMatchObject({ top: 1800, animating: true });
      clock.mockReturnValue(1000 + chatScrollTuning.duration);
      expect(session.measure(typing)).toMatchObject({
        top: 2150,
        animating: false,
        following: true,
      });
    } finally {
      clock.mockRestore();
    }
  });
  it("waits for a distant native cell and does not replay a local lift on reopen", () => {
    const session = open("distant");
    session.signal({ kind: "send", messageId: "sent" });
    session.update(sent);
    expect(session.measure({ ...next, userHeight: 0, userTop: -1 })).toMatchObject({
      seekIndex: 2,
      animating: false,
    });
    expect(session.measure(next).animating).toBe(true);
    session.signal({ kind: "finish" });
    expect(session.measure(next)).toMatchObject({ top: 2261, animating: false });
    session.measure({ ...next, event: "input", top: 600 });
    const reopen = new NitroChatScrollSession("distant", false);
    reopen.update(sent);
    expect(reopen.measure(next)).toMatchObject({ top: 600, animating: false });
  });

  it("holds the measured answer after tool overflow and ignores layout offsets", () => {
    const session = open("work");
    session.signal({ kind: "send", messageId: "sent" });
    session.update(sent);
    session.measure({ ...next, reducedMotion: true });
    expect(session.measure({ ...next, end: 3200 })).toMatchObject({ top: 2600, following: true });
    session.update({
      ...sent,
      keys: [...sent.keys, "reply"],
      answer: 3,
      kinds: [...sent.kinds, "answer"],
      kind: "answer",
    });
    expect(session.measure({ ...next, end: 4000, answerTop: 3200 })).toMatchObject({
      top: 3061,
      following: false,
    });
    expect(session.measure({ ...next, top: 3460, end: 4600, answerTop: 3200 })).toMatchObject({
      top: 3061,
      label: "Working",
    });
  });

  it("keeps the pill and cannot follow a detached tail during a downward drag", () => {
    const session = open("detached");
    session.measure({ ...metrics, event: "input", top: 300 });
    const detached = { ...metrics, endKnown: false, top: 400, end: 1001 };
    expect(session.measure({ ...detached, event: "scroll" })).toMatchObject({
      following: false,
      top: 400,
      label: "Jump to latest",
    });
    expect(session.measure({ ...metrics, top: 400, end: 4000 }).top).toBe(400);
  });

  it("keeps a detached remote message unread even from FOLLOW", () => {
    const session = open("remote");
    session.update(sent);
    expect(session.measure({ ...next, userHeight: 0, userTop: -1, endKnown: false })).toMatchObject(
      { top: 1800, following: false, label: "New message", seekIndex: -1 },
    );
  });

  it("does not seek approvals during selection or when reading history", () => {
    const session = open("approval");
    session.update({ ...rows, card: 1, needsInput: true });
    expect(session.measure({ ...metrics, top: 1800, end: 2700, selected: true })).toMatchObject({
      top: 1800,
      following: false,
      seekIndex: -1,
    });
    expect(session.measure({ ...metrics, top: 1800, end: 2700 }).seekIndex).toBe(1);
    session.measure({ ...metrics, top: 1000, event: "input" });
    expect(session.measure({ ...metrics, top: 1000 })).toMatchObject({
      top: 1000,
      seekIndex: -1,
      label: "Needs your input",
    });
  });

  it("opens at the newest answer not read to its end, at a new prompt, or at the end", () => {
    const reopen = (pane: string, now: Parameters<NitroChatScrollSession["update"]>[0]) => {
      open(pane).streamRevision(300);
      const reopened = new NitroChatScrollSession(pane, false);
      reopened.update(now);
      const measured: number[] = [];
      const host = {
        setChatController() {},
        measureChat: (_count: number, message: number) => measured.push(message),
      };
      reopened.bind(host as unknown as Parameters<typeof reopened.bind>[0]);
      // The row it asks for, 1200 down and taller than the view.
      const { top, seekIndex } = reopened.measure({
        ...metrics,
        end: 2700,
        userTop: 1200,
        userHeight: 1400,
      });
      return { row: now.keys[measured[0]!], top, seekIndex };
    };
    const more = { ...rows, keys: ["old", "answer", "second", "third"], answer: 3 };

    expect(reopen("growth", { ...rows, revision: 400 })).toMatchObject({
      row: "answer",
      top: 1061,
    });
    expect(
      reopen("answers", { ...more, kinds: ["user", "answer", "answer", "answer"] }),
    ).toMatchObject({
      row: "third",
      top: 1061,
    });
    expect(
      reopen("prompt", { ...more, user: 2, kinds: ["work", "answer", "user", "answer"] }),
    ).toMatchObject({
      row: "second",
      top: 1200,
    });
    expect(
      reopen("tools", {
        ...more,
        answer: 1,
        kinds: ["user", "answer", "work", "work"],
        kind: "work",
      }),
    ).toMatchObject({
      row: "old",
      top: 2100,
    });
  });

  it("opens at the end when none of the rows it showed are left", () => {
    open("gone").streamRevision(300);
    const reopened = new NitroChatScrollSession("gone", false);
    reopened.update({ ...rows, keys: ["prompt", "later"] });
    expect(reopened.measure({ ...metrics, end: 2700, userTop: 1200 })).toMatchObject({
      top: 2100,
      following: true,
      seekIndex: -1,
    });
  });

  it("does not lift a send whose row arrives after the reader scrolled", () => {
    const session = open("late");
    session.signal({ kind: "send", messageId: "sent" });
    session.measure({ ...metrics, event: "input", top: 700 });
    session.update(sent);
    expect(session.measure({ ...next, top: 700 })).toMatchObject({
      top: 700,
      animating: false,
      label: "Working",
    });
  });

  it("adds measured line reflow to a shifted row in FREE", () => {
    const session = open("reflow");
    session.measure({ ...metrics, event: "input", top: 600 });
    expect(session.measure({ ...metrics, anchorTop: 160, lineDelta: 30, top: 660 }).top).toBe(690);
  });
});

it("jumps to a picked row while following, and leaves the reader there", () => {
  const session = open("jump");
  session.jump("old");
  const running = { ...rows, working: true, kind: "work" as const };
  session.update(running);
  expect(session.measure({ ...metrics, top: 1800, userTop: -1, userHeight: 0 }).seekIndex).toBe(0);
  const shown = { ...metrics, top: 400, userTop: 300 };
  expect(session.measure(shown)).toMatchObject({ top: 300, seekIndex: -1, following: false });
  expect(session.measure({ ...shown, top: 300, end: 3000 }).top).toBe(300);
});
