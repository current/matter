import { MessageId, NodeId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import {
  AsideTranscriptResponse,
  type AsidePendingQuestion,
  type AsideSession,
} from "@t3tools/contracts/matterAside";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { AppAtomRegistryProvider } from "../../rpc/atomRegistry";
import { SidebarProvider } from "../ui/sidebar";

const config = vi.hoisted(() => ({ baseUrl: "http://server.test", headers: {} }));
const navigate = vi.hoisted(() => vi.fn(async () => {}));

vi.mock(import("../../addons/matterApi"), async (original) => ({
  ...(await original()),
  useMatterApiConfig: () => config,
}));
vi.mock(import("@tanstack/react-router"), async (original) => ({
  ...(await original()),
  useNavigate: () => navigate,
  // No router here: a link to another Aside chat is a plain anchor to its path.
  Link: (({ params, to: _to, children, ...rest }: Record<string, unknown>) => (
    <a {...rest} href={`/aside/${(params as { sessionId: string }).sessionId}`}>
      {children as ReactNode}
    </a>
  )) as never,
}));
// Tests keep upstream's subagent rows elsewhere; Aside is drawn by Matter's.
vi.mock(import("../chat/MatterSubagentRows.matter"), async (original) => ({
  ...(await original()),
  MATTER_SUBAGENT_ROWS: true,
}));

import { AsideChatView } from "./AsideChatView";
import { pollAsideTranscriptSoon, rememberAsideLaunchEcho } from "./asideStore";

const SESSION_ID = "AsideParent00001";
const threadId = ThreadId.make(`aside:${SESSION_ID}`);
const SHOT_HASH = "a".repeat(64);
const CSV_HASH = "b".repeat(64);
const filesPath = (hash: string, name: string) =>
  `/api/mattr/aside/sessions/${SESSION_ID}/files/${hash}/${name}`;
const encodeTranscript = Schema.encodeSync(Schema.toCodecJson(AsideTranscriptResponse));

const at = (second: number) =>
  DateTime.makeUnsafe(new Date(Date.UTC(2026, 11, 8, 9, 0, second)).toISOString());

const base = (id: string, ordinal: number, completed = true) => ({
  id: TurnItemId.make(`${threadId}:${id}`),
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
  completedAt: completed ? at(ordinal) : null,
  updatedAt: at(ordinal),
});

const subagent = (id: string, ordinal: number, title: string): OrchestrationV2TurnItem => ({
  ...base(id, ordinal),
  title,
  type: "subagent",
  subagentId: NodeId.make(`${threadId}:subagent:${id}`),
  origin: "provider_native",
  driver: ProviderDriverKind.make("aside"),
  providerInstanceId: ProviderInstanceId.make("aside"),
  childThreadId: ThreadId.make(`aside:Child${id}`),
  prompt: `Check ${title}`,
  result: `${title} has it in stock.`,
});

const items: ReadonlyArray<OrchestrationV2TurnItem> = [
  {
    ...base("input:1", 1),
    type: "user_message",
    createdBy: "user",
    creationSource: "server",
    messageId: MessageId.make(`${threadId}:input:1`),
    inputIntent: "turn_start",
    text: "Compare the two stores and email me the result.",
    attachments: [],
  },
  {
    // Aside records no thinking time.
    ...base("2:0", 2, false),
    type: "reasoning",
    text: "**Planning the comparison**",
    streaming: false,
  },
  subagent("A", 3, "Store A"),
  subagent("B", 4, "Store B"),
  {
    ...base("5:0", 5),
    type: "assistant_message",
    messageId: MessageId.make(`${threadId}:5:0`),
    text: `Sent.\n\n![Sent email](${filesPath(SHOT_HASH, "sent.png")})\n\nTable: [prices.csv](${filesPath(CSV_HASH, "prices.csv")})`,
    streaming: false,
  },
];

const PARENT_ID = "AsideTrip0000001";

const session = (
  activity: AsideSession["activity"],
  parentId: string | null = null,
): AsideSession => ({
  id: SESSION_ID,
  parentId,
  title: "Compare stores",
  status: activity === "idle" ? "idle" : "running",
  activity,
  model: null,
  source: "sidepanel",
  startedInMatter: false,
  onAsideChatList: true,
  createdAt: "2026-12-08T09:00:00.000Z",
  updatedAt: "2026-12-08T09:00:05.000Z",
  readAt: null,
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function pngBlob() {
  const canvas = document.createElement("canvas");
  canvas.width = 40;
  canvas.height = 30;
  canvas.getContext("2d")!.fillRect(0, 0, 40, 30);
  return new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!), "image/png"));
}

