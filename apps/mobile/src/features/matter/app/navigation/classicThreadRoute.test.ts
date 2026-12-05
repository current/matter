import * as NodeModule from "node:module";
import { describe, expect, it, vi } from "vite-plus/test";

// @react-navigation/native pulls in react-native; the actions and routers live in core.
const requireFromNative = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
vi.mock("@react-navigation/native", () => requireFromNative("@react-navigation/core"));

const { CommonActions, StackActions, StackRouter } = await import("@react-navigation/native");
const { classicThreadChat, classicThreadRedirect } = await import("./classicThreadRoute");

import type {
  NavigationAction,
  NavigationState,
  ParamListBase,
  StackNavigationState,
} from "@react-navigation/native";

// The new app's root stack, as MatterApp mounts it: no `Thread` route.
const routeNames = ["Main", "Chat", "ThreadAgents", "ThreadReview", "Search"];
const options = { routeNames, routeParamList: {}, routeGetIdList: {} };
const router = StackRouter({});

const parent = { environmentId: "env-1", threadId: "thread-parent" };
const child = { environmentId: "env-1", threadId: "thread:subagent:child" };

function rootState(
  routes: ReadonlyArray<{ readonly key: string; readonly name: string; readonly params?: object }>,
  homeChat?: typeof parent,
): StackNavigationState<ParamListBase> {
  return {
    key: "root",
    index: routes.length - 1,
    routeNames,
    preloadedRoutes: [],
    stale: false,
    type: "stack",
    routes: routes.map((route) =>
      route.name === "Main"
        ? {
            ...route,
            state: {
              routes: [{ key: "home", name: "HomeTab", params: { selected: homeChat } }],
            },
          }
        : route,
    ),
  } as StackNavigationState<ParamListBase>;
}

/** What the Agents sheet dispatches when an agent is tapped (`ThreadAgentsSheet.openChildThread`). */
const agentsSheetOpen: NavigationAction = {
  ...StackActions.replace("Thread", { ...child, inspector: undefined }),
  source: "agents",
};

function apply(state: StackNavigationState<ParamListBase>, action: NavigationAction) {
  const stackAction = action as Parameters<typeof router.getStateForAction>[1];
  return router.getStateForAction(state, stackAction, options) as NavigationState | null;
}

describe("classicThreadChat", () => {
  it("reads the chat from any open of the classic Thread route", () => {
    expect(classicThreadChat(agentsSheetOpen)).toEqual(child);
    expect(classicThreadChat(StackActions.push("Thread", parent))).toEqual(parent);
    expect(classicThreadChat(CommonActions.navigate("Thread", parent))).toEqual(parent);
  });

  it("leaves every other action alone", () => {
    expect(classicThreadChat(StackActions.push("Chat", parent))).toBeNull();
    expect(classicThreadChat(StackActions.pop())).toBeNull();
    expect(classicThreadChat(StackActions.push("Thread", { threadId: "t" }))).toBeNull();
  });
});

describe("classicThreadRedirect", () => {
  it("opens a subagent from the Agents sheet, which this app's root stack drops", () => {
    // A chat in Home's place on a phone (the Duo folded), its Agents sheet over it.
    const state = rootState(
      [
        { key: "main", name: "Main" },
        { key: "agents", name: "ThreadAgents", params: parent },
      ],
      parent,
    );
    expect(apply(state, { ...agentsSheetOpen, target: "root" })).toBeNull();

    const redirect = classicThreadRedirect(agentsSheetOpen, state, false);
    const next = apply(state, redirect!);
    // The sheet gives way to the subagent's chat, with Back to its parent.
    expect(next?.routes.map((route) => [route.name, route.params])).toEqual([
      ["Main", undefined],
      ["Chat", child],
    ]);
  });

  it("puts the subagent in Home's place beside the sidebar, as its row in the chat does", () => {
    const state = rootState(
      [
        { key: "main", name: "Main" },
        { key: "agents", name: "ThreadAgents", params: parent },
      ],
      parent,
    );
    const next = apply(state, classicThreadRedirect(agentsSheetOpen, state, true)!);
    expect(next?.routes.map((route) => [route.name, route.params])).toEqual([
      ["Main", { screen: "HomeTab", params: { selected: child } }],
    ]);
  });

  it("pushes over a chat that was itself pushed, beside the sidebar too", () => {
    const state = rootState([
      { key: "main", name: "Main" },
      { key: "chat", name: "Chat", params: parent },
      { key: "agents", name: "ThreadAgents", params: parent },
    ]);
    const next = apply(state, classicThreadRedirect(agentsSheetOpen, state, true)!);
    expect(next?.routes.map((route) => [route.name, route.params])).toEqual([
      ["Main", undefined],
      ["Chat", parent],
      ["Chat", child],
    ]);
  });

  it("closes the asking screen when it asks for the chat under it", () => {
    const state = rootState(
      [
        { key: "main", name: "Main" },
        { key: "review", name: "ThreadReview", params: parent },
      ],
      parent,
    );
    const back = { ...CommonActions.navigate("Thread", parent), source: "review" };
    const next = apply(state, classicThreadRedirect(back, state, false)!);
    expect(next?.routes.map((route) => route.name)).toEqual(["Main"]);
  });

  it("ignores actions for routes this app has", () => {
    const state = rootState([{ key: "main", name: "Main" }]);
    expect(classicThreadRedirect(StackActions.push("Chat", child), state, false)).toBeNull();
  });
});
