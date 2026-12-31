import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { createMemoryHistory } from "@tanstack/react-router";
import { EnvironmentId, ThreadId, ProviderThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ProviderThread } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { setLocalStorageItem, writeLocalStorageValue } from "~/hooks/useLocalStorage";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import shellCss from "../../../../../../matter/shell.css?inline";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  threadWithQuestion,
  type FakeDriver,
} from "../../../../test/fakeEnvironment";
import { render } from "../../../../test/render";

vi.mock(
  "../../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const machine = vi.hoisted(() => ({ remote: false }));
vi.mock(import("../../../state/environments"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    usePrimaryEnvironmentId() {
      const primary = actual.usePrimaryEnvironmentId();
      return machine.remote ? EnvironmentId.make("mac") : primary;
    },
    useEnvironment(id) {
      const environment = actual.useEnvironment(id);
      return environment && machine.remote && id === ENVIRONMENT_ID
        ? { ...environment, label: "Matter Cloud 2" }
        : environment;
    },
  };
});
vi.mock(import("../../../state/peerLinks"), async (original) => ({
  ...(await original()),
  useLinkedEnvironments: (via) =>
    via === ENVIRONMENT_ID ? new Map([[EnvironmentId.make("cloud"), "Matter Cloud 1"]]) : new Map(),
}));

const CLAUDE = ProviderInstanceId.make("claudeAgent");
const CLAUDE_DRIVER = ProviderDriverKind.make("claudeAgent");
const AT = DateTime.makeUnsafe("2026-03-17T19:12:28.000Z");
const RESET = "2099-01-01T00:00:00.000Z";

function chatThread() {
  const thread = threadWithHistory("thread-statusbar", 3, {
    instanceId: CLAUDE,
    model: "claude-opus-4-6",
  });
  const providerThread: OrchestrationV2ProviderThread = {
    id: ProviderThreadId.make("provider-thread-statusbar"),
    driver: CLAUDE_DRIVER,
    providerInstanceId: CLAUDE,
    providerSessionId: null,
    appThreadId: thread.id,
    ownerNodeId: null,
    nativeThreadRef: { driver: CLAUDE_DRIVER, nativeId: "native", strength: "strong" },
    nativeConversationHeadRef: null,
    status: "idle",
    firstRunOrdinal: 1,
    lastRunOrdinal: 3,
    handoffIds: [],
    forkedFrom: null,
    pendingBackgroundTasks: [],
    contextUsage: { usedTokens: 412_000, maxTokens: 1_000_000 },
    createdAt: AT,
    updatedAt: AT,
  };
  return { ...thread, title: "Status bar prototype", providerThreads: [providerThread] };
}

function runningThread() {
  const thread = threadWithHistory("thread-statusbar-running", 1);
  const last = thread.runs.at(-1)!;
  return {
    ...thread,
    title: "Refactor relay auth",
    runs: [{ ...last, status: "running" as const, completedAt: null }],
  };
}

const vcsSnapshot = {
  _tag: "snapshot",
  local: {
    isRepo: true,
    hasPrimaryRemote: true,
    isDefaultRef: false,
    refName: "t3/prototype-desktop-status-bar",
    hasWorkingTreeChanges: true,
    workingTree: { files: [], insertions: 128, deletions: 14 },
  },
  remote: {
    hasUpstream: true,
    aheadCount: 1,
    behindCount: 0,
    pr: {
      number: 4812,
      title: "Desktop status bar",
      url: "https://github.com/acme/matter/pull/4812",
      baseRef: "main",
      headRef: "t3/prototype-desktop-status-bar",
      state: "open",
    },
  },
};

async function openApp(
  enabled: boolean,
  dark: boolean,
  route: "thread" | "draft" | "linked" = "thread",
): Promise<AsyncDisposable> {
  const style = document.createElement("style");
  style.textContent = `${stylesheet}\n${shellCss}`;
  document.head.append(style);
  document.documentElement.classList.toggle("dark", dark);
  await page.viewport(1440, 860);
  setLocalStorageItem("mattr:statusbar:v1", enabled, Schema.Boolean);
  setLocalStorageItem("mattr:sidebar:layout:v1", "timeline", Schema.String);
  const thread = chatThread();
  const environment = installFakeEnvironment(
    [thread, runningThread(), threadWithQuestion("thread-statusbar-needs", "Ship it?")],
    {
      providers: [
        {
          ...CODEX_PROVIDER,
          usageLimits: {
            checkedAt: "2026-03-17T19:12:28.000Z",
            windows: [
              { id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 22, resetsAt: RESET },
            ],
          },
        },
        {
          instanceId: "claudeAgent",
          driver: "claudeAgent",
          displayName: "Claude main",
          enabled: true,
          installed: true,
          version: "1.0.0",
          status: "ready",
          auth: { status: "authenticated" },
          checkedAt: "2026-03-17T19:12:28.000Z",
          models: [
            {
              slug: "claude-opus-4-6",
              name: "Claude Opus 4.6",
              isCustom: false,
              capabilities: null,
            },
          ],
          usageLimits: {
            checkedAt: "2026-03-17T19:12:28.000Z",
            windows: [
              {
                id: "session",
                kind: "session",
                label: "Session",
                usedPercent: 78,
                resetsAt: RESET,
              },
            ],
          },
        },
      ],
    },
  );
  const vcs = answerRpc(WS_METHODS.subscribeVcsStatus, () => Stream.make(vcsSnapshot));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make("draft-host");
  if (route === "draft") {
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
        threadId: ThreadId.make("thread-draft-host"),
      });
  }
  const path =
    route === "draft"
      ? `/draft/${draftId}`
      : route === "linked"
        ? `/linked/${ENVIRONMENT_ID}/cloud/${thread.id}`
        : `/${ENVIRONMENT_ID}/${thread.id}`;
  const router = getRouter(createMemoryHistory({ initialEntries: [path] }));
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  return {
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      vcs[Symbol.dispose]();
      environment[Symbol.dispose]();
      style.remove();
      document.documentElement.classList.remove("dark");
      localStorage.removeItem("mattr:statusbar:v1");
      localStorage.removeItem("mattr:sidebar:layout:v1");
    },
  };
}

