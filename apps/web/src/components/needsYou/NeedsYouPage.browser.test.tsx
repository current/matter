import {
  PlanId,
  EnvironmentId,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { MatterDecision } from "@t3tools/contracts/matterDecisions";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { minuteTick } from "@t3tools/client-runtime/clock";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { appAtomRegistry as registry, AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import * as Atom from "effect/reactivity/Atom";
import { act, render, stubGlobal } from "../../../test/render";
import "../../index.css";
import { MatterDecisionRow, type DecisionInput } from "../decisions/MatterDecisionRow";
import { MatterAttentionCycling } from "../sidebar/matter/MatterAttentionCycling.matter";
import { NeedsYouPage } from "./NeedsYouPage";
import { SidebarProvider } from "../ui/sidebar";
import { serverEnvironment } from "../../state/server";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import {
  answerRpc,
  installFakeEnvironment,
  threadWithHistory,
  threadWithQuestion,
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
    return (
      <div className={dark ? "dark" : ""} style={{ width: 410 }}>
        {rows.map((row) => (
          <MatterDecisionRow
            key={row.id}
            environmentId={EnvironmentId.make("local")}
            item={row}
            thread="Matter · Side questions"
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
it("previews the exact reply and exposes Undo only for a pending send", async () => {
  const { List, onAct } = setup();
  await using screen = await render(<List rows={[item]} />);
  const pick = page.getByRole("button", { name: "Delegate port" });
  expect(pick.element().querySelector("kbd")?.textContent).toBe("1");
  await pick.hover();
  await expect.element(page.getByRole("tooltip")).toHaveTextContent("Delegate the #59890 port.");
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
    const row = screen.container.querySelector("[data-decision-row]")!;
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
  }
  await page.getByRole("button", { name: "Send", exact: true }).click();
  expect(onAct).toHaveBeenCalledWith({ action: "reply", optionIds: ["4", "1"] });
});
it("sends native provider values and restores snoozed or dismissed rows", async () => {
  const { List, onAct, onAnswer } = setup();
  const native: MatterDecision = {
    ...item,
    id: "native",
    source: { kind: "user_input", requestId: RuntimeRequestId.make("request"), questionId: "q" },
    allowedActions: ["answer"],
    options: [{ id: "native", label: "Default", replyText: "provider_value" }],
  };
  await using screen = await render(<List rows={[item, native]} />);
  await page.getByRole("button", { name: "Default" }).click();
  expect(onAnswer).toHaveBeenCalledWith("provider_value");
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

it("lists a chat question and, only while the inbox is on, its decisions", async () => {
  const settings = Atom.make({
    ...DEFAULT_SERVER_SETTINGS,
    decisionInboxProseExtractionEnabled: true,
  });
  using _environment = installFakeEnvironment([
    threadWithHistory("thread", 1),
    threadWithQuestion("ask", "Ship it now?"),
  ]);
  using _assets = answerRpc(WS_METHODS.assetsCreateUrl, () =>
    Effect.succeed({ relativeUrl: "/favicon.ico", expiresAt: 0 }),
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
        const { action } = JSON.parse(String(init.body)) as DecisionInput;
        decisions = decisions.map((d) =>
          !path.endsWith("/" + d.id + "/actions")
            ? d
            : action === "snooze"
              ? { ...d, snoozedUntil: "2099-01-01T00:00:00Z", allowedActions: ["open", "unsnooze"] }
              : {
                  ...d,
                  dismissed: action === "dismiss",
                  allowedActions: action === "dismiss" ? ["open", "restore"] : item.allowedActions,
                },
        );
        return Response.json({ ok: true });
      }
      return Response.json({ revision: 1, decisions });
    }),
  );
  await page.viewport(900, 900);
  await using screen = await render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <MatterAttentionCycling />
        <section aria-label="Frame" tabIndex={-1}>
          <NeedsYouPage />
        </section>
      </SidebarProvider>
    </AppAtomRegistryProvider>,
  );
  const row = (name: string | RegExp) => page.getByRole("button", { name });
  const waiting = () => page.getByRole("list", { name: "Needs you" }).getByRole("listitem");
  await expect.element(page.getByText("1 waiting")).toBeVisible();
  await row(/^Continue/).click();
  await expect.element(row("Submit")).toBeEnabled();
  expect(paths).toEqual([]);

  await act(() =>
    registry.set(settings, { ...registry.get(settings), decisionInboxEnabled: true }),
  );
  await expect.element(page.getByText("3 waiting")).toBeVisible();
  expect(paths.slice(0, 2)).toEqual(["/api/mattr/decisions/events", "/api/mattr/decisions"]);
  // What arrived never takes the place of the row being answered.
  await expect.element(row("Submit")).toBeEnabled();
  expect(waiting().elements()).toHaveLength(3);

  await row(/Approval$/).click();
  await expect.element(page.getByText("vp test run sidebar")).toBeVisible();
  await expect.element(page.getByText("Elevated access")).toBeVisible();
  // The page's frame has focus when it opens, and the keys work from there.
  page.getByRole("region", { name: "Frame" }).element().focus();
  await userEvent.keyboard("j");
  await expect.element(page.getByText("Check keyboard navigation")).toBeVisible();
  await expect.element(page.getByText("+2 more")).toBeVisible();
  await userEvent.keyboard("s");
  await expect.element(page.getByText("2 waiting")).toBeVisible();

  await row(new RegExp(view.headline)).click();
  await row("screen.png").click();
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await row("Diff").click();
  await expect.element(page.getByText("+const gap = 8")).toBeVisible();
  const image = page.getByRole("img", { name: "screen.png" }).element();
  await act(() => {
    image.dispatchEvent(new Event("error"));
  });
  await expect.element(page.getByRole("img", { name: "Image unavailable" })).toBeVisible();

  await row("Clear optional").click();
  await expect.element(page.getByText("Optional decisions cleared")).toBeVisible();
  expect(decisions.filter((d) => d.dismissed).map((d) => d.id)).toEqual(["port", "old"]);
  await row("Undo").click();
  await expect.element(row("Clear optional")).toBeVisible();
  expect(decisions.some((d) => d.dismissed)).toBe(false);
  await expect.element(page.getByText("2 waiting")).toBeVisible();

  await act(() =>
    registry.set(settings, { ...registry.get(settings), decisionInboxEnabled: false }),
  );
  await expect.element(page.getByText("1 waiting")).toBeVisible();
  expect(screen.container.querySelector("[data-decision-row]")).toBeNull();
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