async function useAsideServer(input: {
  readonly activity: AsideSession["activity"];
  readonly pendingQuestion?: AsidePendingQuestion | null;
  readonly parentId?: string;
}) {
  const parentId = input.parentId ?? null;
  const png = await pngBlob();
  const actions: Array<unknown> = [];
  const fetchMock = vi.fn<typeof fetch>(async (request, init) => {
    const url = new URL(String(request));
    const authorizedHeaders = init?.headers;
    if (url.pathname === "/api/mattr/aside/sessions") {
      const parent = { ...session("idle"), id: PARENT_ID, title: "Plan the trip" };
      return json({ sessions: [session(input.activity, parentId), parent] });
    }
    if (url.pathname === `/api/mattr/aside/sessions/${SESSION_ID}/transcript`) {
      return json(
        encodeTranscript({
          session: session(input.activity, parentId),
          rev: 7,
          unchanged: url.searchParams.get("sinceRev") === "7",
          turnItems: url.searchParams.get("sinceRev") === "7" ? [] : items,
          pendingQuestion: input.pendingQuestion ?? null,
          workStartedAt: null,
          children: [],
          images: [],
        }),
      );
    }
    if (url.pathname === filesPath(SHOT_HASH, "sent.png") && authorizedHeaders !== undefined) {
      return new Response(png, { headers: { "content-type": "image/png" } });
    }
    if (url.pathname === "/api/mattr/aside/action") {
      actions.push(JSON.parse(String(init?.body)));
      return json({ ok: true });
    }
    return json({ error: "not_found", detail: url.pathname }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return {
    actions,
    fetchMock,
    [Symbol.dispose]: () => vi.unstubAllGlobals(),
  };
}

const renderView = (id = SESSION_ID) => {
  const container = document.createElement("div");
  container.style.cssText = "height: 900px; width: 1000px; display: flex; flex-direction: column;";
  return render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <AsideChatView sessionId={id} />
      </SidebarProvider>
    </AppAtomRegistryProvider>,
    { container },
  );
};

describe("AsideChatView", () => {
  it("keeps the transcript and draft through a missing read and retries without resending", async () => {
    const id = "AsideRecover0001";
    const chat = { ...session("running"), id };
    let missing = true;
    const text = "Compare the two stores and email me the result.";
    rememberAsideLaunchEcho(id, {
      id: "launch",
      text,
      createdAt: chat.createdAt,
      knownUserItemIds: new Set(),
    });
    const writes: string[] = [];
    vi.stubGlobal("fetch", async (request: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") writes.push(String(request));
      const url = new URL(String(request));
      if (url.pathname.endsWith("/sessions")) return json({ sessions: [] });
      if (missing) return json({ error: "not_found", detail: "Not visible yet" }, 404);
      return json(
        encodeTranscript({
          session: chat,
          rev: 1,
          unchanged: url.searchParams.has("sinceRev"),
          turnItems: url.searchParams.has("sinceRev") ? [] : items.slice(0, 1),
          pendingQuestion: null,
          workStartedAt: null,
        }),
      );
    });
    try {
      await using screen = await renderView(id);
      const prompt = page.getByText(text);
      await expect.element(prompt).toBeVisible();
      await expect
        .element(page.getByText("Couldn't read the latest messages"))
        .not.toBeInTheDocument();
      missing = false;
      window.dispatchEvent(new Event("online"));
      await expect.element(page.getByRole("button", { name: "Open in Aside" })).toBeVisible();
      await expect.element(prompt).toBeVisible();
      await userEvent.click(page.getByRole("button", { name: "Aside chats" }));
      await expect
        .element(page.getByRole("menuitem", { name: new RegExp(chat.title) }))
        .toBeVisible();
      await userEvent.keyboard("{Escape}");
      const field = page.getByRole("textbox", { name: "Reply to Aside" });
      await userEvent.fill(field, "Include shipping");
      missing = true;
      pollAsideTranscriptSoon(id);
      await expect
        .element(page.getByText("Retry to reconnect before sending. Your draft stays here."))
        .toBeVisible();
      await expect.element(page.getByRole("button", { name: "Open in Aside" })).toBeVisible();
      const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 13_000);
      try {
        pollAsideTranscriptSoon(id);
        await expect.element(page.getByText("This chat is unavailable in Aside")).toBeVisible();
      } finally {
        now.mockRestore();
      }
      expect(screen.container.textContent).toContain("Compare the two stores");
      missing = false;
      await userEvent.click(page.getByRole("button", { name: "Retry" }));
      await expect
        .element(page.getByText("This chat is unavailable in Aside"))
        .not.toBeInTheDocument();
      await expect.element(field).toHaveValue("Include shipping");
      await expect.element(prompt).toBeVisible();
      expect(writes).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("draws subagents as Matter's batch row, an answer's files, and timeless thoughts", async () => {
    using server = await useAsideServer({ activity: "idle" });
    await using screen = await renderView();

    await expect
      .element(page.getByText("Compare the two stores and email me the result."))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: /^Worked for/ }));
    // A thought with no recorded time reads "Thought", never "Thought for 0ms".
    await expect.element(page.getByText("Thought", { exact: true })).toBeVisible();
    expect(screen.container.textContent).not.toMatch(/Thought for/);

    // The answer's screenshot loads through the files route with the connection's credentials.
    const shot = page.getByRole("button", { name: "Preview Sent email" });
    await expect.element(shot).toBeVisible();
    expect(shot.element().getAttribute("src")).toMatch(/^blob:/);
    await userEvent.click(shot);
    await expect.element(page.getByRole("dialog")).toBeVisible();
    await userEvent.keyboard("{Escape}");

    // A linked file downloads through the same route instead of opening as a host path.
    const csv = page.getByRole("link", { name: "prices.csv" });
    await expect.element(csv).toHaveAttribute("download", "prices.csv");

    // Parallel subagents are one batch row that opens to each child's own Aside chat.
    const batch = page.getByRole("button", { name: "2 subagents" });
    await expect.element(batch).toBeVisible();
    expect(screen.container.querySelector("[data-matter-subagent-mark]")).not.toBeNull();
    await userEvent.click(batch);
    await userEvent.click(page.getByRole("button", { name: "Open Store B" }));
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith({
        to: "/aside/$sessionId",
        params: { sessionId: "ChildB" },
      }),
    );
    expect(server.fetchMock).toHaveBeenCalled();
  });

  it("shows a waiting question read-only and hands the answer to Aside", async () => {
    using server = await useAsideServer({
      activity: "needs_input",
      pendingQuestion: {
        toolCallId: "ask-1",
        questions: [
          {
            header: "Store",
            question: "Which store should I order from?",
            options: [
              { label: "Store A", description: null },
              { label: "Store B", description: null },
            ],
          },
        ],
      },
    });
    await using _screen = await renderView();

    await expect.element(page.getByText("Which store should I order from?")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Store A", exact: true })).toBeDisabled();
    await expect.element(page.getByText("Waiting for your answer in Aside")).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Reply to Aside" })).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Answer in Aside" }));
    await vi.waitFor(() =>
      expect(server.actions).toEqual([{ sessionId: SESSION_ID, action: "open" }]),
    );
  });

  it("points a subagent back to its parent chat instead of a composer", async () => {
    using _server = await useAsideServer({ activity: "running", parentId: PARENT_ID });
    await using screen = await renderView();

    await expect.element(page.getByText("Continue in the parent chat:")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Plan the trip" }))
      .toHaveAttribute("href", `/aside/${PARENT_ID}`);
    expect(screen.container.querySelector("[data-aside-composer]")).toBeNull();
  });
});
