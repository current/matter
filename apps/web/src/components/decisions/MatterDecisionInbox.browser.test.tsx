import {
  DEFAULT_SERVER_SETTINGS,
  WS_METHODS,
  PlanId,
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  type MatterDecision,
} from "@t3tools/contracts";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { appAtomRegistry as registry, AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { Atom } from "effect/reactivity";
import { act, render, stubGlobal } from "../../../test/render";
import "../../index.css";
import { MatterDecisionRow, type DecisionInput } from "./MatterDecisionRow";
import { useDecisionKeys } from "./MatterDecisionInbox";

import { DecisionHosts } from "./decisionHosts";
import { Route } from "../../routes/_chat.needs-you";
import { SidebarProvider } from "../ui/sidebar";
import { serverEnvironment } from "../../state/server";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import {
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  type FakeDriver,
} from "../../../test/fakeEnvironment";

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- connect the route to the in-process environment driver
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

const item: MatterDecision = {
  id: "port",
  revision: "r1",
  source: { kind: "prose_decision", runId: "run", itemId: "item" },
  rootThreadId: ThreadId.make("thread"),
  targetThreadId: ThreadId.make("thread"),
  projectId: ProjectId.make("p"),
  sourceAnchor: "message",
  createdAt: "2026-12-19T10:01:00Z",
  updatedAt: "2",
  headline: "Delegate the #59890 port or wait for upstream?",
  contextLine: "The port brings side questions to Matter.",
  sourceExcerpt: "Should I delegate the #59890 port or wait for upstream?",
  options: [
    { id: "one", label: "Delegate port", replyText: "Delegate the #59890 port." },
    { id: "two", label: "Wait", replyText: "Wait for upstream on #59890." },
  ],
  selectionMode: "single",
  freeformAllowed: true,
  urgency: "optional",
  snoozedUntil: null,
  dismissed: false,
  pendingDispatch: null,
  failedDraft: null,
  allowedActions: ["reply", "snooze", "dismiss", "open"],
};
function setup() {
  const onAct = vi.fn(async (_input: DecisionInput) => true);
  const onAnswer = vi.fn(async (_text: string) => true);
  const onOpen = vi.fn();
  const onArchive = vi.fn(async () => true);
  function List({ rows, dark = false }: { rows: readonly MatterDecision[]; dark?: boolean }) {
    const [selected, setSelected] = useState(0);
    const root = useDecisionKeys();
    return (
      <div ref={root} className={dark ? "dark" : ""} style={{ width: 410 }}>
        {rows.map((row, i) => (
          <MatterDecisionRow
            key={row.id}
            environmentId={EnvironmentId.make("local")}
            item={row}
            thread="Matter · Side questions"
            selected={i === selected}
            onSelect={() => setSelected(i)}
            onArchive={onArchive}
            onAct={onAct}
            onAnswer={onAnswer}
            onOpen={onOpen}
          />
        ))}
      </div>
    );
  }
  return { List, onAct, onAnswer, onOpen, onArchive };
}
it("previews the exact reply, expands the source and exposes Undo only for a pending send", async () => {
  const { List, onAct } = setup();
  await using screen = await render(<List rows={[item]} />);
  const pick = page.getByRole("button", { name: "Delegate port" });
  expect(pick.element().querySelector("kbd")?.textContent).toBe("1");
  const height = screen.container.querySelector("article")!.clientHeight;
  await pick.hover();
  await expect.element(page.getByRole("tooltip")).toHaveTextContent("Delegate the #59890 port.");
  expect(screen.container.querySelector("article")!.clientHeight).toBe(height);
  await page.getByRole("button", { name: item.headline }).click();
  await expect.element(page.getByText(item.sourceExcerpt)).toBeVisible();
  await pick.click();
  expect(onAct).toHaveBeenCalledWith({ action: "reply", optionIds: ["one"] });
  await screen.rerender(
    <List
      rows={[
        {
          ...item,
          pendingDispatch: { id: "send", sendAt: "3" },
          allowedActions: ["undo", "send_now"],
        },
      ]}
    />,
  );
  await page.getByRole("button", { name: "Undo" }).click();
  expect(onAct).toHaveBeenLastCalledWith({ action: "undo", pendingId: "send" });
});
it("keeps the fifth choice and submits selected phases without overflowing in either theme", async () => {
  const { List, onAct } = setup();
  const phases: MatterDecision = {
    ...item,
    selectionMode: "multi",
    options: Array.from({ length: 5 }, (_, i) => ({
      id: String(i),
      label: "Phase " + (i + 1),
      replyText: "Implement phase " + (i + 1),
    })),
  };
  await using screen = await render(<List rows={[phases]} />);
  await page.getByRole("button", { name: "Choose…" }).click();
  await page.getByRole("checkbox", { name: "Phase 5" }).click();
  await page.getByRole("checkbox", { name: "Phase 2" }).click();
  for (const dark of [true, false]) {
    await screen.rerender(<List rows={[phases]} dark={dark} />);
    const row = screen.container.querySelector("article")!;
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
  }
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect(onAct).toHaveBeenCalledWith({ action: "reply", optionIds: ["4", "1"] });
});
it("navigates safely, sends native provider values only by click, and restores snoozed or dismissed rows", async () => {
  const { List, onAct, onAnswer, onOpen } = setup();
  const native: MatterDecision = {
    ...item,
    id: "native",
    source: { kind: "user_input", requestId: RuntimeRequestId.make("request"), questionId: "q" },
    allowedActions: ["answer"],
    options: [{ id: "native", label: "Default", replyText: "provider_value" }],
  };
  await using screen = await render(<List rows={[item, native]} />);
  const menu = document.createElement("div");
  menu.setAttribute("role", "menu");
  screen.container.append(menu);
  await userEvent.keyboard("e");
  expect(onOpen).not.toHaveBeenCalled();
  menu.hidden = true;
  await userEvent.keyboard("j1e");
  menu.remove();
  expect(onAnswer).not.toHaveBeenCalled();
  expect(onOpen).toHaveBeenCalledOnce();
  await page.getByRole("button", { name: "Default" }).click();
  expect(onAnswer).toHaveBeenCalledWith("provider_value");
  await userEvent.keyboard("k2s");
  expect(onAct).toHaveBeenCalledWith({ action: "reply", optionIds: ["two"] });
  expect(onAct).toHaveBeenCalledWith({ action: "snooze" });
  await screen.rerender(
    <List
      rows={[
        { ...item, snoozedUntil: "4", allowedActions: ["unsnooze"] },
        { ...native, dismissed: true, allowedActions: ["restore"] },
      ]}
    />,
  );
  await page.getByRole("button", { name: "Unsnooze" }).click();
  await page.getByRole("button", { name: "Restore" }).click();
  expect(onAct).toHaveBeenCalledWith({ action: "unsnooze" });
  expect(onAct).toHaveBeenCalledWith({ action: "restore" });
});

it("keeps live blockers visible and offers archive or keep open for a merged PR", async () => {
  const { List, onArchive, onAct } = setup();
  const blockers = ["secret_request", "link_request", "proposed_plan"].map(
    (kind) =>
      ({
        ...item,
        id: kind,
        source: { kind },
        allowedActions: ["open", "snooze"],
      }) as MatterDecision,
  );
  await using screen = await render(<List rows={blockers} />);
  await expect.element(page.getByRole("button", { name: "Dismiss" })).not.toBeInTheDocument();
  expect(page.getByRole("button", { name: "Snooze 1h" }).elements()).toHaveLength(3);
  const merged: MatterDecision = {
    ...item,
    id: "merged",
    source: { kind: "merge_settle" },
    sourceAnchor: "42",
    allowedActions: ["open", "snooze", "dismiss"],
  };
  await screen.rerender(<List rows={[merged]} />);
  await page.getByRole("button", { name: "Settle" }).click();
  expect(onArchive).toHaveBeenCalledOnce();
  await page.getByRole("button", { name: "Keep open" }).click();
  expect(onAct).toHaveBeenCalledWith({ action: "dismiss" });
});

it("keeps the disabled route offline, connects only while enabled, filters reviews and restores optional choices", async () => {
  const settings = Atom.make({
    ...DEFAULT_SERVER_SETTINGS,
    decisionInboxProseExtractionEnabled: true,
  });
  using _environment = installFakeEnvironment([threadWithHistory("thread", 1)]);
  using _assets = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/favicon.ico", expiresAt: 0 }),
  );
  using _update = answerRpc(
    WS_METHODS.serverUpdateSettings,
    ({ patch }: { patch: Partial<typeof DEFAULT_SERVER_SETTINGS> }) => {
      registry.set(settings, { ...registry.get(settings), ...patch });
      return Effect.succeed(registry.get(settings));
    },
  );
  using _settings = vi.spyOn(serverEnvironment, "settingsValueAtom").mockReturnValue(settings);
  const meta = {
    projectName: "Matter",
    branch: "feat/side-questions",
    providerDriver: "claudeAgent",
    waitingSinceMs: 1,
  };
  const view: MatterDecision = {
    ...item,
    meta,
    visualCategory: "ui",
    createdAt: minuteTick.getSnapshot() + ":00Z",
    options: item.options.map((o, i) => ({ ...o, recommended: i === 0 })),
    media: [{ _tag: "workspace-file", path: "screen.png" }],
    diffSummary: {
      files: [{ path: "src/Sidebar.tsx", additions: 48, deletions: 12 }],
      totalAdditions: 48,
      totalDeletions: 12,
      previewPath: "src/Sidebar.tsx",
      previewLines: ["-const gap = 4", "+const gap = 8"],
    },
  };
  const approval: MatterDecision = {
    ...view,
    id: "approval",
    source: { kind: "approval", requestId: RuntimeRequestId.make("request") },
    visualCategory: "approval",
    urgency: "blocking",
    media: [],
    options: [],
    sourceExcerpt: "",
    allowedActions: ["open", "snooze"],
    approvalPreview: { risk: "elevated", commandOrTool: "vp test run sidebar" },
  };
  const plan: MatterDecision = {
    ...item,
    meta,
    id: "plan",
    source: { kind: "proposed_plan" },
    visualCategory: "plan",
    urgency: "blocking",
    options: [],
    allowedActions: ["open", "snooze"],
    planPreview: {
      planId: PlanId.make("plan"),
      steps: ["Update the sidebar", "Check keyboard navigation"],
      totalSteps: 4,
    },
  };
  const old: MatterDecision = {
    ...item,
    id: "old",
    headline: "Keep the old shortcut?",
    createdAt: "2020-01-01T00:00:00Z",
  };
  let decisions = [view, approval, plan, old];
  const paths: string[] = [];
  let streamSignal: AbortSignal | null | undefined;
  const fetchHost = globalThis.fetch;
  using _fetch = stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const path = new URL(
        input instanceof Request ? input.url : String(input),
        window.location.href,
      ).pathname;
      if (!path.startsWith("/api/mattr/decisions")) return fetchHost(input, init);
      paths.push(path);
      if (path.endsWith("/events")) {
        streamSignal = init?.signal;
        return new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener("abort", () => controller.close());
            },
          }),
        );
      }
      if (init?.method === "POST") {
        const dismiss = JSON.parse(String(init.body)).action === "dismiss";
        decisions = decisions.map((d) =>
          path.endsWith("/" + d.id + "/actions")
            ? {
                ...d,
                dismissed: dismiss,
                allowedActions: dismiss ? ["open", "restore"] : item.allowedActions,
              }
            : d,
        );
        return Response.json({ ok: true });
      }
      return Response.json({ revision: 1, decisions });
    }),
  );
  const NeedsYou = Route.options.component!;
  await page.viewport(900, 900);
  await using screen = await render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <DecisionHosts />
        <NeedsYou />
      </SidebarProvider>
    </AppAtomRegistryProvider>,
  );
  await expect.element(page.getByText("Decision inbox is off")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Enable" })).toBeVisible();
  expect(paths).toEqual([]);
  await page.getByRole("button", { name: "Enable" }).click();
  await expect.element(page.getByText("Check keyboard navigation")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Approve plan" })).not.toBeInTheDocument();
  expect(paths.slice(0, 2)).toEqual(["/api/mattr/decisions/events", "/api/mattr/decisions"]);
  expect(screen.container.querySelector("code")?.textContent).toBe("vp test run sidebar");
  const click = (name: string | RegExp) => page.getByRole("button", { name }).click();
  await expect.element(page.getByText("Elevated access")).toBeVisible();
  await expect.element(page.getByText("+2 more")).toBeVisible();
  await expect.element(page.getByText(old.headline)).not.toBeInTheDocument();
  await click(/Older decisions/);
  await expect.element(page.getByText(old.headline)).toBeVisible();
  await click(/Older decisions/);
  for (const dark of [true, false]) {
    document.documentElement.classList.toggle("dark", dark);
    for (const row of screen.container.querySelectorAll("article"))
      expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
  }
  await click(/Reviews/);
  await expect.element(page.getByText(view.headline)).not.toBeInTheDocument();
  await click(/Blocking/);
  await expect.element(page.getByText("Check keyboard navigation")).toBeVisible();
  await click(/Optional/);
  await expect.element(page.getByText("Check keyboard navigation")).not.toBeInTheDocument();
  await click(/^All/);
  await click("screen.png");
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  const card = page
    .getByRole("article")
    .filter({ has: page.getByRole("button", { name: "screen.png" }) });
  await card.getByRole("button", { name: "Sidebar.tsx" }).click();
  await expect.element(page.getByText("src/Sidebar.tsx")).toBeVisible();
  await card.getByRole("button", { name: "Diff" }).click();
  await expect.element(page.getByText("+const gap = 8")).toBeVisible();
  const image = card.getByRole("img", { name: "screen.png" }).element();
  await act(() => {
    image.dispatchEvent(new Event("error"));
  });
  await expect.element(page.getByRole("img", { name: "Image unavailable" })).toBeVisible();
  await click("Clear optional");
  await expect.element(page.getByText(view.headline)).not.toBeInTheDocument();
  expect(decisions.filter((d) => d.dismissed).map((d) => d.id)).toEqual(["port", "old"]);
  await click("Undo");
  await expect.element(page.getByText(view.headline)).toBeVisible();
  expect(decisions.some((d) => d.dismissed)).toBe(false);
  await click("Clear optional");
  await click("Snoozed and dismissed");
  await page.getByRole("button", { name: "Restore" }).first().click();
  await expect.element(page.getByRole("button", { name: "Restore" })).toHaveLength(1);
  await act(() =>
    registry.set(settings, { ...registry.get(settings), decisionInboxEnabled: false }),
  );
  await expect.element(page.getByText("Decision inbox is off")).toBeVisible();
  expect(streamSignal?.aborted).toBe(true);
  const count = paths.length;
  window.dispatchEvent(new Event("focus"));
  expect(paths).toHaveLength(count);
});

it("steers with the exact custom text without selecting a suggested answer", async () => {
  const { List, onAct } = setup();
  await using screen = await render(<List rows={[item]} />);
  await expect.element(screen.getByText(item.contextLine)).toBeVisible();
  await screen.getByRole("button", { name: "Steer instead…" }).click();
  await screen.getByRole("textbox").fill("Port only the keyboard shortcut.");
  await screen.getByRole("button", { name: "Send", exact: true }).click();
  expect(onAct).toHaveBeenCalledWith({ action: "reply", text: "Port only the keyboard shortcut." });
});
