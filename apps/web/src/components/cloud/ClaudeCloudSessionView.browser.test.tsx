import {
  CLAUDE_CLOUD_THREAD_ID_PREFIX,
  NodeId,
  ProviderDriverKind,
  ClaudeCloudTranscriptResponse,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  TurnItemId,
  type ClaudeCloudPendingRequest,
  type ClaudeCloudRemoteSession,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { closeClaudeCloudDialog, useClaudeCloudDialog } from "../../addons/claudeCloudApi";
import { SidebarProvider } from "../ui/sidebar";
import { resetClaudeCloudStoreForTests } from "./claudeCloudStore";

const config = vi.hoisted(() => ({ baseUrl: "http://server.test", headers: {} }));

vi.mock(import("../../addons/matterApi"), async (original) => ({
  ...(await original()),
  useMatterApiConfig: () => config,
}));

import { ClaudeCloudSessionView } from "./ClaudeCloudSessionView";

const SESSION_ID = "cse_01CLOUDTEST1234";
const threadId = ThreadId.make(`${CLAUDE_CLOUD_THREAD_ID_PREFIX}${SESSION_ID}`);
const encodeTranscript = Schema.encodeSync(Schema.toCodecJson(ClaudeCloudTranscriptResponse));

const at = (second: number) =>
  DateTime.makeUnsafe(new Date(Date.UTC(2026, 10, 27, 9, 0, second)).toISOString());

const base = (id: string, ordinal: number) => ({
  id: TurnItemId.make(id),
  threadId,
  runId: null,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: at(ordinal),
  completedAt: at(ordinal),
  updatedAt: at(ordinal),
});

const userItem = (id: string, ordinal: number, text: string): OrchestrationV2TurnItem => ({
  ...base(id, ordinal),
  type: "user_message",
  messageId: MessageId.make(`message-${id}`),
  text,
  attachments: [],
  inputIntent: "turn_start",
  createdBy: "user",
  creationSource: "web",
});

const transcriptItems: ReadonlyArray<OrchestrationV2TurnItem> = [
  userItem("user-1", 1, "Run the test suite and fix failures."),
  {
    ...base("bash-1", 2),
    type: "command_execution",
    input: "vp test run",
    output: "214 passed",
    exitCode: 0,
  },
  {
    ...base("assistant-1", 3),
    type: "assistant_message",
    messageId: MessageId.make("message-assistant-1"),
    text: "All 214 tests pass on the branch.",
    streaming: false,
  },
];

const session = (overrides: Partial<ClaudeCloudRemoteSession> = {}): ClaudeCloudRemoteSession => ({
  id: SESSION_ID,
  url: `https://claude.ai/code/${SESSION_ID}`,
  title: "Fix flaky tests",
  instanceId: ProviderInstanceId.make("claudeAgent"),
  state: "running",
  unread: false,
  origin: "cli",
  repository: "current/matter",
  branch: "fix/flaky",
  model: "claude-opus-5-5",
  createdAt: "2026-11-27T09:00:00.000Z",
  updatedAt: "2026-11-27T09:00:03.000Z",
  summary: null,
  needsAction: null,
  contextUsage: null,
  tracked: null,
  ...overrides,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function useCloudServer(options: {
  readonly session: ClaudeCloudRemoteSession;
  readonly items?: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly pendingRequest?: ClaudeCloudPendingRequest | null;
  readonly onFollowUp?: (prompt: string) => Promise<Response> | Response;
}) {
  resetClaudeCloudStoreForTests();
  let rev = 1;
  let delta: ReadonlyArray<OrchestrationV2TurnItem> = [];
  const followUps: Array<string> = [];
  const writes: Array<{ readonly path: string; readonly body: Record<string, unknown> }> = [];
  const transcript = (full: boolean, turnItems: ReadonlyArray<OrchestrationV2TurnItem>) =>
    json(
      encodeTranscript({
        session: options.session,
        rev,
        full,
        turnItems,
        pendingRequest: options.pendingRequest ?? null,
        canInterrupt: true,
      }),
    );
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/mattr/claude-cloud/remote-sessions") {
      return json({ sessions: [options.session], problems: [] });
    }
    if (url.pathname === `/api/mattr/claude-cloud/remote-sessions/${SESSION_ID}/transcript`) {
      if (!url.searchParams.has("sinceRev")) {
        return transcript(true, options.items ?? transcriptItems);
      }
      const items = delta;
      delta = [];
      return transcript(false, items);
    }
    if (url.pathname === "/api/mattr/claude-cloud/followup") {
      const body = JSON.parse(String(init?.body)) as { prompt: string };
      followUps.push(body.prompt);
      return options.onFollowUp
        ? options.onFollowUp(body.prompt)
        : json({ sessionId: SESSION_ID, reply: null });
    }
    if (
      ["respond", "permission-mode", "archive", "interrupt", "rename"].some(
        (path) => url.pathname === `/api/mattr/claude-cloud/${path}`,
      )
    ) {
      writes.push({
        path: url.pathname.split("/").at(-1) ?? "",
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      return json({ ok: true });
    }
    return json({ error: "not_found" }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    followUps,
    writes,
    /** The next delta read returns these items. */
    deliver: (items: ReadonlyArray<OrchestrationV2TurnItem>) => {
      rev += 1;
      delta = items;
    },
    [Symbol.dispose]: () => {
      vi.unstubAllGlobals();
      resetClaudeCloudStoreForTests();
    },
  };
}

const renderView = () => {
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1000px; display: flex; flex-direction: column;";
  return render(
    <SidebarProvider>
      <ClaudeCloudSessionView sessionId={SESSION_ID} instanceId={null} />
    </SidebarProvider>,
    { container },
  );
};

describe("ClaudeCloudSessionView", () => {
  it("draws the transcript through the chat timeline with the session's state", async () => {
    using _server = useCloudServer({ session: session() });
    await using screen = await renderView();

    await expect.element(page.getByText("Run the test suite and fix failures.")).toBeVisible();
    await expect.element(page.getByText("All 214 tests pass on the branch.")).toBeVisible();
    await expect.element(page.getByText("vp test run")).toBeVisible();
    await expect.element(page.getByRole("heading", { name: "Fix flaky tests" })).toBeVisible();
    const chip = screen.container.querySelector("[data-claude-cloud-header-state]");
    expect(chip?.getAttribute("data-claude-cloud-header-state")).toBe("running");
    await expect.element(page.getByText("Working", { exact: true }).first()).toBeVisible();
    await expect.element(page.getByText("fix/flaky", { exact: true })).toBeVisible();
    expect(
      screen.container
        .querySelector("[data-claude-cloud-source]")
        ?.textContent?.startsWith("matter"),
    ).toBe(true);
    await expect.element(page.getByRole("button", { name: "Stop generation" })).toBeVisible();
  });

  it("finds in the transcript, stepping to a match scrolled out of view", async () => {
    const filler = Array.from({ length: 6 }, () => "The suite runs green on every shard.").join(
      "\n\n",
    );
    const items = Array.from({ length: 24 }, (_, index) => [
      userItem(
        `user-${index}`,
        index * 2,
        index === 0 ? "Where does the zephyr flag live?" : `Question ${index}`,
      ),
      {
        ...base(`assistant-${index}`, index * 2 + 1),
        type: "assistant_message" as const,
        messageId: MessageId.make(`message-assistant-${index}`),
        text: index === 23 ? "The zephyr flag sits beside the zephyr cache." : filler,
        streaming: false,
      },
    ]).flat();
    using _server = useCloudServer({ session: session({ state: "idle" }), items });
    await using screen = await renderView();
    await expect
      .element(page.getByText("The zephyr flag sits beside the zephyr cache."))
      .toBeVisible();

    await userEvent.keyboard("{ControlOrMeta>}f{/ControlOrMeta}");
    const input = page.getByRole("searchbox", { name: "Find in thread" });
    await expect.element(input).toHaveFocus();
    await userEvent.fill(input, "zephyr");
    const count = () => screen.container.querySelector("[data-matter-find-count]")?.textContent;
    // Find starts from the viewport, which shows the last reply.
    await vi.waitFor(() => expect(count()).toBe("2/3"));
    const active = () => [...(CSS.highlights.get("t3-thread-find-active") ?? [])] as Range[];
    const activeIn = (messageId: string) =>
      document
        .querySelector(`[data-message-id="${messageId}"]`)
        ?.contains(active()[0]?.startContainer ?? null) === true;
    await vi.waitFor(() => expect(activeIn("message-assistant-23")).toBe(true));
    const firstQuestion = page.getByText("Where does the zephyr flag live?");
    await expect.element(firstQuestion).not.toBeInViewport();

    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(count()).toBe("3/3"));
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(count()).toBe("1/3"));
    await vi.waitFor(() => expect(activeIn("message-user-0")).toBe(true));
    await expect.element(firstQuestion).toBeInViewport();

    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await vi.waitFor(() => expect(count()).toBe("3/3"));
    await vi.waitFor(() => expect(activeIn("message-assistant-23")).toBe(true));

    await userEvent.keyboard("{Escape}");
    await expect.element(input).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("textbox", { name: "Reply to Claude Cloud" }))
      .toHaveFocus();
  });

  it("echoes a sent message until the transcript shows it, then shows it once", async () => {
    let release: (() => void) | null = null;
    using server = useCloudServer({
      session: session({ state: "idle" }),
      onFollowUp: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(json({ sessionId: SESSION_ID, reply: null }));
        }),
    });
    await using _screen = await renderView();
    await expect.element(page.getByText("All 214 tests pass on the branch.")).toBeVisible();
    await expect.element(page.getByText("Idle", { exact: true })).toBeVisible();

    const composer = page.getByRole("textbox", { name: "Reply to Claude Cloud" });
    await userEvent.fill(composer, "Ship it");
    await userEvent.keyboard("{Enter}");

    await expect.element(page.getByText("Ship it", { exact: true })).toBeVisible();
    const sent = () => page.getByText("Ship it", { exact: true }).element();
    // The server's copy keeps the message's id, so the chat holds its place on it.
    const sentId = () => sent().closest("[data-message-id]")?.getAttribute("data-message-id");
    const echoId = sentId();
    expect(echoId).toMatch(/^claude-cloud-echo-/);
    await expect.element(composer).toHaveValue("");
    expect(server.followUps).toEqual(["Ship it"]);

    server.deliver([userItem("user-2", 4, "Ship it"), userItem("user-3", 5, "And the docs")]);
    await vi.waitFor(() => expect(release).not.toBeNull());
    release!();
    await expect.element(page.getByText("And the docs", { exact: true })).toBeVisible();
    expect(sentId()).toBe(echoId);
    expect(page.getByText("Ship it", { exact: true }).elements()).toHaveLength(1);
  });

  it("drops the echo and shows the error when a send fails", async () => {
    using _server = useCloudServer({
      session: session({ state: "idle" }),
      onFollowUp: () => json({ error: "cli_failed", detail: "The CLI exited." }, 502),
    });
    await using _screen = await renderView();
    await expect.element(page.getByText("All 214 tests pass on the branch.")).toBeVisible();

    const composer = page.getByRole("textbox", { name: "Reply to Claude Cloud" });
    await userEvent.fill(composer, "Try again please");
    await userEvent.keyboard("{Enter}");

    await expect.element(page.getByText("Couldn't send your message")).toBeVisible();
    await expect.element(page.getByText("The CLI exited.", { exact: true })).toBeInTheDocument();
    await expect.element(composer).toHaveValue("Try again please");
  });

  it("titles a pending request once and links to claude.ai to answer it", async () => {
    using _server = useCloudServer({
      session: session({
        state: "needs_input",
        needsAction: "Approve or deny claude-code-remote — Add Repo",
      }),
      pendingRequest: {
        kind: "permission",
        title: "Add Repo",
        detail: "current/cusplight with push access",
      },
    });
    await using screen = await renderView();

    await expect.element(page.getByText("Claude wants to use Add Repo")).toBeVisible();
    await expect.element(page.getByText("current/cusplight with push access")).toBeVisible();
    await expect
      .element(page.getByText("Approve or deny claude-code-remote — Add Repo"))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("link", { name: "Answer on claude.ai" }))
      .toHaveAttribute("href", `https://claude.ai/code/${SESSION_ID}`);
    expect(
      screen.container
        .querySelector("[data-claude-cloud-header-state]")
        ?.getAttribute("data-claude-cloud-header-state"),
    ).toBe("needs_input");
  });

  it("answers a permission prompt in place, with the session's always-allow rule", async () => {
    using server = useCloudServer({
      session: session({ state: "needs_input" }),
      pendingRequest: {
        kind: "permission",
        title: "Add Repo",
        detail: "current/cusplight with push access",
        requestId: "req-1",
        alwaysAllow: "Add Repo",
      },
    });
    await using _screen = await renderView();

    await expect.element(page.getByText("Answer on claude.ai")).not.toBeInTheDocument();
    await page.getByRole("button", { name: "More approval options" }).click();
    await expect.element(page.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
    await page.getByRole("menuitem", { name: "Always allow Add Repo" }).click();
    await vi.waitFor(() =>
      expect(server.writes).toMatchObject([
        {
          path: "respond",
          body: { sessionId: SESSION_ID, requestId: "req-1", decision: "allow_always" },
        },
      ]),
    );
  });

  it("answers a question prompt on the Questions card, keyed by question", async () => {
    using server = useCloudServer({
      session: session({ state: "needs_input" }),
      pendingRequest: {
        kind: "question",
        title: "Which color?",
        detail: "Red · Blue",
        requestId: "req-q",
        questions: [
          {
            question: "Which color?",
            header: "Color",
            multiSelect: false,
            options: [
              { label: "Red", description: null },
              { label: "Blue", description: "The calm one" },
            ],
          },
        ],
      },
    });
    await using _screen = await renderView();

    await page.getByText("Blue", { exact: true }).click();
    await page.getByRole("button", { name: "Submit" }).click();
    await vi.waitFor(() =>
      expect(server.writes).toMatchObject([
        {
          path: "respond",
          body: {
            sessionId: SESSION_ID,
            requestId: "req-q",
            decision: "allow",
            answers: { "Which color?": "Blue" },
          },
        },
      ]),
    );
  });

  it("changes a running session's permissions from the under-tray and stops it", async () => {
    using server = useCloudServer({
      session: session({ state: "running", permissionMode: "auto" }),
    });
    await using _screen = await renderView();

    await page.getByRole("button", { name: "Permissions: Auto" }).click();
    await page.getByRole("menuitemradio", { name: /Supervised/ }).click();
    await vi.waitFor(() =>
      expect(server.writes).toMatchObject([
        {
          path: "permission-mode",
          body: { sessionId: SESSION_ID, permissionLevel: "approval-required" },
        },
      ]),
    );
    await expect
      .element(page.getByRole("button", { name: "Permissions: Supervised" }))
      .toBeVisible();

    await page.getByRole("button", { name: "Stop generation" }).click();
    await vi.waitFor(() =>
      expect(server.writes.at(-1)).toMatchObject({
        path: "interrupt",
        body: { sessionId: SESSION_ID },
      }),
    );
  });

  it("lists the session's running subagents on the shelf and stops them with the session", async () => {
    using server = useCloudServer({
      session: session({ state: "running" }),
      items: [
        ...transcriptItems,
        {
          ...base("agent-1", 4),
          status: "running",
          completedAt: null,
          title: "Audit the flaky suite",
          type: "subagent",
          subagentId: NodeId.make(`${threadId}:subagent:agent-1`),
          origin: "provider_native",
          driver: ProviderDriverKind.make("claudeAgent"),
          providerInstanceId: ProviderInstanceId.make("claudeAgent"),
          childThreadId: null,
          prompt: "Find the flaky tests.",
          result: null,
        },
      ],
    });
    await using screen = await renderView();

    const pill = () => screen.container.querySelector("[data-matter-cloud-whisper]");
    await vi.waitFor(() => expect(pill()?.textContent).toContain("Audit the flaky suite"));
    await page.getByRole("button", { name: /^Lineage:/ }).click();
    await page.getByRole("button", { name: "Stop all" }).click();
    await vi.waitFor(() =>
      expect(server.writes.at(-1)).toMatchObject({
        path: "interrupt",
        body: { sessionId: SESSION_ID },
      }),
    );
  });

  it("renames the session in place from the title", async () => {
    using server = useCloudServer({ session: session() });
    await using _screen = await renderView();

    await page.getByRole("heading", { name: "Fix flaky tests" }).dblClick();
    const field = page.getByRole("textbox", { name: "Thread title" });
    await field.fill("Fix the flaky suite");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(server.writes).toMatchObject([
        { path: "rename", body: { sessionId: SESSION_ID, title: "Fix the flaky suite" } },
      ]),
    );
    await expect.element(page.getByRole("heading", { name: "Fix the flaky suite" })).toBeVisible();
  });

  it("lets a plain reply answer a turn that ended on a question", async () => {
    using _server = useCloudServer({
      session: session({ state: "needs_input", needsAction: "Check the settings page." }),
    });
    await using _screen = await renderView();
    await expect
      .element(page.getByRole("textbox", { name: "Reply to Claude Cloud" }))
      .toBeEnabled();
    await expect.element(page.getByText("Answer on claude.ai")).not.toBeInTheDocument();
  });

  it("shows the branch once and the session's permissions in the under-tray", async () => {
    using _server = useCloudServer({
      session: session({ branch: "mttr/ui-audit-top20", permissionMode: "auto" }),
    });
    await using screen = await renderView();
    await expect.element(page.getByText("Auto", { exact: true })).toBeVisible();
    const strip = screen.container.querySelector('[data-slot="composer-context-strip"]');
    expect(strip?.textContent?.split("mttr/ui-audit-top20").length).toBe(2);
  });

  it("disables the composer for an archived session and unarchives it in place", async () => {
    using server = useCloudServer({ session: session({ state: "archived" }) });
    await using _screen = await renderView();
    await expect.element(page.getByText("Archived", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("textbox", { name: "Reply to Claude Cloud" }))
      .toBeDisabled();
    await page.getByRole("button", { name: "Unarchive" }).click();
    await vi.waitFor(() =>
      expect(server.writes).toMatchObject([
        { path: "archive", body: { sessionId: SESSION_ID, archived: false } },
      ]),
    );
  });

  it("opens the teleport dialog prefilled from the Bring it back header button", async () => {
    const projectId = ProjectId.make("project-1");
    function DialogObserver() {
      return (
        <output data-testid="dialog-observer">{JSON.stringify(useClaudeCloudDialog())}</output>
      );
    }
    using _server = useCloudServer({
      session: session({
        tracked: {
          id: SESSION_ID,
          url: `https://claude.ai/code/${SESSION_ID}`,
          title: "Fix flaky tests",
          promptPreview: "Run tests",
          instanceId: ProviderInstanceId.make("claudeAgent"),
          projectId,
          cwd: "/repo",
          branch: "fix/flaky",
          createdBy: "user",
          sourceThreadId: null,
          reason: null,
          createdAt: "2026-11-27T09:00:00.000Z",
          lastMessageAt: null,
          lastReplyPreview: null,
          teleportedThreadId: null,
          teleportedWorktreePath: null,
        },
      }),
    });
    const container = document.createElement("div");
    container.style.cssText =
      "height: 900px; width: 1000px; display: flex; flex-direction: column;";
    await using _screen = await render(
      <SidebarProvider>
        <DialogObserver />
        <ClaudeCloudSessionView sessionId={SESSION_ID} instanceId={null} />
      </SidebarProvider>,
      { container },
    );

    const button = page.getByRole("button", { name: "Bring it back" });
    await expect.element(button).toBeVisible();
    await userEvent.click(button);

    expect(JSON.parse(page.getByTestId("dialog-observer").element().textContent ?? "null")).toEqual(
      {
        mode: "teleport",
        sessionId: SESSION_ID,
        projectId,
        threadId: null,
        instanceId: ProviderInstanceId.make("claudeAgent"),
      },
    );
    closeClaudeCloudDialog();
  });
});
