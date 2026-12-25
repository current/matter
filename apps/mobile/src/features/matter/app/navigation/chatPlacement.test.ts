import * as NodeModule from "node:module";
import { describe, expect, it, vi } from "vite-plus/test";

// @react-navigation/native pulls in react-native; the actions live in core.
const requireFromNative = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
vi.mock("@react-navigation/native", () => requireFromNative("@react-navigation/core"));

const {
  chatKey,
  chatOpensInPage,
  chatShowing,
  openChatAction,
  pushedChatShowing,
  withLinkedChatPlacement,
} = await import("./chatPlacement");

const chat = { environmentId: "env-1", threadId: "thread-1" };

describe("chatOpensInPage", () => {
  it("puts a chat in the page wherever there is a drawer or a sidebar", () => {
    expect(chatOpensInPage({ wide: false, tabs: false })).toBe(true);
    expect(chatOpensInPage({ wide: true, tabs: false })).toBe(true);
    expect(chatOpensInPage({ wide: true, tabs: true })).toBe(true);
  });

  it("pushes a chat under the phone's Tab Bar", () => {
    expect(chatOpensInPage({ wide: false, tabs: true })).toBe(false);
  });

  it("pushes every chat under the Home navigation, even on the Duo's inner display", () => {
    expect(chatOpensInPage({ wide: false, tabs: false, home: true })).toBe(false);
    expect(chatOpensInPage({ wide: true, tabs: false, home: true })).toBe(false);
  });
});

describe("openChatAction", () => {
  it("selects the chat in Home's place", () => {
    expect(openChatAction(chat, true)).toMatchObject({
      type: "NAVIGATE",
      payload: { name: "Main", params: { screen: "HomeTab", params: { selected: chat } } },
    });
  });

  it("pushes the Chat route otherwise", () => {
    expect(openChatAction(chat, false)).toMatchObject({
      type: "NAVIGATE",
      payload: { name: "Chat", params: chat },
    });
  });

  it("returns to the shell from a page pushed over it, rather than pushing a second shell", async () => {
    const { StackRouter } = await import("@react-navigation/native");
    const routeNames = ["Main", "Chat", "Search"];
    const router = StackRouter({});
    const searchOverShell = {
      key: "root",
      index: 1,
      routeNames,
      preloadedRoutes: [],
      stale: false as const,
      type: "stack" as const,
      routes: [
        { key: "main", name: "Main" },
        { key: "search", name: "Search" },
      ],
    };
    const next = router.getStateForAction(
      searchOverShell,
      openChatAction(chat, true) as Parameters<typeof router.getStateForAction>[1],
      { routeNames, routeParamList: {}, routeGetIdList: {} },
    );
    expect(next?.routes.map((route) => route.name)).toEqual(["Main"]);
  });

  it("drops anything but the chat's ids from the params", () => {
    const extra = { ...chat, title: "Fix it" };
    expect(openChatAction(extra, true)).toMatchObject({
      payload: { params: { params: { selected: chat } } },
    });
  });
});

describe("withLinkedChatPlacement", () => {
  const linked = { routes: [{ name: "Main" }, { name: "Chat", params: chat }] };

  it("keeps the pushed chat under the Tab Bar", () => {
    expect(withLinkedChatPlacement(linked, false)).toBe(linked);
  });

  it("moves a linked chat into Home's place", () => {
    expect(withLinkedChatPlacement(linked, true)).toEqual({
      routes: [
        { name: "Main", state: { routes: [{ name: "HomeTab", params: { selected: chat } }] } },
      ],
    });
  });

  it("leaves other links alone", () => {
    const search = { routes: [{ name: "Main" }, { name: "Search" }] };
    expect(withLinkedChatPlacement(search, true)).toBe(search);
  });

  it("leaves a chat link without ids alone", () => {
    const broken = { routes: [{ name: "Main" }, { name: "Chat", params: {} }] };
    expect(withLinkedChatPlacement(broken, true)).toBe(broken);
  });

  it("preserves runId and requestId on linked approval chats", () => {
    const approvalChat = { ...chat, runId: "run-42", requestId: "req-99" };
    const linkedApproval = {
      routes: [{ name: "Main" }, { name: "Chat", params: approvalChat }],
    };
    expect(withLinkedChatPlacement(linkedApproval, true)).toEqual({
      routes: [
        {
          name: "Main",
          state: { routes: [{ name: "HomeTab", params: { selected: approvalChat } }] },
        },
      ],
    });
  });
});

describe("chatKey", () => {
  it("keys a chat by machine and thread", () => {
    expect(chatKey(chat)).toBe("env-1:thread-1");
    expect(chatKey(null)).toBeNull();
  });
});

describe("unfolding the Duo", () => {
  const main = { name: "Main" };

  it("puts the newest of several stacked chats beside the sidebar", () => {
    const child = { environmentId: "env-1", threadId: "child" };
    expect(
      pushedChatShowing([
        main,
        { name: "Search" },
        { name: "Chat", params: chat },
        { name: "Chat", params: child },
      ]),
    ).toEqual(child);
  });

  it("leaves a room open over the chat it came from", () => {
    expect(
      pushedChatShowing([main, { name: "Chat", params: chat }, { name: "BotRoom" }]),
    ).toBeNull();
    expect(pushedChatShowing([main])).toBeNull();
  });

  it("follows a chat between its panes, so the keyboard held for it isn't let go", () => {
    const shell = (selected?: object) => ({
      name: "Main",
      state: { index: 0, routes: [{ name: "HomeTab", params: { selected } }] },
    });
    const state = (...routes: ReadonlyArray<object>) =>
      ({ index: routes.length - 1, routes }) as never;
    expect(chatShowing(state(shell(), { name: "Chat", params: chat }))).toEqual(chat);
    expect(chatShowing(state(shell(chat)))).toEqual(chat);
    expect(chatShowing(state(shell(chat), { name: "BotRoom" }))).toBeNull();
    expect(chatShowing(state(shell()))).toBeNull();
  });
});
