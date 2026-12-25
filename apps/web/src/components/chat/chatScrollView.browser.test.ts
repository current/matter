import { chatScrollTuning } from "@t3tools/client-runtime/matter/chat-scroll";
import { describe, expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import {
  createChatScrollView,
  forgetChatScrolls,
  type ChatScrollModel,
  type ChatScrollRow,
} from "./chatScrollView";

const HEIGHT = 600;
const INSET = 100;
const VIEW = HEIGHT - INSET;
const PEEK = Math.min(chatScrollTuning.peek, VIEW / 4);

type Kind = ChatScrollRow["kind"];

/** A chat made of real, measured DOM rows; rows are [id, kind, height]. */
function mountChat(start: ReadonlyArray<readonly [string, Kind, number]>, key = "thread") {
  forgetChatScrolls();
  const scroller = document.createElement("div");
  scroller.style.cssText = `position:fixed;top:0;left:0;height:${HEIGHT}px;width:400px;overflow-y:auto;overflow-anchor:none`;
  const content = document.createElement("div");
  const list = document.createElement("div");
  const footer = document.createElement("div");
  const inset = document.createElement("div");
  inset.style.height = `${INSET}px`;
  const room = document.createElement("div");
  footer.append(inset, room);
  content.append(list, footer);
  scroller.append(content);
  document.body.append(scroller);
  const view = createChatScrollView();
  let model: ChatScrollModel = {
    key,
    rows: [],
    working: false,
    needsInput: false,
    enabled: true,
    syncing: false,
  };
  const elements = new Map<string, HTMLElement>();
  const add = (id: string, height: number, before: Element | null = null) => {
    const row = document.createElement("div");
    row.setAttribute("data-timeline-row-id", id);
    row.style.height = `${height}px`;
    row.style.overflow = "hidden";
    elements.set(id, row);
    list.insertBefore(row, before);
    return row;
  };
  const row = ([id, kind]: readonly [string, Kind, number]): ChatScrollRow => ({
    id,
    kind,
    messageId: kind === "user" ? id : undefined,
    speaking: id.startsWith("speaking"),
  });
  const chat = {
    view,
    scroller,
    inset,
    room,
    row: (id: string) => elements.get(id)!,
    set: (patch: Partial<ChatScrollModel>) => {
      model = { ...model, ...patch };
      view.update(model);
    },
    append: (...rows: ReadonlyArray<readonly [string, Kind, number]>) => {
      for (const [id, , height] of rows) add(id, height);
      chat.set({ rows: [...model.rows, ...rows.map(row)] });
    },
    guest: (id: string, name: string, text: string) => {
      add(id, 60);
      chat.set({ rows: [...model.rows, { id, kind: "user", guest: { name, text } }] });
    },
    prepend: (...rows: ReadonlyArray<readonly [string, Kind, number]>) => {
      const first = list.firstElementChild;
      for (const [id, , height] of rows) add(id, height, first);
      chat.set({ rows: [...rows.map(row), ...model.rows] });
    },
    remove: (...ids: string[]) => {
      for (const id of ids) elements.get(id)?.remove();
      chat.set({ rows: model.rows.filter((candidate) => !ids.includes(candidate.id)) });
    },
    /** One row gives its place to another in one update. */
    swap: (id: string, next: string) => {
      const element = elements.get(id)!;
      element.dataset.timelineRowId = next;
      elements.set(next, element);
      chat.set({
        rows: model.rows.map((candidate) =>
          candidate.id === id ? row([next, candidate.kind as Kind, 0]) : candidate,
        ),
      });
    },
    grow: (id: string, height: number) => {
      elements.get(id)!.style.height = `${height}px`;
    },
    /** Where a row's top sits below the top of the visible chat. */
    y: (id: string) => elements.get(id)!.getBoundingClientRect().top,
    endY: () => inset.getBoundingClientRect().top,
    fromEnd: (distance: number) => {
      scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight - distance;
    },
    [Symbol.dispose]: () => {
      detach();
      scroller.remove();
    },
  };
  const detach = view.attach({ scroller, inset, room });
  for (const [id, , height] of start) add(id, height);
  chat.set({ rows: start.map(row) });
  return chat;
}

// oxlint-disable-next-line t3code/no-frame-waits-in-browser-tests -- where rows sit in each painted frame is the behavior under test
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const frames = async (count = 3) => {
  for (let index = 0; index < count; index += 1) await frame();
};
const atRest = async (chat: ReturnType<typeof mountChat>) => {
  await vi.waitFor(() => {
    if (chat.view.readState().mode === "LIFTING") throw new Error("still lifting");
  });
  await frames();
};

const history = Array.from(
  { length: 60 },
  (_, index) => [`h${index}`, index % 2 ? "prose" : "user", 100] as const,
);

const send = async (chat: ReturnType<typeof mountChat>, id = "mine", height = 60) => {
  chat.view.send(id);
  chat.append([id, "user", height]);
  await frame();
};

describe("sending", () => {
  it.each([0, 299, 301, 5000])("lifts to the same place from %ipx above the end", async (away) => {
    using chat = mountChat(history);
    await frames();
    chat.fromEnd(away);
    await frames();
    await send(chat);
    expect(chat.view.readState().mode).toBe("LIFTING");
    // Reserved before the first frame, or the position clamps short.
    expect(chat.room.offsetHeight).toBeGreaterThan(200);
    await atRest(chat);
    expect(chat.y("mine")).toBeCloseTo(PEEK, 0);
    expect(chat.view.readPill()).toBeNull();
  });

  it("leaves a first message where it sits", async () => {
    using chat = mountChat([]);
    await send(chat);
    await atRest(chat);
    expect(chat.scroller.scrollTop).toBe(0);
  });

  it("does not move a short thread whose message is in view with space below", async () => {
    using chat = mountChat([
      ["a", "user", 40],
      ["b", "prose", 40],
    ]);
    await send(chat);
    await atRest(chat);
    expect(chat.scroller.scrollTop).toBe(0);
    expect(chat.y("mine")).toBe(80);
  });

  it("keeps the first line of a message taller than the chat in view as work starts", async () => {
    using chat = mountChat(history);
    await frames();
    chat.set({ working: true });
    await send(chat, "mine", 900);
    await atRest(chat);
    expect(chat.y("mine")).toBeCloseTo(0, 0);
    chat.append(["tools", "work", 200]);
    await frames();
    chat.grow("tools", 400);
    await frames();
    expect(chat.y("mine")).toBeCloseTo(0, 0);
    expect(chat.view.readPill()).toBe("working");
  });

  it("stays with a reader who scrolls before the sent row is measured", async () => {
    using chat = mountChat(history);
    await frames();
    chat.view.send("mine");
    chat.scroller.scrollTop -= 300;
    await frame();
    const read = chat.scroller.scrollTop;
    chat.append(["mine", "user", 60]);
    await frames(20);
    expect(chat.scroller.scrollTop).toBe(read);
    // The server's copy is still ours, not news.
    chat.row("mine").remove();
    chat.remove("mine");
    chat.append(["server", "user", 60]);
    await vi.waitFor(() => expect(chat.view.readPill()).toBe("latest"));
    expect(chat.scroller.scrollTop).toBe(read);
  });

  it("retargets when the layout changes mid-lift", async () => {
    using chat = mountChat(history);
    await frames();
    await send(chat);
    chat.grow("h58", 400);
    await atRest(chat);
    expect(chat.y("mine")).toBeCloseTo(PEEK, 0);
  });

  it("stops at a wheel up mid-lift", async () => {
    using chat = mountChat(history);
    await frames();
    await send(chat);
    chat.scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -10, bubbles: true }));
    expect(chat.view.readState().mode).toBe("FREE");
    const top = chat.scroller.scrollTop;
    await frames(20);
    expect(chat.scroller.scrollTop).toBe(top);
  });

  it("keeps the place when the server's copy has another id", async () => {
    using chat = mountChat(history);
    await frames();
    await send(chat);
    await atRest(chat);
    const y = chat.y("mine");
    chat.row("mine").remove();
    chat.remove("mine");
    chat.append(["server", "user", 60]);
    await frames(20);
    expect(chat.y("server")).toBeCloseTo(y, 0);
  });

  it.each([33.3, 128.7])("keeps its place as the chat gets %ipx taller", async (more) => {
    using chat = mountChat([...history, ["odd", "prose", 100.6]]);
    await send(chat, "first", 60.3);
    await atRest(chat);
    // The browser pulls the scroll back before the room under the message grows to match.
    chat.scroller.style.height = `${HEIGHT + more}px`;
    await frames();
    expect(chat.view.readState().mode).toBe("HOLD");
  });

  it("holds the position when a send fails", async () => {
    using chat = mountChat(history);
    await frames();
    await send(chat);
    await atRest(chat);
    const top = chat.scroller.scrollTop;
    chat.view.failed("mine");
    await frames();
    expect(chat.scroller.scrollTop).toBe(top);
    chat.view.send("mine", "retry");
    await frames(20);
    expect(chat.scroller.scrollTop).toBe(top);
  });
});