const bar = () => document.querySelector<HTMLElement>(".msb:not(.msb-lead)");
const inBar = () => page.getByRole("contentinfo", { name: "Status bar" });
const card = () =>
  document.querySelector<HTMLElement>(
    '[data-slot="sidebar-wrapper"] > [data-slot="sidebar-inset"]',
  );

it("sits under the card and shows the chat's branch, context and each account's limit", async () => {
  await using _app = await openApp(true, false);
  await expect.element(inBar().getByText("t3/prototype-desktop-status-bar")).toBeVisible();
  await expect.element(inBar().getByText("78% left")).toBeVisible();
  await expect.element(inBar().getByText("22% left")).toBeVisible();
  await expect.element(inBar().getByText("41%")).toBeVisible();
  await expect.element(inBar().getByText("Render scenarios")).toBeVisible();
  expect(document.querySelector("[data-matter-thread-host]")).toBeNull();
  await expect.element(page.getByRole("button", { name: "Settings" }).first()).toBeVisible();
  // The sidebar's own meters and Settings row step aside while the bar shows them.
  expect(document.querySelector<HTMLElement>(".mlf-use-row")?.offsetParent ?? null).toBeNull();
  expect(
    document.querySelector<HTMLElement>(".mts-foot .mts-set")?.offsetParent ?? null,
  ).toBeNull();

  const barRect = bar()!.getBoundingClientRect();
  const cardRect = card()!.getBoundingClientRect();
  expect(barRect.height).toBe(36);
  expect(Math.round(barRect.bottom)).toBe(window.innerHeight);
  expect(Math.round(barRect.top)).toBe(Math.round(cardRect.bottom));
  expect(Math.round(barRect.left)).toBe(Math.round(cardRect.left));
  expect(Math.round(barRect.right)).toBe(Math.round(cardRect.right));

  await userEvent.click(page.getByRole("button", { name: /Context window 41% full/ }));
  await expect.element(page.getByText("412k / 1m", { exact: false })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  const claudeMeter = inBar().getByRole("button", { name: /22% left/ });
  await expect.element(claudeMeter).toBeVisible();
  expect(
    (claudeMeter.element().querySelector(".msb-tr > i") as HTMLElement | null)?.style.transform,
  ).toBe("scaleX(0.22)");
  expect(claudeMeter.element().querySelector(".msb-tr")?.getAttribute("data-tone")).toBe("warn");
  await userEvent.click(claudeMeter);
  await expect.element(page.getByText(/Usage limits ·/)).toBeVisible();
  await expect.element(page.getByRole("meter", { name: "Session: 22% left" })).toBeVisible();
  expect((document.querySelector(".mup-bar > i") as HTMLElement | null)?.style.width).toBe("22%");
});

it("draws in dark", async () => {
  await using _app = await openApp(true, true);
  await expect.element(inBar().getByText("78% left")).toBeVisible();
});

it("off draws no bar and leaves the card's gap alone", async () => {
  await using _app = await openApp(false, false);
  await expect.element(page.getByText("Status bar prototype").first()).toBeVisible();
  expect(bar()).toBeNull();
});

it("turned off live, gives the card and the sidebar's footer their room back", async () => {
  await using _app = await openApp(true, false);
  await expect.element(inBar().getByText("78% left")).toBeVisible();
  expect(getComputedStyle(card()!).marginBottom).toBe("36px");

  writeLocalStorageValue("mattr:statusbar:v1", false, true, Schema.Boolean);
  await expect.poll(() => bar()).toBeNull();
  expect(getComputedStyle(card()!).marginBottom).not.toBe("36px");
  expect(
    document.querySelector<HTMLElement>(".mts-foot .mts-set")?.offsetParent ?? null,
  ).not.toBeNull();
});

it.each(["thread", "draft"] as const)(
  "identifies the direct remote host in both the header and status bar for a %s",
  async (route) => {
    machine.remote = true;
    try {
      await using _app = await openApp(true, false, route);
      await expect
        .element(inBar().getByRole("button", { name: "Matter Cloud 2 · Connected" }))
        .toBeVisible();
      await expect
        .element(page.getByLabelText("Running on Matter Cloud 2", { exact: true }))
        .toHaveTextContent("Matter Cloud 2");
    } finally {
      machine.remote = false;
    }
  },
);

it("identifies the linked target instead of the intermediate machine", async () => {
  await using _app = await openApp(true, false, "linked");
  const label = "Running on Matter Cloud 1 (via linked environment)";
  await expect.element(inBar().getByRole("button", { name: label })).toBeVisible();
  await expect
    .element(
      page.getByRole("navigation", { name: "Thread breadcrumb" }).getByText("Matter Cloud 1"),
    )
    .toBeVisible();
});
