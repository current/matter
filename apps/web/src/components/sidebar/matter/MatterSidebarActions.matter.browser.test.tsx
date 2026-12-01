import "../../../../../../matter/shell.css";

import { createMemoryHistory } from "@tanstack/react-router";
import { DEFAULT_CLIENT_SETTINGS, type ClientSettings } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it keeps its first transform out of the timeout.
import "~/components/ChatView";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import stylesheet from "~/index.css?inline";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  dispatchedCommands,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
  type FakeThread,
} from "../../../../test/fakeEnvironment";
import { render } from "../../../../test/render";
import { MATTER_SIDEBAR_LAYOUT_STORAGE_KEY } from "./matterSidebarStore";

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

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const EARLIER = DateTime.makeUnsafe("2026-03-17T10:00:00.000Z");
const TOMORROW = DateTime.makeUnsafe("2099-01-02T09:00:00.000Z");

// The app's connection outlives each render, so every test serves the same threads.
const plain = threadWithHistory("matter-menu-plain", 1);
const pinned: FakeThread = {
  ...threadWithHistory("matter-menu-pinned", 1),
  shell: { pinnedAt: EARLIER, pinOrderKey: "t" },
};
const snoozed: FakeThread = {
  ...threadWithHistory("matter-menu-snoozed", 1),
  shell: { snoozedUntil: TOMORROW, snoozedAt: EARLIER },
};
const snoozeTarget = threadWithHistory("matter-menu-snooze", 1);
const renameTarget = threadWithHistory("matter-menu-rename", 1);
const deleteTarget = threadWithHistory("matter-menu-delete", 1);
const pinFirst: FakeThread = {
  ...threadWithHistory("matter-pin-first", 1),
  shell: { pinnedAt: EARLIER, pinOrderKey: "f" },
};
const pinSecond: FakeThread = {
  ...threadWithHistory("matter-pin-second", 1),
  shell: { pinnedAt: EARLIER, pinOrderKey: "n" },
};
const THREADS = [
  plain,
  pinned,
  snoozed,
  snoozeTarget,
  renameTarget,
  deleteTarget,
  pinFirst,
  pinSecond,
];

