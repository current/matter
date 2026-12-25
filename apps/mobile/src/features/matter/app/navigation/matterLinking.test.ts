import * as NodeModule from "node:module";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

// @react-navigation/native pulls in react-native; the linking helpers live in core.
const requireFromNative = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("@react-navigation/native/package.json"),
);
const navigationCore = requireFromNative("@react-navigation/core") as Record<string, unknown>;

const machines = { size: 1 };
const startMatterAutoPair = vi.fn();
let linksAllowed = true;
let chatInPage = false;

vi.mock("@react-navigation/native", () => navigationCore);
let openedUrl: string | null = null;
let tapped = () => {};
let onUrl: (event: { url: string }) => void = () => {};
vi.mock("expo-linking", () => ({
  createURL: () => "t3code-dev://",
  addEventListener: (_type: string, listener: typeof onUrl) => {
    onUrl = listener;
    return { remove: () => {} };
  },
  getInitialURL: async () => null,
  getLinkingURL: () => openedUrl,
}));
vi.mock("expo-notifications", () => ({
  getLastNotificationResponseAsync: async () => tapped(),
}));
vi.mock("@t3tools/shared/connectAuth", () => ({ DEFAULT_HOSTED_APP_URL: "https://app.example" }));
vi.mock("../../../../components/ui/Dialog", () => ({}));
vi.mock("../../../../native/native-layout-metrics", () => ({
  firstNativeLayoutMetrics: async () => null,
  NATIVE_METRICS_TIMEOUT_MS: 1000,
}));
vi.mock("../../../../connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("../../../../lib/appLinking", () => ({ shouldHandleAppLink: () => true }));
vi.mock("../../../../state/atom-registry", () => ({
  appAtomRegistry: { get: () => ({ entries: machines }) },
}));
vi.mock("../../../cloud/publicConfig", () => ({ hasCloudPublicConfig: () => false }));
vi.mock("../../../connection/devAutoConnect", () => ({
  pairingLinksAllowed: () => linksAllowed,
}));
vi.mock("../machines/matterAutoPair", () => ({ startMatterAutoPair }));
vi.mock("../matterInterfaceStore", () => ({ launchedMatterInterface: () => "matter" }));
vi.mock("./regularShell", () => ({ chatOpensInPageNow: () => chatInPage }));
vi.mock("./useOpenChat", () => ({
  openWithRows: (_chat: unknown, open: () => void) => open(),
}));

const { matterPathnameFromState, matterStateFromPath } = await import("./matterLinking");

const PAIRING_URL = "http://127.0.0.1:3000/pair#token=abc";
const pairPath = (extra = "") =>
  `connections/new?pairingUrl=${encodeURIComponent(PAIRING_URL)}${extra}`;

beforeEach(() => {
  machines.size = 1;
  linksAllowed = true;
  chatInPage = false;
  startMatterAutoPair.mockClear();
});

describe("matterStateFromPath", () => {
  it("opens a chat in Home's place where the drawer is", () => {
    chatInPage = true;
    expect(matterStateFromPath("threads/env-1/thread-1")).toEqual({
      routes: [
        {
          name: "Main",
          state: {
            routes: [
              {
                name: "HomeTab",
                params: { selected: { environmentId: "env-1", threadId: "thread-1" } },
              },
            ],
          },
        },
      ],
    });
  });

  it("leaves other links over the shell where the drawer is", () => {
    chatInPage = true;
    expect(matterStateFromPath("search")).toMatchObject({
      routes: [{ name: "Main" }, { name: "Search" }],
    });
  });

  it("opens a chat over the shell under the Tab Bar", () => {
    expect(matterStateFromPath("threads/env-1/thread-1")).toMatchObject({
      routes: [
        { name: "Main" },
        { name: "Chat", params: { environmentId: "env-1", threadId: "thread-1" } },
      ],
    });
  });

  it("puts a tab's root under a page linked below it", () => {
    const state = matterStateFromPath("settings/environments");
    const main = state?.routes.find((route) => route.name === "Main");
    const tab = main?.state?.routes[0];
    expect(tab?.name).toBe("SettingsTab");
    expect(tab?.state?.routes.map((route) => route.name)).toEqual(["Settings", "Machines"]);
  });

  it("lands Settings pages on their own page, Settings beneath", () => {
    const pageUnder = (path: string) =>
      matterStateFromPath(path)
        ?.routes.find((route) => route.name === "Main")
        ?.state?.routes[0]?.state?.routes.map((route) => route.name);
    expect(pageUnder("settings/about")).toEqual(["Settings", "About"]);
    expect(pageUnder("settings/microphone")).toEqual(["Settings", "Voice"]);
    expect(pageUnder("settings/agent-behavior")).toEqual(["Settings", "Threads"]);
    expect(pageUnder("settings/environments/env-1/permissions")).toEqual([
      "Settings",
      "MachinePermissions",
    ]);
    expect(pageUnder("settings/scheduled-tasks/new")).toEqual(["Settings", "ScheduledTaskSheet"]);
  });

  it("opens search, pull requests and usage over Home", () => {
    for (const [path, name] of [
      ["search", "Search"],
      ["pull-requests", "PullRequests"],
      ["usage", "Usage"],
    ] as const) {
      expect(matterStateFromPath(path)?.routes.map((route) => route.name)).toEqual(["Main", name]);
    }
  });

  it("presents pairing over the shell, prefilled", () => {
    expect(matterStateFromPath(pairPath())).toEqual({
      routes: [{ name: "Main" }, { name: "PairMachine", params: { pairingUrl: PAIRING_URL } }],
    });
    expect(matterStateFromPath("settings/environment-new")).toEqual({
      routes: [{ name: "Main" }, { name: "PairMachine", params: {} }],
    });
    expect(startMatterAutoPair).not.toHaveBeenCalled();
  });

  it("auto-connects only when asked and allowed", () => {
    matterStateFromPath(pairPath("&autoConnect=1"));
    expect(startMatterAutoPair).toHaveBeenCalledWith(PAIRING_URL);
    startMatterAutoPair.mockClear();
    linksAllowed = false;
    expect(matterStateFromPath(pairPath("&autoConnect=1"))).toEqual({
      routes: [{ name: "Main" }, { name: "PairMachine", params: {} }],
    });
    expect(startMatterAutoPair).not.toHaveBeenCalled();
  });

  it("opens the nearest page above one only the classic app has", () => {
    expect(matterStateFromPath("threads/env-1/thread-1/terminal")).toMatchObject({
      routes: [
        { name: "Main" },
        { name: "Chat", params: { environmentId: "env-1", threadId: "thread-1" } },
      ],
    });
    const settings = matterStateFromPath("settings/thread-rows")?.routes[0];
    expect(settings?.state?.routes[0]).toMatchObject({
      name: "SettingsTab",
      state: { routes: [{ name: "Settings" }] },
    });
    const home = matterStateFromPath("new?project=p")?.routes[0];
    expect(home?.state?.routes[0]).toMatchObject({ name: "HomeTab" });
  });

  it("keeps onboarding until a machine is saved", () => {
    machines.size = 0;
    expect(matterStateFromPath("threads/env-1/thread-1")).toBeUndefined();
    expect(matterStateFromPath(pairPath())).toEqual({
      routes: [{ name: "Welcome" }, { name: "Pair", params: { pairingUrl: PAIRING_URL } }],
    });
  });
});

describe("matterPathnameFromState", () => {
  it("names the open chat for notifications", () => {
    expect(
      matterPathnameFromState({
        index: 1,
        routes: [
          { key: "main", name: "Main" },
          { key: "chat", name: "Chat", params: { environmentId: "e", threadId: "t" } },
        ],
      } as never),
    ).toBe("/threads/e/t");
    expect(
      matterPathnameFromState({ index: 0, routes: [{ key: "main", name: "Main" }] } as never),
    ).toBe("/");
  });

  it("names the chat open beside the drawer's list", () => {
    const tabs = (selected: object | undefined) => ({
      index: 0,
      routes: [
        {
          key: "main",
          name: "Main",
          state: {
            index: 0,
            routes: [{ key: "home", name: "HomeTab", params: { selected } }],
          },
        },
      ],
    });
    expect(matterPathnameFromState(tabs({ environmentId: "e", threadId: "t" }) as never)).toBe(
      "/threads/e/t",
    );
    expect(matterPathnameFromState(tabs(undefined) as never)).toBe("/");
  });
});

describe("a link that comes while the app launches", () => {
  const launch = async () => {
    vi.resetModules();
    openedUrl = null;
    tapped = () => {};
    const { flushMatterLinks, linkToMatterPath, matterLinking } = await import("./matterLinking");
    return { flushMatterLinks, linkToMatterPath, matterLinking };
  };

  it("is where the app starts, though nothing listened yet when it was opened", async () => {
    const { matterLinking } = await launch();
    openedUrl = "t3code://threads/env-1/early";
    await expect(matterLinking.getInitialURL?.()).resolves.toBe("t3code://threads/env-1/early");
    // Another container, after a switch of interface, never opens it again.
    await expect(matterLinking.getInitialURL?.()).resolves.toBeNull();
  });

  it("takes the notification that launched the app, once", async () => {
    const { flushMatterLinks, linkToMatterPath, matterLinking } = await launch();
    const listener = vi.fn();
    matterLinking.subscribe?.(listener);
    onUrl({ url: "t3code://threads/env-1/older" });
    tapped = () => linkToMatterPath("/threads/env-1/tapped");
    await expect(matterLinking.getInitialURL?.()).resolves.toBe("t3code://threads/env-1/tapped");
    flushMatterLinks();
    expect(listener).not.toHaveBeenCalled();
  });

  it("holds one that comes after that until the container is ready", async () => {
    const { flushMatterLinks, matterLinking } = await launch();
    const listener = vi.fn();
    matterLinking.subscribe?.(listener);
    await matterLinking.getInitialURL?.();
    onUrl({ url: "t3code://threads/env-1/late" });
    expect(listener).not.toHaveBeenCalled();
    flushMatterLinks();
    expect(listener).toHaveBeenCalledWith("t3code://threads/env-1/late");
  });
});
