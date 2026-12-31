import "../../../index.css";
import "../../../../../../matter/design.css";

import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { CanvasWork } from "@t3tools/contracts/matterDesign/canvasLibrary";
import type { DesignFrame } from "@t3tools/contracts/matterDesign/designCanvas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";

const ENV = EnvironmentId.make("env-handoff");
const PROJECT = ProjectId.make("project-shop");
const CHAT = ThreadId.make("thread-design-chat");

const mocks = vi.hoisted(() => ({
  api: { handoffPrompt: vi.fn() },
  startTaskThread: vi.fn(),
  startTurn: vi.fn(),
  navigate: vi.fn(),
  projects: [] as unknown[],
  shells: [] as unknown[],
  providers: [] as unknown[],
}));
vi.mock("../lib/matterDesignApi", () => ({ ensureMatterDesignApi: () => mocks.api }));
vi.mock("../../tasks/useStartTaskThread", () => ({
  taskThreadDone: () => {},
  useStartTaskThread: () => mocks.startTaskThread,
}));
vi.mock("~/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => mocks.startTurn,
}));
vi.mock("~/state/entities", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useProjects: () => mocks.projects,
  useQuietThreadShells: () => mocks.shells,
}));
vi.mock("~/state/environments", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useEnvironmentProviders: () => new Map([[ENV, mocks.providers]]),
}));
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useNavigate: () => mocks.navigate,
}));

import { CanvasCacheProvider, createCanvasCache } from "../canvasWorkCache";
import { useCanvasEditorStore } from "../canvasStores";
import { CanvasEditorProvider, useCanvasEditor } from "../editor/CanvasEditorContext";
import { CanvasFrameView } from "../editor/CanvasFrameView";
import { CanvasInspector } from "../inspector/CanvasInspector";
import type { MatterDesignRpcApi } from "../rpc/matterDesignRpcApi";
import { CanvasHandoffHost } from "./CanvasHandoffDialog";
import { useCanvasHandoffStore } from "./canvasHandoffStore";

const frame: DesignFrame = {
  id: "frame1",
  title: "Hero",
  x: 0,
  y: 0,
  width: 320,
  height: 200,
  revision: 1,
  style: "background: #ffffff",
  layers: {
    roots: ["box"],
    nodes: [
      {
        id: "box",
        type: "element",
        tag: "div",
        attributes: { style: "padding: 12px; color: #111" },
        children: ["boxText"],
      },
      { id: "boxText", type: "text", text: "Hello" },
    ],
  },
};

const workWith = (projectId: ProjectId | null): CanvasWork =>
  ({
    id: "work1",
    title: "Shop",
    folderId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    archivedAt: null,
    version: 3,
    kind: "work",
    projectId,
    assets: [],
    chats: [{ threadId: CHAT, pageId: "page1", usedAt: "2026-01-02T00:00:00.000Z" }],
    pages: [
      {
        id: "page1",
        title: "Page",
        viewport: { x: 0, y: 0, zoom: 1 },
        frames: [frame],
        comments: [],
      },
    ],
  }) as unknown as CanvasWork;

const provider = {
  instanceId: "codex",
  driver: "codex",
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  models: [{ slug: "gpt-5", name: "GPT-5", isDefault: true }],
} as unknown as ServerProvider;

function Frames() {
  const editor = useCanvasEditor();
  const context = { fonts: editor.fonts, assetUrl: () => null };
  return (
    <div className="relative h-60 w-90 shrink-0">
      {editor.page.frames.map((item) => (
        <CanvasFrameView
          key={item.id}
          workId={editor.work.id}
          frame={item}
          context={context}
          selected={false}
          hovered={false}
          agentActive={false}
          onRegister={editor.registerFrame}
        />
      ))}
    </div>
  );
}