describe("a running turn", () => {
  const running = async () => {
    const chat = mountChat(history);
    await frames();
    chat.set({ working: true });
    await send(chat);
    await atRest(chat);
    return chat;
  };

  it("follows a long tool run, then holds the answer's first line", async () => {
    using chat = await running();
    const y = chat.y("mine");
    chat.append(["tools", "work", 100]);
    await frames();
    expect(chat.y("mine")).toBeCloseTo(y, 0);
    for (let height = 200; height <= 900; height += 100) {
      chat.grow("tools", height);
      await frame();
    }
    await frames();
    expect(chat.endY()).toBeCloseTo(VIEW, 0);
    chat.append(["answer", "prose", 20]);
    for (let height = 40; height <= 1400; height += 40) {
      chat.grow("answer", height);
      await frame();
    }
    const held = chat.y("answer");
    expect(held).toBeCloseTo(PEEK, 0);
    chat.grow("answer", 2000);
    await frames();
    expect(Math.abs(chat.y("answer") - held)).toBeLessThanOrEqual(1);
    // The turn ends and its work folds away above the answer.
    chat.grow("tools", 24);
    chat.set({ working: false });
    await frames();
    expect(Math.abs(chat.y("answer") - held)).toBeLessThanOrEqual(1);
    await vi.waitFor(() => expect(chat.view.readPill()).toBe("latest"));
  });

  it("goes back to following tools after a little prose, and stays after a lot", async () => {
    using chat = await running();
    chat.append(["note", "prose", 100]);
    await frames();
    chat.append(["tools", "work", 600]);
    await frames();
    chat.grow("tools", 700);
    await frames();
    expect(chat.view.readState().mode).toBe("FOLLOW");
    expect(chat.endY()).toBeCloseTo(VIEW, 0);

    using other = await running();
    other.append(["note", "prose", 700]);
    await frames();
    const y = other.y("note");
    other.append(["tools", "work", 600]);
    await frames();
    expect(other.y("note")).toBeCloseTo(y, 0);
    await vi.waitFor(() => expect(other.view.readPill()).toBe("working"));
  });

  it("lifts a queued message as its turn starts, or offers it once the reader has scrolled", async () => {
    using chat = await running();
    chat.append(["tools", "work", 900]);
    await frames();
    const top = chat.scroller.scrollTop;
    chat.view.queue("next");
    await frames();
    expect(chat.scroller.scrollTop).toBe(top);
    chat.append(["next", "user", 60]);
    await atRest(chat);
    expect(chat.y("next")).toBeCloseTo(PEEK, 0);

    chat.append(["more", "work", 900]);
    await frames();
    chat.view.queue("later");
    chat.scroller.scrollTop -= 300;
    await frames();
    const read = chat.scroller.scrollTop;
    chat.append(["later", "user", 60]);
    await frames();
    expect(chat.scroller.scrollTop).toBe(read);
    await vi.waitFor(() => expect(chat.view.readPill()).toBe("new"));
  });

  it("lets go at a scroll up while following, and picks it up again at the end", async () => {
    using chat = await running();
    chat.append(["tools", "work", 900]);
    await frames();
    chat.scroller.scrollTop -= 120;
    await frames();
    const top = chat.scroller.scrollTop;
    chat.grow("tools", 1000);
    await frames();
    expect(chat.scroller.scrollTop).toBe(top);
    chat.fromEnd(0);
    await frames();
    chat.grow("tools", 1100);
    // Nothing moves on its own just after the reader scrolled.
    await vi.waitFor(() => expect(chat.endY()).toBeCloseTo(VIEW, 0), {
      timeout: chatScrollTuning.quietMs + 500,
    });
  });

  it("keeps following when rows shrink and grow again before it can look", async () => {
    using chat = mountChat([...history, ["u", "user", 60], ["tool", "work", 200]]);
    chat.set({ working: true });
    await atRest(chat);

    chat.grow("h58", 20);
    // Any layout read makes the browser pull the scroller up to the shorter content.
    void chat.scroller.scrollTop;
    chat.grow("tool", 230);
    await frames();
    expect(chat.view.readState().mode).toBe("FOLLOW");
    expect(chat.endY()).toBeCloseTo(VIEW, 0);
  });

  it("keeps a reader's scroll that lands before it can look at rows that shrank", async () => {
    using chat = mountChat([...history, ["u", "user", 60], ["tool", "work", 400]]);
    chat.set({ working: true });
    await atRest(chat);

    chat.grow("tool", 50);
    void chat.scroller.scrollTop;
    chat.scroller.scrollTop -= 480;
    await frames();
    expect(chat.endY() - VIEW).toBeCloseTo(130, 0);
    expect(chat.view.readState().mode).toBe("FREE");
  });

  it("shows a whole approval card", async () => {
    using chat = await running();
    chat.append(["approval", "work", 600]);
    const card = document.createElement("div");
    card.style.height = "600px";
    card.dataset.requestId = "one";
    chat.row("approval").append(card);
    chat.set({ needsInput: true });
    await frames();
    expect(chat.y("approval")).toBeCloseTo(0, 0);
  });
});