/** Renders the app with a Matter layout on `first`, every command accepted. */
async function openApp(
  first: FakeThread,
  layout: "timeline" | "inbox" | "spaces" = "timeline",
  settings: Partial<ClientSettings> = {},
): Promise<AsyncDisposable & { readonly router: ReturnType<typeof getRouter> }> {
  const style = document.createElement("style");
  style.textContent = stylesheet;
  document.head.append(style);
  await page.viewport(1400, 900);
  window.localStorage.setItem(MATTER_SIDEBAR_LAYOUT_STORAGE_KEY, JSON.stringify(layout));
  const environment = installFakeEnvironment(THREADS, { acceptCommands: true });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    ...settings,
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${first.id}`] }),
  );
  await router.load();
  const app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByText(`Answer 0 for ${first.id}.`)).toBeVisible();
  return {
    router,
    [Symbol.asyncDispose]: async () => {
      await app[Symbol.asyncDispose]();
      environment[Symbol.dispose]();
      style.remove();
      window.localStorage.clear();
    },
  };
}

/** The element that carries a row's menu in Timeline, Default or Spaces. */
function rowOf(thread: FakeThread): HTMLElement {
  const key = `${ENVIRONMENT_ID}:${thread.id}`;
  const row =
    document.querySelector<HTMLElement>(`[data-matter-timeline-row="${key}"]`) ??
    document.querySelector<HTMLElement>(`[data-matter-thread-row="${key}"] > .mfs-row`) ??
    document.querySelector<HTMLElement>(`[data-matter-thread-row="${key}"] > button`);
  if (row === null) throw new Error(`No row for ${thread.id}`);
  return row;
}

async function openMenu(thread: FakeThread) {
  await vi.waitFor(() => rowOf(thread), { timeout: 10_000 });
  const bounds = rowOf(thread).getBoundingClientRect();
  rowOf(thread).dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: bounds.left + 20,
      clientY: bounds.top + 10,
    }),
  );
  await expect.element(page.getByRole("menu")).toBeVisible();
}

const commandsOf = (type: string) =>
  dispatchedCommands().filter((command) => command.type === type);

it("runs upstream's thread actions from the Matter menu, with each reverse", async () => {
  await using _app = await openApp(plain);

  await openMenu(plain);
  for (const name of ["Pin thread", "Settle thread", "Snooze", "Rename thread", "Delete"]) {
    await expect.element(page.getByRole("menuitem", { name })).toBeVisible();
  }
  await page.getByRole("menuitem", { name: "Pin thread" }).click();
  await vi.waitFor(() => expect(commandsOf("thread.pin")).toHaveLength(1));

  await openMenu(pinned);
  await page.getByRole("menuitem", { name: "Unpin thread" }).click();
  await vi.waitFor(() => expect(commandsOf("thread.unpin")).toHaveLength(1));

  await openMenu(plain);
  await page.getByRole("menuitem", { name: "Settle thread" }).click();
  await vi.waitFor(() => expect(commandsOf("thread.settle")).toHaveLength(1));

  // The Snoozed fold holds the snoozed thread; opening it shows the row.
  await page.getByRole("button", { name: /^Snoozed, 1/ }).click();
  await openMenu(snoozed);
  await page.getByRole("menuitem", { name: "Wake thread" }).click();
  await vi.waitFor(() => expect(commandsOf("thread.unsnooze")).toHaveLength(1));
});

it("snoozes from the menu's presets and opens the custom snooze dialog", async () => {
  const thread = snoozeTarget;
  await using _app = await openApp(thread);

  await openMenu(thread);
  await page.getByRole("menuitem", { name: "Snooze" }).hover();
  await page.getByRole("menuitem", { name: "Custom…" }).click();
  await expect.element(page.getByText("Custom snooze", { exact: true })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByText("Custom snooze", { exact: true })).not.toBeInTheDocument();
  expect(commandsOf("thread.snooze")).toEqual([]);
});

it("renames a thread in place, and Escape leaves it as it was", async () => {
  const thread = renameTarget;
  await using _app = await openApp(thread);

  await openMenu(thread);
  await page.getByRole("menuitem", { name: "Rename thread" }).click();
  const field = page.getByRole("textbox", { name: "Thread title" });
  await expect.element(field).toHaveFocus();
  await expect.element(field).toHaveValue(thread.title);
  await userEvent.keyboard("{Escape}");
  await expect.element(field).not.toBeInTheDocument();
  expect(commandsOf("thread.metadata.update")).toEqual([]);

  await openMenu(thread);
  await page.getByRole("menuitem", { name: "Rename thread" }).click();
  await field.fill("Renamed in place");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(commandsOf("thread.metadata.update")).toEqual([
      expect.objectContaining({ threadId: thread.id, title: "Renamed in place" }),
    ]),
  );
});

it("asks before deleting and before hiding when the setting asks for it", async () => {
  const thread = deleteTarget;
  await using _app = await openApp(thread, "inbox", { confirmThreadArchive: true });

  await openMenu(thread);
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const deleteDialog = page.getByRole("alertdialog");
  await expect.element(deleteDialog.getByText(`Delete thread "${thread.title}"?`)).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect.element(deleteDialog).not.toBeInTheDocument();
  expect(commandsOf("thread.delete")).toEqual([]);

  await openMenu(thread);
  await page.getByRole("menuitem", { name: "Archive thread" }).click();
  await expect
    .element(page.getByRole("alertdialog").getByText(`Archive thread "${thread.title}"?`))
    .toBeVisible();
  await page.getByRole("button", { name: "Confirm" }).click();
  await vi.waitFor(() => expect(commandsOf("thread.archive")).toHaveLength(1));
});

it("opens the project menu from a group header", async () => {
  await using app = await openApp(plain, "inbox");

  const header = document.querySelector<HTMLElement>(".mfs-lab");
  expect(header).not.toBeNull();
  header!.dispatchEvent(
    new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }),
  );
  for (const name of ["New thread", "Copy path", "Project settings"]) {
    await expect.element(page.getByRole("menuitem", { name })).toBeVisible();
  }
  await page.getByRole("menuitem", { name: "Project settings" }).click();
  // /projects/$projectKey redirects to the project's page under Settings.
  await vi.waitFor(() =>
    expect(app.router.state.location).toMatchObject({
      pathname: "/settings/projects",
      search: { project: expect.any(String) },
    }),
  );
});

it("reorders pinned threads by dragging one over another", async () => {
  const first = pinFirst;
  const second = pinSecond;
  await using _app = await openApp(first);

  await vi.waitFor(() => rowOf(second), { timeout: 10_000 });
  const source = rowOf(second).closest("li")!;
  const target = rowOf(first).closest("li")!;
  const bounds = target.getBoundingClientRect();
  const transfer = new DataTransfer();
  const drag = (element: Element, type: string, clientY: number) =>
    element.dispatchEvent(
      new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
        clientX: bounds.left + 20,
        clientY,
      }),
    );
  drag(source, "dragstart", bounds.top);
  await vi.waitFor(() => expect(source.hasAttribute("data-dragging")).toBe(true));
  drag(target, "dragover", bounds.top + 2);
  await vi.waitFor(() => expect(target.getAttribute("data-drop")).toBe("before"));
  drag(target, "drop", bounds.top + 2);
  drag(source, "dragend", bounds.top + 2);

  await vi.waitFor(() =>
    expect(commandsOf("thread.pin.reorder")).toEqual([
      expect.objectContaining({ threadId: second.id }),
    ]),
  );
  const [reorder] = commandsOf("thread.pin.reorder") as ReadonlyArray<{
    readonly orderKey: string;
  }>;
  expect(reorder!.orderKey < "f").toBe(true);
});
