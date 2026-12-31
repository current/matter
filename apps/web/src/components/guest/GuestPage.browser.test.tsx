import {
  GuestMessageId,
  GuestShareId,
  MessageId,
  RunId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import {
  GUEST_COMMAND_OUTPUT_ROUTE,
  GUEST_HISTORY_ROUTE,
  GUEST_RENDER_ROUTE,
} from "@t3tools/contracts/guestShare";
import { GuestStreamEvent, type GuestShareView } from "@t3tools/contracts/guestStream";
import {
  OrchestrationV2ThreadHistoryPage,
  type OrchestrationV2Run,
  type OrchestrationV2ThreadProjection,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { act, render } from "../../../test/render";
import { makeThreadProjectionFixture } from "../../test-fixtures";
import { GuestPage } from "./GuestPage";

const SHARE_ID = "share-1";
const encodeEvent = Schema.encodeSync(Schema.fromJsonString(Schema.toCodecJson(GuestStreamEvent)));
const encodeHistoryPage = Schema.encodeSync(
  Schema.fromJsonString(Schema.toCodecJson(OrchestrationV2ThreadHistoryPage)),
);

const fixture = makeThreadProjectionFixture();
const threadId = fixture.thread.id;
const started = DateTime.makeUnsafe("2026-10-23T10:00:00.000Z");
const finished = DateTime.makeUnsafe("2026-10-23T10:00:05.000Z");

const run = (id: string, ordinal: number, status: OrchestrationV2Run["status"]) =>
  ({
    id: RunId.make(id),
    threadId,
    ordinal,
    providerInstanceId: fixture.thread.providerInstanceId,
    modelSelection: fixture.thread.modelSelection,
    providerThreadId: null,
    userMessageId: MessageId.make(`user-${id}`),
    rootNodeId: null,
    activeAttemptId: null,
    status,
    requestedAt: started,
    startedAt: started,
    completedAt: status === "running" ? null : finished,
    checkpointId: null,
    contextHandoffId: null,
  }) satisfies OrchestrationV2Run;

const itemBase = (id: string, ordinal: number, runId = "run-1") => ({
  id: TurnItemId.make(id),
  threadId,
  runId: RunId.make(runId),
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  ordinal,
  status: "completed" as const,
  title: null,
  startedAt: started,
  completedAt: finished,
  updatedAt: finished,
});

const reply = (id: string, ordinal: number, text: string, runId?: string) =>
  ({
    ...itemBase(id, ordinal, runId),
    type: "assistant_message",
    messageId: MessageId.make(id),
    text,
    streaming: false,
  }) satisfies OrchestrationV2TurnItem;

const items: ReadonlyArray<OrchestrationV2TurnItem> = [
  {
    ...itemBase("user", 0),
    type: "user_message",
    createdBy: "user",
    creationSource: "web",
    messageId: MessageId.make("user"),
    inputIntent: "turn_start",
    text: "Run the checks",
    attachments: [],
  },
  // As the owner's stream sends it: the output loads when the row expands.
  {
    ...itemBase("command", 1),
    type: "command_execution",
    input: "vp run check:changed",
    outputOmitted: true,
    exitCode: 0,
  },
  {
    ...itemBase("visual", 2),
    type: "dynamic_tool",
    toolName: "mcp__t3-code__html_render",
    input: null,
    output: { htmlRender: { attachmentId: "thread-a-1", title: "Chart", height: 200 } },
  },
  reply("reply", 3, "All checks pass."),
  // T3 Code sends this itself when a usage limit resets.
  {
    ...itemBase("resume", 4),
    type: "user_message",
    createdBy: "agent",
    creationSource: "server",
    messageId: MessageId.make("resume"),
    inputIntent: "turn_start",
    text: "Continue where you left off.",
    attachments: [],
  },
];

const view: GuestShareView = {
  shareId: GuestShareId.make(SHARE_ID),
  title: "Fix login",
  guestName: "Sam",
  access: "propose",
  expiresAt: null,
  messages: [],
  model: { driver: ProviderDriverKind.make("codex"), name: "GPT-5.4", shortName: "5.4" },
};

/** The stream's opening, as the server sends it: the share, then the owner's snapshot. */
const opening = (
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  historyCursor?: string,
  viewOverride: GuestShareView = view,
  messages: OrchestrationV2ThreadProjection["messages"] = [],
): ReadonlyArray<GuestStreamEvent> => [
  { type: "view", view: viewOverride },
  {
    type: "thread",
    item: {
      kind: "snapshot",
      snapshotSequence: 1,
      ...(historyCursor === undefined ? {} : { historyCursor, hasMoreHistory: true }),
      projection: {
        ...fixture,
        runs,
        messages,
        turnItems,
        visibleTurnItems: turnItems.map((item, position) => ({
          position,
          visibility: "local",
          sourceThreadId: threadId,
          sourceItemId: item.id,
          item,
        })),
      },
    },
  },
];

const finalOutput = JSON.stringify({
  kind: "replace",
  text: "4 files checked\n",
  truncated: false,
  running: false,
});

/**
 * Delivers the opening as soon as the page subscribes, or a command's final output. `sources`
 * collects the streams, so a test can send more events.
 */
function fakeEventSource(
  events: ReadonlyArray<GuestStreamEvent>,
  sources: Array<EventTarget> = [],
) {
  return class extends EventTarget {
    static readonly CLOSED = 2;
    readyState = 1;
    constructor(readonly url: string) {
      super();
      sources.push(this);
      const frames = url.startsWith(GUEST_COMMAND_OUTPUT_ROUTE)
        ? [finalOutput]
        : events.map((event) => encodeEvent(event));
      queueMicrotask(() => {
        for (const data of frames) this.dispatchEvent(new MessageEvent("message", { data }));
      });
    }
    close() {
      this.readyState = 2;
    }
  };
}

function visit(path: string): Disposable {
  const previous = `${window.location.pathname}${window.location.search}`;
  window.history.replaceState(window.history.state, "", path);
  return {
    [Symbol.dispose]: () => window.history.replaceState(window.history.state, "", previous),
  };
}

describe("GuestPage", () => {
  it("shows the shared thread in the real timeline without opening an environment connection", async () => {
    using _page = visit(`/guest?share=${SHARE_ID}`);
    using _session = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response(null, { status: 204 }));
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(opening([run("run-1", 1, "completed")], items)) as never);
    using socket = vi.spyOn(window, "WebSocket");
    const container = document.createElement("div");
    container.style.cssText = "height: 900px; width: 900px; display: flex; flex-direction: column;";
    await using screen = await render(<GuestPage />, { container });

    await expect.element(screen.getByText("All checks pass.")).toBeVisible();
    // Screen readers name who wrote each message: the owner, the agent, then T3 Code itself.
    await expect.element(screen.getByText("Continue where you left off.")).toBeInTheDocument();
    expect(
      screen
        .getByRole("heading", { level: 3 })
        .elements()
        .map((heading) => heading.textContent),
    ).toEqual(["Owner", "T3 Code", "T3 Code"]);
    // A finished turn folds its work, as it does for the owner; the command is inside.
    await userEvent.click(screen.getByRole("button", { name: /Worked for/ }));
    await expect.element(screen.getByText("vp run check:changed")).toBeVisible();
    // Expanding the command shows its output, read through the guest route.
    await userEvent.click(screen.getByText("vp run check:changed"));
    await expect.element(screen.getByText("4 files checked")).toBeVisible();
    await expect
      .element(screen.getByTitle("Chart"))
      .toHaveAttribute(
        "src",
        expect.stringContaining(`${GUEST_RENDER_ROUTE}?share=${SHARE_ID}&item=visual`),
      );
    // Guests cannot act on the thread, so no control offers to.
    expect(screen.container.querySelector('[aria-label="Fork from this response"]')).toBeNull();
    expect(socket).not.toHaveBeenCalled();
    // The composer names the thread's model, as the owner's does, with nothing to pick.
    await expect.element(screen.getByLabelText("Model: GPT-5.4")).toBeVisible();
  });

  it("sends attached files with the message, as form data", async () => {
    using _page = visit(`/guest?share=${SHARE_ID}`);
    using fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response(null, { status: 204 }));
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(opening([run("run-1", 1, "completed")], items)) as never);
    await using screen = await render(<GuestPage />);

    await expect.element(screen.getByLabelText("Attach files")).toBeVisible();
    const notes = new File(["hello"], "notes.txt", { type: "text/plain" });
    await userEvent.upload(screen.getByLabelText("Files to attach"), notes);
    await expect.element(screen.getByText("notes.txt")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        `/api/guest/messages?share=${SHARE_ID}`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
    const body = fetchSpy.mock.calls.find(
      ([url]) => url === `/api/guest/messages?share=${SHARE_ID}`,
    )?.[1]?.body;
    expect(body).toBeInstanceOf(FormData);
    const form = body as FormData;
    expect(form.get("shareId")).toBe(SHARE_ID);
    expect(form.get("text")).toBe("");
    expect((form.get("file") as File).name).toBe("notes.txt");
    // Sent files leave the composer.
    await expect.element(screen.getByText("notes.txt")).not.toBeInTheDocument();
  });

  it("keeps the same text retyped while the send is pending", async () => {
    using _page = visit(`/guest?share=${SHARE_ID}`);
    const post = Promise.withResolvers<Response>();
    using fetchSpy = vi
      .spyOn(window, "fetch")
      .mockImplementation((url) =>
        url === `/api/guest/messages?share=${SHARE_ID}`
          ? post.promise
          : Promise.resolve(new Response(null, { status: 204 })),
      );
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(fakeEventSource(opening([run("run-1", 1, "completed")], items)) as never);
    await using screen = await render(<GuestPage />);

    const composer = screen.getByRole("textbox");
    await userEvent.fill(composer, "Same text");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() =>
      expect(fetchSpy).toHaveBeenCalledWith(
        `/api/guest/messages?share=${SHARE_ID}`,
        expect.objectContaining({ method: "POST" }),
      ),
    );
    await userEvent.clear(composer);
    await userEvent.fill(composer, "Same text");

    await act(() => post.resolve(new Response(null, { status: 204 })));
    await expect.element(composer).toHaveValue("Same text");
  });

  it("loads earlier guest turns past notifications until reaching the earlier user message", async () => {
    using _page = visit(`/guest?share=${SHARE_ID}`);
    const notice: OrchestrationV2TurnItem = {
      ...itemBase("notice-1", 1),
      type: "notification",
      source: { kind: "monitor" },
      outcome: "completed",
      summary: "Checks finished",
    };
    const prompt: OrchestrationV2TurnItem = {
      ...itemBase("prompt-0", 0),
      type: "user_message",
      createdBy: "user",
      creationSource: "web",
      messageId: MessageId.make("prompt-0"),
      inputIntent: "turn_start",
      text: "Original user request",
      attachments: [],
    };
    const row = (item: OrchestrationV2TurnItem) => ({
      position: 0,
      visibility: "local" as const,
      sourceThreadId: threadId,
      sourceItemId: item.id,
      item,
    });
    const cursors: string[] = [];
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith(`${GUEST_HISTORY_ROUTE}?`)) {
        const cursor = new URL(url, window.location.origin).searchParams.get("cursor")!;
        cursors.push(cursor);
        const page: OrchestrationV2ThreadHistoryPage =
          cursor === "cursor-2"
            ? {
                snapshotSequence: 1,
                items: [row(notice)],
                nextCursor: "cursor-1",
                hasMoreHistory: true,
                hasEarlierUserMessage: true,
              }
            : {
                snapshotSequence: 1,
                items: [row(prompt)],
                nextCursor: null,
                hasMoreHistory: false,
              };
        return new Response(encodeHistoryPage(page), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(null, { status: 204 });
    });
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(
        fakeEventSource(
          opening([run("run-1", 1, "completed")], [reply("tail", 2, "Latest reply")], "cursor-2"),
        ) as never,
      );
    await using screen = await render(<GuestPage />);
    await expect.element(screen.getByText("Latest reply")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Load earlier turns" }));
    await expect.element(screen.getByText("Original user request")).toBeInTheDocument();
    expect(cursors).toEqual(["cursor-2", "cursor-1"]);
  });

  it("auto-redeems view-only links silently without a name prompt and shows Live status", async () => {
    using _page = visit("/guest#share-view.sig123");
    const viewOnlyShare: GuestShareView = {
      ...view,
      shareId: GuestShareId.make("share-view"),
      guestName: null,
      access: "view",
      expiresAt: null,
    };
    using fetchSpy = vi.spyOn(window, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("/api/guest/session")) return new Response(null, { status: 403 });
      if (url === "/api/guest/redeem") return new Response(null, { status: 204 });
      return new Response(null, { status: 204 });
    });
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(
        fakeEventSource(
          opening(
            [run("run-1", 1, "completed")],
            [reply("r1", 0, "Read-only reply")],
            undefined,
            viewOnlyShare,
          ),
        ) as never,
      );
    await using screen = await render(<GuestPage />);

    await expect.element(screen.getByText("Read-only reply")).toBeVisible();
    await expect.element(screen.getByText("Live")).toBeVisible();
    await expect.element(screen.getByText("You have view-only access to this chat.")).toBeVisible();
    expect(window.location.search).toBe("?share=share-view");
    expect(window.location.hash).toBe("");
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/guest/redeem",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ credential: "share-view.sig123" }),
      }),
    );
  });

  it.each([
    [false, "The agent is finishing something else. Your message is next."],
    [true, "Waiting for the owner to resume the agent."],
  ])("keeps a guest's message in view while an earlier turn runs: held %s", async (held, line) => {
    using _page = visit(`/guest?share=${SHARE_ID}`);
    const guestMessageId = GuestMessageId.make("waiting");
    const waiting = { ...run("run-2", 2, "queued"), startedAt: null, queueHeld: held };
    const share: GuestShareView = {
      ...view,
      access: "full",
      hidesEarlier: true,
      messages: [
        {
          id: guestMessageId,
          text: "What next?",
          status: "sent",
          guestName: "Sam",
          submittedAt: "2026-10-23T10:00:00.000Z",
        },
      ],
    };
    const now = waiting.requestedAt;
    using _stream = vi.spyOn(window, "EventSource").mockImplementation(
      fakeEventSource(
        opening([waiting], [], undefined, share, [
          {
            id: waiting.userMessageId,
            threadId,
            runId: waiting.id,
            nodeId: null,
            role: "user",
            createdBy: "user",
            creationSource: "web",
            text: "What next?",
            context: {
              version: 1,
              records: [],
              guest: { guestMessageId, name: "Sam", text: "What next?" },
            },
            attachments: [],
            streaming: false,
            createdAt: now,
            updatedAt: now,
          },
        ]),
      ) as never,
    );
    using _fetch = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response(null, { status: 204 }));
    // Opened again, as after a reload, with nothing remembered from before.
    sessionStorage.clear();
    await using screen = await render(<GuestPage />);

    await expect.element(screen.getByText("What next?")).toBeVisible();
    await expect.element(screen.getByText(line)).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /stop/i })).not.toBeInTheDocument();
  });

  it("keeps the chat and the draft while the tunnel answers for a computer that is away", async () => {
    using _page = visit(`/guest?share=${SHARE_ID}`);
    let session = () => new Response("<h1>Error 1033</h1>", { status: 530 });
    using _fetch = vi.spyOn(window, "fetch").mockImplementation(async () => session());
    const sources: Array<EventTarget & { readyState?: number }> = [];
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(
        fakeEventSource(opening([run("run-1", 1, "running")], items), sources) as never,
      );
    const container = document.createElement("div");
    container.style.cssText = "height: 900px; width: 900px; display: flex; flex-direction: column;";
    await using screen = await render(<GuestPage />, { container });
    const field = screen.getByRole("textbox", { name: "Message" });
    await userEvent.type(field, "Half a thought");

    await act(async () => {
      Object.assign(sources[0]!, { readyState: 2 });
      sources[0]!.dispatchEvent(new Event("error"));
    });
    await expect.element(screen.getByRole("status").getByText("Reconnecting…")).toBeVisible();
    await expect.element(field).toHaveValue("Half a thought");
    expect(screen.getByText("Working for").query()).toBeNull();

    session = () => new Response(null, { status: 204 });
    window.dispatchEvent(new Event("online"));
    const streams = () =>
      sources.filter((source) => "url" in source && String(source.url).includes("/guest/stream"));
    await expect.poll(() => streams().length).toBe(2);
    await expect
      .element(screen.getByRole("status").getByText("Reconnecting…"))
      .not.toBeInTheDocument();
    await expect.element(field).toHaveValue("Half a thought");

    // Only the owner's own server ends the link.
    session = () => Response.json({ reason: "inactive", message: "Ended" }, { status: 403 });
    await act(async () => streams()[1]!.dispatchEvent(new Event("error")));
    await expect.element(screen.getByText("This link has ended"), { timeout: 5_000 }).toBeVisible();

    // Nothing brings the chat back, not even this browser losing its own network.
    await act(async () => void window.dispatchEvent(new Event("offline")));
    expect(field.query()).toBeNull();
    expect(screen.getByText("This link has ended").query()).not.toBeNull();
  });

  it("ends an expired link at its time while the computer is away", async () => {
    using _page = visit(`/guest?share=${SHARE_ID}`);
    using _fetch = vi
      .spyOn(window, "fetch")
      .mockImplementation(async () => new Response("<h1>Error 1033</h1>", { status: 530 }));
    const sources: Array<EventTarget & { readyState?: number }> = [];
    vi.setSystemTime("2026-10-24T10:00:00.000Z");
    onTestFinished(() => void vi.useRealTimers());
    const share = { ...view, expiresAt: "2026-10-24T10:00:01.000Z" };
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(
        fakeEventSource(
          opening([run("run-1", 1, "completed")], items, undefined, share),
          sources,
        ) as never,
      );
    await using screen = await render(<GuestPage />);
    await expect.element(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    await act(async () => {
      sources[0]!.dispatchEvent(new Event("error"));
    });
    vi.setSystemTime("2026-10-24T10:00:02.000Z");
    await expect
      .element(screen.getByText("It reached its end date. Ask the owner for a new link."), {
        timeout: 5_000,
      })
      .toBeVisible();
  });

  it("prompts for name on full-access links and remembers it in localStorage", async () => {
    localStorage.removeItem("mattr:guest-name:v1");
    using _page = visit("/guest#share-full.sig456");
    const fullShare: GuestShareView = {
      ...view,
      shareId: GuestShareId.make("share-full"),
      guestName: "Chris",
      access: "full",
      expiresAt: null,
    };
    using fetchSpy = vi.spyOn(window, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.startsWith("/api/guest/session")) return new Response(null, { status: 403 });
      if (url === "/api/guest/redeem") {
        const parsed = JSON.parse(String(init?.body ?? "{}")) as { name?: string };
        if (!parsed.name) {
          return new Response(
            JSON.stringify({
              reason: "name_required",
              message: "Enter your name to join.",
              link: { access: "full", hidesEarlier: true },
            }),
            { status: 409, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 204 });
    });
    using _stream = vi
      .spyOn(window, "EventSource")
      .mockImplementation(
        fakeEventSource(
          opening(
            [run("run-1", 1, "completed")],
            [reply("r1", 0, "Collab ready")],
            undefined,
            fullShare,
          ),
        ) as never,
      );
    await using screen = await render(<GuestPage />);

    await expect.element(screen.getByRole("heading", { name: "Join a shared chat" })).toBeVisible();
    await userEvent.fill(screen.getByLabelText("Your name"), "Chris");
    await userEvent.click(screen.getByRole("button", { name: "Join" }));
    await expect.element(screen.getByText("Collab ready")).toBeVisible();
    expect(localStorage.getItem("mattr:guest-name:v1")).toBe("Chris");
    expect(fetchSpy).toHaveBeenCalledWith(
      "/api/guest/redeem",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ credential: "share-full.sig456", name: "Chris" }),
      }),
    );
    localStorage.removeItem("mattr:guest-name:v1");
  });
});
