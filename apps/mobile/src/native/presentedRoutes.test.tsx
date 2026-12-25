import type { NavigationState } from "@react-navigation/native";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  notePresentedRoute,
  openOverPages,
  openWaitingLink,
  useClosesForLinks,
  useDraftHoldsLinks,
} from "./presentedRoutes";

const stack = (key: string, routes: readonly (string | [string, NavigationState])[]) =>
  ({
    key,
    index: routes.length - 1,
    routes: routes.map((route) =>
      typeof route === "string"
        ? { key: route, name: route }
        : { key: route[0], name: route[0], state: route[1] },
    ),
  }) as unknown as NavigationState;

function host(state: NavigationState) {
  const app = {
    root: state,
    refuses: false,
    asking: false,
    discard: null as (() => void) | null,
    pops: [] as string[],
  };
  const popped = (level: NavigationState, stackKey: string, count: number): NavigationState => {
    const routes = level.key === stackKey ? level.routes.slice(0, -count) : level.routes;
    return {
      ...level,
      routes: routes.map((route) =>
        route.state
          ? { ...route, state: popped(route.state as NavigationState, stackKey, count) }
          : route,
      ),
    } as NavigationState;
  };
  return Object.assign(app, {
    link: {
      state: () => app.root,
      pop: ({ stackKey, count }: { stackKey: string; count: number }) => {
        app.pops.push(`${stackKey}:${count}`);
        if (!app.refuses) app.root = popped(app.root, stackKey, count);
      },
      isAsking: () => app.asking,
      askToDiscard: (discard: () => void) => {
        app.discard = discard;
      },
    },
  });
}

afterEach(() => {
  notePresentedRoute("root", undefined);
  notePresentedRoute("tasks", undefined);
});

it("closes a root sheet with what was pushed in it, and a tab's own sheet, before it opens", () => {
  const app = host(
    stack("root", [["Main", stack("tasks", ["Tasks", "TaskSheet"])], "Chat", "Sheet", "InSheet"]),
  );
  notePresentedRoute("root", "Sheet");
  notePresentedRoute("tasks", "TaskSheet");
  const open = vi.fn(() =>
    expect(app.root.routes.map((route) => route.key)).toEqual(["Main", "Chat"]),
  );
  openOverPages(app.link, open);
  expect(app.pops).toEqual(["root:2", "tasks:1"]);
  expect(open).toHaveBeenCalledOnce();
});

it("waits on a sheet that asks about its draft, and the latest link wins", () => {
  const app = host(stack("root", ["Main", "Sheet"]));
  notePresentedRoute("root", "Sheet");
  app.refuses = true;
  const first = vi.fn();
  const second = vi.fn();
  openOverPages(app.link, first);
  app.asking = true;
  openOverPages(app.link, second);
  expect(app.pops).toEqual(["root:1"]);
  openWaitingLink();
  expect(second).not.toHaveBeenCalled();
  app.root = stack("root", ["Main"]);
  openWaitingLink();
  openWaitingLink();
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledOnce();
});

it("asks before a typed draft goes, and opens once a modal has closed", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const close = vi.fn();
  const Sheet = (props: { typed: boolean; modal: boolean }) => {
    useDraftHoldsLinks(props.typed);
    useClosesForLinks(props.modal, close);
    return null;
  };
  const app = host(stack("root", ["Main"]));
  const open = vi.fn();
  try {
    await act(() => root.render(<Sheet typed modal />));
    openOverPages(app.link, open);
    expect(close).not.toHaveBeenCalled();
    app.discard?.();
    expect(close).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    await act(() => root.render(<Sheet typed={false} modal={false} />));
    expect(open).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