async function mount(work: CanvasWork) {
  await page.viewport(1100, 900);
  useCanvasHandoffStore.setState({ available: null, request: null });
  mocks.api.handoffPrompt.mockReset().mockResolvedValue({
    title: "Build Hero",
    text: "BUILD PROMPT",
    projectId: work.projectId,
    linkedChats: [CHAT],
  });
  mocks.startTaskThread
    .mockReset()
    .mockResolvedValue({ environmentId: ENV, threadId: ThreadId.make("thread-new") });
  mocks.startTurn.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
  mocks.navigate.mockReset();
  mocks.projects = [{ id: PROJECT, environmentId: ENV, title: "Shop app", workspaceRoot: "/repo" }];
  mocks.shells = [
    {
      id: CHAT,
      environmentId: ENV,
      title: "Design chat",
      runtimeMode: "full-access",
      interactionMode: "default",
    },
  ];
  mocks.providers = [provider];
  useCanvasEditorStore
    .getState()
    .setSelection(work.id, "page1", [{ kind: "frame", frameId: "frame1" }]);
  return render(
    <CanvasCacheProvider cache={createCanvasCache(mocks.api as unknown as MatterDesignRpcApi, ENV)}>
      <CanvasEditorProvider work={work} pageId="page1" readOnly={false}>
        <div className="flex w-180">
          <Frames />
          <CanvasInspector className="h-190 w-70 shrink-0 border-s" />
          <CanvasHandoffHost />
        </div>
      </CanvasEditorProvider>
    </CanvasCacheProvider>,
  );
}

describe("Build in code", () => {
  it("starts a new worktree thread in the work's project with the prompt and screenshot", async () => {
    await using _screen = await mount(workWith(PROJECT));
    // The palette is offered the selected frame while the editor shows it.
    await vi.waitFor(() =>
      expect(useCanvasHandoffStore.getState().available).toEqual({
        workId: "work1",
        pageId: "page1",
        item: { kind: "frame", frameId: "frame1" },
      }),
    );
    await page.getByRole("button", { name: "Hand to a coding agent…" }).click();
    const dialog = page.getByRole("dialog", { name: "Build in code" });
    await expect.element(dialog).toBeVisible();
    await expect.element(dialog.getByText("In Shop app, with GPT-5.")).toBeVisible();
    await expect.element(dialog.getByRole("radio", { name: "New worktree thread" })).toBeChecked();
    await dialog.getByRole("button", { name: "Start" }).click();

    await vi.waitFor(() => expect(mocks.startTaskThread).toHaveBeenCalledTimes(1));
    const started = mocks.startTaskThread.mock.calls[0]![0];
    expect(started).toMatchObject({
      title: "Build Hero",
      prompt: "BUILD PROMPT",
      workspaceMode: "worktree",
      interactionMode: "default",
      modelSelection: { instanceId: "codex", model: "gpt-5" },
    });
    expect(started.project.id).toBe(PROJECT);
    const request = mocks.api.handoffPrompt.mock.calls[0]![0];
    expect(request).toMatchObject({ workId: "work1", pageId: "page1", frameId: "frame1" });
    // The frame's screenshot rides along, and the prompt says so.
    expect(started.attachments).toHaveLength(1);
    expect(started.attachments[0]).toMatchObject({
      type: "image",
      name: "Hero.png",
      mimeType: "image/png",
    });
    expect(started.attachments[0].dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(request.screenshotAttached).toBe(true);
    await vi.waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENV, threadId: "thread-new" },
      }),
    );
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("offers only the linked chat when the work has no project, and queues the build there", async () => {
    await using _screen = await mount(workWith(null));
    await page.getByRole("button", { name: "Hand to a coding agent…" }).click();
    const dialog = page.getByRole("dialog", { name: "Build in code" });
    await expect.element(dialog.getByText("This design is not linked to a project.")).toBeVisible();
    await expect.element(dialog.getByRole("radio", { name: "New worktree thread" })).toBeDisabled();
    await expect.element(dialog.getByRole("radio", { name: "Linked chat" })).toBeChecked();
    await dialog.getByRole("button", { name: "Start" }).click();

    await vi.waitFor(() => expect(mocks.startTurn).toHaveBeenCalledTimes(1));
    expect(mocks.startTaskThread).not.toHaveBeenCalled();
    expect(mocks.startTurn.mock.calls[0]![0]).toMatchObject({
      environmentId: ENV,
      input: {
        threadId: CHAT,
        message: { role: "user", text: "BUILD PROMPT" },
        runtimeMode: "full-access",
        interactionMode: "default",
        dispatchMode: "queue",
      },
    });
    await vi.waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledWith({
        to: "/$environmentId/$threadId",
        params: { environmentId: ENV, threadId: CHAT },
      }),
    );
  });
});
