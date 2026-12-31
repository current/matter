import { EnvironmentId, RunId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import type { MatterChatArtifact } from "@t3tools/contracts/matterChatArtifacts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import ChatArtifactStudio from "./ChatArtifactStudio";
import { ChatArtifactTurnCards, ChatArtifactTurnContext, useChatArtifacts } from "./ChatArtifacts";
import { chatArtifactsApi } from "./chatArtifactsApi";
import type { ChatArtifactTurnItemRow } from "./chatArtifactTurns";

const ENVIRONMENT_ID = EnvironmentId.make("env");
const THREAD_ID = ThreadId.make("thread-inline-1");
const NOW = DateTime.makeUnsafe("2026-12-20T00:00:00.000Z");

const SAMPLE_ARTIFACT: MatterChatArtifact = {
  id: "11111111-1111-4111-8111-111111111111",
  threadId: THREAD_ID,
  kind: "html",
  title: "Migration Report",
  version: 1,
  createdAt: "2026-12-20T00:00:00.000Z",
  updatedAt: "2026-12-20T00:00:00.000Z",
  trashedAt: null,
};

const SAMPLE_HTML = `<!doctype html>
<html>
  <head>
    <title>Migration Report</title>
    <style>/* == Reset == */ body { margin: 0; }</style>
  </head>
  <body>
    <p>All services &amp; databases migrated cleanly.</p>
  </body>
</html>`;

const TURN_ROWS: ChatArtifactTurnItemRow[] = [
  {
    position: 1,
    visibility: "local",
    sourceThreadId: THREAD_ID,
    sourceItemId: TurnItemId.make("item-1"),
    item: {
      id: TurnItemId.make("item-1"),
      threadId: THREAD_ID,
      runId: RunId.make("run-1"),
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "completed",
      title: null,
      startedAt: NOW,
      completedAt: NOW,
      updatedAt: NOW,
      type: "dynamic_tool",
      toolName: "mcp__t3-code__matter_artifact_create",
      input: {},
      output: {
        artifact: {
          id: SAMPLE_ARTIFACT.id,
          threadId: THREAD_ID,
          version: 1,
          title: SAMPLE_ARTIFACT.title,
          kind: SAMPLE_ARTIFACT.kind,
        },
      },
    },
  },
];

function Harness() {
  const artifacts = useChatArtifacts({
    threadKey: `env:${THREAD_ID}`,
    environmentId: ENVIRONMENT_ID,
    config: { baseUrl: "https://matter.local", headers: {} },
    threadId: THREAD_ID,
    domain: null,
    canShare: false,
    revision: "rev-1",
    visibleTurnItems: TURN_ROWS,
    panelOpen: false,
    closePanel: () => {},
  });
  const hasStickyFooterCards = artifacts !== null && "cards" in artifacts;
  return (
    <div data-has-sticky-cards={String(hasStickyFooterCards)}>
      <header>{artifacts?.header}</header>
      <ChatArtifactTurnContext value={artifacts?.turnContext ?? null}>
        <section data-testid="turn-1">
          <p>Turn 1 reply</p>
          <ChatArtifactTurnCards runId="run-1" />
        </section>
        <section data-testid="turn-2">
          <p>Turn 2 follow-up</p>
          <ChatArtifactTurnCards runId="run-2" />
        </section>
      </ChatArtifactTurnContext>
    </div>
  );
}

describe("ChatArtifacts inline turn anchoring", () => {
  it("renders cards inline only on the creating turn, strips style/entities in excerpt, and exposes no sticky footer", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith(`/api/mattr/threads/${THREAD_ID}/artifacts`)) {
        return new Response(JSON.stringify({ artifacts: [SAMPLE_ARTIFACT] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes(`/api/mattr/threads/${THREAD_ID}/artifacts/${SAMPLE_ARTIFACT.id}`)) {
        return new Response(
          JSON.stringify({
            artifact: { ...SAMPLE_ARTIFACT, content: SAMPLE_HTML },
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }
      return new Response("Not found", { status: 404 });
    });

    try {
      await using screen = await render(<Harness />);

      await expect.element(page.getByRole("button", { name: "Artifacts (1)" })).toBeVisible();

      const turn1 = screen.getByTestId("turn-1");
      const turn2 = screen.getByTestId("turn-2");

      await expect.element(turn1.getByText("Migration Report")).toBeVisible();
      await expect
        .element(turn1.getByText("All services & databases migrated cleanly."))
        .toBeVisible();
      await expect.element(turn2.getByText("Migration Report")).not.toBeInTheDocument();

      const root = screen.container.querySelector("[data-has-sticky-cards]");
      expect(root?.getAttribute("data-has-sticky-cards")).toBe("false");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

it("keeps a running preview when a newer version is saved, until the user opens it", async () => {
  const versions = ["First list", "Second list", "Third list"];
  const api = {
    ...chatArtifactsApi({ baseUrl: "https://matter.local", headers: {} }, THREAD_ID),
    read: vi.fn(async (_id: string, _signal: AbortSignal, version = served) => ({
      ...SAMPLE_ARTIFACT,
      version,
      content: `<p>${versions[version - 1]}</p>`,
    })),
  };
  let served = 1;
  const studio = (version: number) => {
    served = version;
    return (
      <div className="flex h-96 w-[600px] flex-col bg-background text-foreground">
        <ChatArtifactStudio
          canLeave={{ current: null }}
          workspace={{ api, environmentId: ENVIRONMENT_ID, domain: null, canShare: false }}
          items={[{ ...SAMPLE_ARTIFACT, version }]}
          id={SAMPLE_ARTIFACT.id}
          open={() => {}}
          close={() => {}}
          refresh={() => {}}
        />
      </div>
    );
  };
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await using screen = await render(studio(1));
  const frame = screen.getByTitle("Preview", { exact: true });
  await button("Open preview").click();
  await expect.element(frame).toBeVisible();
  const running = frame.element();

  await screen.rerender(studio(2));
  await expect.element(button("Open version 2")).toBeVisible();
  expect(frame.element()).toBe(running);
  expect(running.getAttribute("srcdoc")).toContain(versions[0]);
  await expect.element(screen.getByText("Version 1", { exact: true })).toBeVisible();

  await button("Open version 2").click();
  await expect.element(screen.getByText("Version 2", { exact: true })).toBeVisible();
  expect(frame.element().getAttribute("srcdoc")).toContain(versions[1]);
  expect(screen.getByText("Newer version ready").query()).toBeNull();

  await screen.rerender(studio(3));
  await expect.element(button("Open version 3")).toBeVisible();
  await button("Stop preview").click();
  await expect.element(screen.getByText("Version 3", { exact: true })).toBeVisible();
  await expect.element(button("Open preview")).toBeVisible();
  expect(frame.query()).toBeNull();
});