describe("reading", () => {
  const reading = async () => {
    const chat = mountChat(history);
    await frames();
    chat.fromEnd(2000);
    await frames();
    const id = history.find(([row]) => chat.y(row) >= 0)![0];
    return { chat, id, y: chat.y(id) };
  };

  it("keeps the line being read through every layout change", async () => {
    const { chat, id, y } = await reading();
    using _chat = chat;
    const still = async () => {
      await frames();
      expect(Math.abs(chat.y(id) - y)).toBeLessThanOrEqual(1);
    };
    chat.prepend(["older", "prose", 777]);
    await still();
    chat.grow("h3", 20);
    await still();
    chat.inset.style.height = "240px";
    await still();
    chat.scroller.style.height = "500px";
    await still();
    chat.append(["remote", "user", 60]);
    await still();
    await vi.waitFor(() => expect(chat.view.readPill()).toBe("new"));
  });

  it("holds a line inside a long message whose text rewraps above it", async () => {
    using chat = mountChat([["long", "prose", 10]]);
    const row = chat.row("long");
    row.style.height = "auto";
    row.innerHTML = Array.from({ length: 80 }, (_, i) => `<p>${`word${i} `.repeat(40)}</p>`).join(
      "",
    );
    await frames();
    chat.fromEnd(3000);
    await frames();
    const line = [...row.children].find((child) => child.getBoundingClientRect().top >= 0)!;
    const y = line.getBoundingClientRect().top;
    chat.scroller.style.width = "300px";
    await frames();
    expect(Math.abs(line.getBoundingClientRect().top - y)).toBeLessThanOrEqual(1);
  });

  it("keeps an opened header under the pointer", async () => {
    using chat = mountChat(history);
    const button = document.createElement("button");
    button.setAttribute("aria-expanded", "false");
    button.textContent = "Steps";
    chat.row("h59").append(button);
    await frames();
    const y = button.getBoundingClientRect().top;
    button.addEventListener("click", () => chat.grow("h59", 800));
    await userEvent.click(button);
    await frames();
    expect(Math.abs(button.getBoundingClientRect().top - y)).toBeLessThanOrEqual(1);
  });

  it("keeps the reader in place when another guest beats their send to the timeline", async () => {
    using chat = mountChat(history);
    await frames();
    chat.fromEnd(1500);
    await frames();
    const top = chat.scroller.scrollTop;
    chat.view.expectGuest("Sam", "Continue", false);
    chat.guest("remote", "Alex", "Continue");
    await atRest(chat);
    expect(chat.scroller.scrollTop).toBe(top);
    chat.guest("mine", "Sam", "Continue");
    await atRest(chat);
    expect(chat.y("mine")).toBeCloseTo(PEEK, 0);
  });

  it("lifts each thing you say, also after an answer that fills the chat", async () => {
    using chat = mountChat(history);
    await frames();
    const say = async (id: string) => {
      chat.append(["speaking", "user", 60]);
      await atRest(chat);
      chat.remove("speaking");
      chat.append([id, "user", 60]);
      await atRest(chat);
      expect(chat.y(id)).toBeCloseTo(PEEK, 0);
    };
    await say("first");
    chat.append(["answer", "prose", HEIGHT]);
    await say("second");
    chat.append(["another", "prose", HEIGHT]);
    chat.scroller.scrollTop -= 400;
    await frames();
    const top = chat.scroller.scrollTop;
    chat.append(["speaking", "user", 60]);
    await atRest(chat);
    expect(chat.scroller.scrollTop).toBe(top);
  });

  it("holds still as the chat's own messages take over two sentences", async () => {
    using chat = mountChat(history);
    await frames();
    chat.append(["speaking", "user", 60]);
    await atRest(chat);
    chat.append(["speaking-2", "user", 60]);
    await atRest(chat);
    const y = chat.y("speaking-2");
    for (const [said, own] of [
      ["speaking", "first"],
      ["speaking-2", "second"],
    ] as const) {
      chat.swap(said, own);
      await atRest(chat);
      expect(chat.y("speaking-2")).toBeCloseTo(y, 0);
    }
  });

  it("follows a nearby remote message only from the end", async () => {
    using chat = mountChat(history);
    await frames();
    chat.append(["remote", "user", 60]);
    await atRest(chat);
    expect(chat.y("remote")).toBeCloseTo(PEEK, 0);
  });

  it("returns to the exact line of each thread", async () => {
    using chat = mountChat(history, "one");
    await frames();
    chat.fromEnd(1500);
    await frames();
    const top = chat.scroller.scrollTop;
    chat.set({ key: "two" });
    await frames();
    expect(chat.endY()).toBeCloseTo(VIEW, 0);
    chat.set({ key: "one" });
    expect(chat.scroller.scrollTop).toBe(top);
  });

  it("opens at the start of an answer that grew while the chat was closed", async () => {
    using chat = mountChat(history, "one");
    const rows = (length: number) => [
      ...history.map(([id, kind]) => ({ id, kind, messageId: kind === "user" ? id : undefined })),
      { id: "answer", kind: "answer" as const, length },
    ];
    chat.append(["answer", "answer", 100]);
    chat.set({ rows: rows(10) });
    await frames();
    chat.set({ key: "two" });
    chat.grow("answer", 1200);
    chat.set({ key: "one", rows: rows(900) });
    await frames();
    expect(chat.y("answer")).toBeCloseTo(PEEK, 0);
  });

  describe("reopening a chat that was followed", () => {
    const reopen = async (change: (chat: ReturnType<typeof mountChat>) => void) => {
      const chat = mountChat([...history, ["read", "answer", 100]], "one");
      await frames();
      chat.set({ key: "two" });
      await frames();
      // The key changes with the rows, as one render does.
      chat.set({ key: "away" });
      change(chat);
      chat.set({ key: "one" });
      await frames();
      return chat;
    };

    it("stays at the end when only older history arrived", async () => {
      using chat = await reopen((it) =>
        it.prepend(["old-ask", "user", 60], ["old-answer", "answer", 900], ["old", "prose", 700]),
      );
      expect(chat.endY()).toBeCloseTo(VIEW, 0);
      expect(chat.view.readState().mode).toBe("FOLLOW");
    });

    it("opens at the newest of several unread turns", async () => {
      using chat = await reopen((it) => {
        it.prepend(["old-ask", "user", 60], ["old-answer", "answer", 900]);
        for (const turn of ["a", "b", "c"])
          it.append([`${turn}-work`, "work", 300], [`${turn}-answer`, "answer", 900]);
        it.append(["note", "prose", 40]);
      });
      expect(chat.y("c-answer")).toBeCloseTo(PEEK, 0);
    });

    it("opens at the newest prose while no answer has come", async () => {
      using chat = await reopen((it) =>
        it.append(["one-note", "prose", 900], ["tools", "work", 300], ["two-note", "prose", 900]),
      );
      expect(chat.y("two-note")).toBeCloseTo(PEEK, 0);
    });

    it("opens at the end when nothing it showed is left", async () => {
      using chat = await reopen((it) => {
        it.remove("read", ...history.map(([id]) => id));
        it.append(["prompt", "user", 60], ["x", "answer", 900], ["y", "answer", 900]);
      });
      expect(chat.endY()).toBeCloseTo(VIEW, 0);
    });
  });

  it("finds the new answer above a live row that kept its id", async () => {
    using chat = mountChat(history, "one");
    const rows = (...ids: string[]): ChatScrollRow[] => [
      ...history.map(([id, kind]) => ({ id, kind })),
      ...ids.map((id) => ({ id, kind: "answer" as const })),
      { id: "live", kind: "work", moves: true },
    ];
    chat.append(["answer", "answer", 900], ["live", "work", 40]);
    chat.set({ rows: rows() });
    await frames();
    chat.set({ key: "two" });
    chat.set({ key: "one", rows: rows("answer") });
    await frames();
    expect(chat.y("answer")).toBeCloseTo(PEEK, 0);
  });

  it("returns to the line read inside a long message drawn again at another width", async () => {
    using chat = mountChat([...history.slice(0, 4), ["long", "prose", 0]], "one");
    const long = chat.row("long");
    long.style.height = "auto";
    const words = Array.from({ length: 900 }, (_, index) => `word${index}`);
    const draw = () => {
      long.replaceChildren(
        ...[0, 300, 600].map((from) => {
          const paragraph = document.createElement("p");
          paragraph.textContent = `${words.slice(from, from + 300).join(" ")} `;
          return paragraph;
        }),
      );
    };
    draw();
    await frames();
    const topWord = () => {
      const caret = document.caretPositionFromPoint(24, 12)!;
      const text = caret.offsetNode.textContent!;
      return Number(/word(\d+)\S*$/.exec(text.slice(0, text.indexOf(" ", caret.offset)))![1]);
    };
    chat.fromEnd(900);
    await frames();
    const word = topWord();
    chat.set({ key: "two" });
    await frames();
    chat.scroller.style.width = "300px";
    draw();
    chat.set({ key: "one" });
    await frames();
    expect(Math.abs(topWord() - word)).toBeLessThanOrEqual(6);
  });

  it.each([
    { move: "sideways", dx: -80, dy: 0, mode: "FOLLOW" },
    { move: "down the page", dx: 0, dy: 80, mode: "FREE" },
  ])("answers a finger moving $move with $mode", async ({ dx, dy, mode }) => {
    using chat = mountChat(history);
    await frames();
    const target = chat.row("h59");
    const touch = (type: string, x: number, y: number) =>
      target.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          touches: [new Touch({ identifier: 1, target, clientX: x, clientY: y })],
        }),
      );
    touch("touchstart", 200, 300);
    touch("touchmove", 200 + dx, 300 + dy);
    expect(chat.view.readState().mode).toBe(mode);
  });

  it("stops following once text is selected", async () => {
    using chat = mountChat(history);
    chat.set({ working: true });
    chat.row("h59").textContent = "Some words to pick";
    await frames();
    document.getSelection()!.selectAllChildren(chat.row("h59"));
    await vi.waitFor(() => expect(chat.view.readState().mode).toBe("FREE"));
    const top = chat.scroller.scrollTop;
    chat.append(["more", "work", 300]);
    document.getSelection()!.removeAllRanges();
    await frames();
    expect(chat.scroller.scrollTop).toBe(top);
  });

  it("follows status lines that run past the bottom", async () => {
    using chat = mountChat(history);
    await frames();
    await send(chat);
    await atRest(chat);
    chat.set({ working: true });
    chat.append(["status", "status", 700]);
    await frames();
    expect(chat.endY()).toBeCloseTo(VIEW, 0);
  });

  it("shows a card under the last row", async () => {
    using chat = mountChat(history);
    await frames();
    await send(chat);
    await atRest(chat);
    chat.set({ working: true });
    chat.append(["prose", "prose", 700]);
    await frames();
    const card = document.createElement("div");
    card.setAttribute("data-request-id", "request");
    card.style.height = "120px";
    chat.inset.before(card);
    chat.set({ needsInput: true });
    await frames();
    expect(card.getBoundingClientRect().bottom).toBeCloseTo(VIEW, 0);
  });

  it("lifts a retried message only from off screen", async () => {
    using chat = mountChat(history);
    await frames();
    const top = chat.scroller.scrollTop;
    chat.view.send("h58", "retry");
    await frames(20);
    expect(chat.scroller.scrollTop).toBe(top);
    chat.view.send("h20", "retry");
    await vi.waitFor(() => expect(chat.y("h20")).toBeCloseTo(PEEK, 0));
  });

  it("goes to the end and drops the room from the pill", async () => {
    using chat = mountChat(history);
    await frames();
    await send(chat);
    await atRest(chat);
    chat.view.latest();
    expect(chat.room.offsetHeight).toBe(0);
    expect(chat.endY()).toBeCloseTo(VIEW, 0);
  });

  it("stays put when the setting is off", async () => {
    using chat = mountChat(history);
    chat.set({ enabled: false });
    await frames();
    chat.fromEnd(800);
    await frames();
    const top = chat.scroller.scrollTop;
    await send(chat);
    await frames(20);
    expect(chat.scroller.scrollTop).toBe(top);
    await vi.waitFor(() => expect(chat.view.readPill()).toBe("new"));
  });
});
