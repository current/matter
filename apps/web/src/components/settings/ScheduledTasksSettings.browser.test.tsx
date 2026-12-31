import { RegistryContext } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId, ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import type { ServerProvider } from "@t3tools/contracts/server";
import { DEFAULT_UNIFIED_SETTINGS, type UnifiedSettings } from "@t3tools/contracts/settings";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { createModelCapabilities } from "@t3tools/shared/model";
import { act, render } from "../../../test/render";
import { ScheduledTaskEditorDialog, ScheduledTasksSettings } from "./ScheduledTasksSettings";
import { ConfirmDialogHost } from "../ConfirmDialogHost";

const environmentId = EnvironmentId.make("laptop");
const projectId = ProjectId.make("project");
const prepared = { environmentId, httpBaseUrl: "https://laptop.test", httpAuthorization: null };
const main = {
  id: matterBotMainThreadId("project-lead"),
  projectId,
  title: "Main",
  lineage: {
    rootThreadId: matterBotMainThreadId("project-lead"),
    parentThreadId: null,
    relationshipToParent: null,
  },
  archivedAt: null,
  deletedAt: null,
  forkedFrom: null,
};
const task: ScheduledTask = {
  id: ScheduledTaskId.make("nightly"),
  title: "Review issues",
  prompt: "Review open issues",
  enabled: true,
  schedule: { type: "interval", everyMs: 60_000 },
  projectId,
  threadId: ThreadId.make("older-thread"),
  sendMode: "queue",
  workspaceStrategy: { type: "root" },
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
  runtimeMode: "full-access",
  interactionMode: "default",
  createdBy: "user",
  creationSource: "web",
  createdAt: "2026-09-17T00:00:00.000Z",
  updatedAt: "2026-09-17T00:00:00.000Z",
  nextRunAt: null,
  lastRunAt: null,
  lastRunStatus: "never",
  lastRunError: null,
  runCount: 0,
};

// Stands in for the thread family read the editor makes when the shell lacks the bound thread.
const threadFamilyRead = {
  snapshotSequence: 1,
  threads: [
    main,
    {
      id: task.threadId,
      title: "Fix login bug",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.5" },
    },
  ],
};

const taskReaders = vi.hoisted(() => new Set<() => void>());
const state = vi.hoisted(() => ({
  connected: true,
  pendingPhase: null as "connecting" | "connected" | null,
  tasksLoaded: true,
  remove: vi.fn(),
<<<<<<< refs/up/ours
  run: vi.fn(),
  tasks: [] as ScheduledTask[],
||||||| refs/up/base
  tasks: [] as ScheduledTask[],
=======
  taskRows: [] as ScheduledTask[],
  get tasks() {
    return this.taskRows;
  },
  set tasks(rows: ScheduledTask[]) {
    this.taskRows = rows;
    for (const notify of taskReaders) notify();
  },
>>>>>>> refs/up/theirs
  secondary: false,
  providers: null as unknown as Atom.Writable<ReadonlyArray<ServerProvider>>,
  settings: null as unknown as UnifiedSettings,
  upsert: vi.fn(),
  upsertWithInputs: vi.fn(),
  artifacts: vi.fn(),
}));
const secondaryId = EnvironmentId.make("secondary");
const permissions = new Map<string, Atom.Writable<boolean>>();
type TaskList = { readonly tasks: ReadonlyArray<ScheduledTask>; readonly timeZone: string };
// The list each machine streams when several are in scope; unset machines are still loading.
const taskLists = new Map<string, Atom.Writable<AsyncResult.AsyncResult<TaskList>>>();
function taskList(id: string) {
  const existing = taskLists.get(id);
  if (existing) return existing;
  const created = Atom.make<AsyncResult.AsyncResult<TaskList>>(AsyncResult.initial());
  taskLists.set(id, created);
  return created;
}

function setup() {
  state.connected = true;
  state.pendingPhase = null;
  state.tasksLoaded = true;
  state.remove.mockReset().mockReturnValue(Effect.succeed({ id: task.id }));
  state.run.mockReset().mockReturnValue(Effect.succeed({ id: task.id }));
  state.tasks = [task];
  state.secondary = false;
  state.providers = Atom.make<ReadonlyArray<ServerProvider>>([]);
  state.settings = DEFAULT_UNIFIED_SETTINGS;
  state.upsert.mockReset().mockReturnValue(Effect.succeed({ id: task.id }));
  state.upsertWithInputs.mockReset();
  state.artifacts.mockReset();
  permissions.clear();
  taskLists.clear();
  permissions.set(environmentId, Atom.make(true));
  permissions.set(secondaryId, Atom.make(true));
  permissions.set("", Atom.make(false));
}

function secondaryEnvironment() {
  return { ...environment(), environmentId: secondaryId, label: "Secondary" };
}

vi.mock(import("../../state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
  useEnvironmentSessionId: () => "session",
  usePreparedConnection: (() => Option.some(prepared)) as never,
  readPreparedConnection: (() => prepared) as never,
}));

vi.mock(import("../bots/matter/matterBotArtifactsApi"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    matterBotArtifactsApi: { ...actual.matterBotArtifactsApi, list: state.artifacts },
  };
});

function environment() {
  return {
    environmentId,
    label: "Laptop",
    entry: { target: { _tag: "PrimaryConnectionTarget" } },
    connection: { phase: state.pendingPhase ?? (state.connected ? "connected" : "disconnected") },
    serverConfig: state.connected
      ? {
          environment: {
            platform: "linux",
            capabilities: {
              oneTimeSchedules: true,
              matterGmailWatchQuery: true,
              matterRoutineInputs: true,
            },
          },
        }
      : null,
  };
}

vi.mock(import("./SettingsScopeContext"), async (original) => {
  const scope = () => {
    const entry = environment();
    return {
      scope: { kind: "all", label: "All", members: [], environmentIds: [environmentId] },
      environments: state.secondary ? [entry, secondaryEnvironment()] : [entry],
      connectedEnvironments: state.connected
        ? state.secondary
          ? [entry, secondaryEnvironment()]
          : [entry]
        : [],
      environment: entry,
      target: null,
      targets: [],
    };
  };
  return {
    ...(await original()),
    useSettingsScope: scope as never,
  };
});
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();

  return {
    ...actual,
    providersIgnoringCheckedAtAtom: (() => state.providers) as never,
    serverEnvironment: {
      ...actual.serverEnvironment,
      runScheduledTaskNow: {
        ...actual.serverEnvironment.runScheduledTaskNow,
        run: state.run,
      },
      deleteScheduledTask: {
        ...actual.serverEnvironment.deleteScheduledTask,
        run: state.remove,
      },
      scheduledTasksLive: (({ environmentId }: { environmentId: string }) =>
        taskList(environmentId)) as never,
      upsertScheduledTaskWithInputs: {
        ...actual.serverEnvironment.upsertScheduledTaskWithInputs,
        run: state.upsertWithInputs,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
      },
      upsertScheduledTask: {
        ...actual.serverEnvironment.upsertScheduledTask,
        run: state.upsert,
        permissionAtom: (id: string | null) => permissions.get(id ?? "")!,
      },
    },
  };
});
vi.mock(import("../../state/threads"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    threadFamilies: { ...actual.threadFamilies, familyAtom: (() => threadFamilyRead) as never },
  };
});
function subscribeToTasks(notify: () => void) {
  taskReaders.add(notify);
  return () => void taskReaders.delete(notify);
}
// Mirrors the real query: a null request (disconnected environment) has no data, and a changed
// list re-renders its readers.
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: ((request: unknown) => {
    const tasks = useSyncExternalStore(subscribeToTasks, () => state.tasks);
    return {
      data:
        request === null || request === threadFamilyRead
          ? request
          : { tasks: state.tasksLoaded ? tasks : [] },
      error: null,
      isPending: false,
      refresh: vi.fn(),
    };
  }) as never,
}));
vi.mock(import("../../state/environments"), async (original) => ({
  ...(await original()),
  readEnvironment: environment as never,
  useEnvironment: ((id: EnvironmentId) =>
    id === secondaryId ? secondaryEnvironment() : environment()) as never,
}));
vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: (() => [{ id: projectId, environmentId, title: "Project" }]) as never,
}));
vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: (() => state.settings) as never,
}));

function setupEffortTask() {
  setup();
  const selection = {
    ...task.modelSelection,
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  state.tasks = [{ ...task, threadId: null, modelSelection: selection }];
  state.settings = { ...DEFAULT_UNIFIED_SETTINGS, defaultModelSelection: selection };
  state.providers = Atom.make<ReadonlyArray<ServerProvider>>([
    {
      instanceId: selection.instanceId,
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-11-03T00:00:00.000Z",
      models: [
        {
          slug: selection.model,
          name: "GPT-5.4",
          isCustom: false,
          capabilities: createModelCapabilities({
            optionDescriptors: [
              {
                id: "reasoningEffort",
                label: "Reasoning effort",
                type: "select",
                options: [
                  { id: "low", label: "Low", isDefault: true },
                  { id: "high", label: "High" },
                ],
                currentValue: "low",
              },
            ],
          }),
        },
        { slug: "plain", name: "Plain model", isCustom: false, capabilities: null },
        { slug: "gpt-5.5", name: "Bound model", isCustom: false, capabilities: null },
      ],
      skills: [],
      slashCommands: [],
    },
  ]);
  return selection;
}

async function fillTitleAndPrompt() {
  await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "Effort task");
  await userEvent.fill(page.getByRole("textbox", { name: "Prompt", exact: true }), "Review issues");
}

describe("ScheduledTasksSettings", () => {
  it.each(["blockers", "morning", "gmail"] as const)(
    "keeps the bot starter %s bound to its project and thread",
    async (trigger) => {
      setupEffortTask();
      const bot = {
        id: "project-lead",
        threadId: ThreadId.make("older-thread"),
        projectId,
        starter: {
          trigger,
          email: "work@example.test",
          title: "Project review",
          prompt: "Check the active project",
        },
      };
      await using _screen = await render(
        <ScheduledTaskEditorDialog
          task={null}
          initialEnvironmentId={environmentId}
          bot={bot}
          onClose={() => {}}
        />,
      );
      await expect
        .element(page.getByRole("textbox", { name: "Name" }))
        .toHaveValue(bot.starter.title);
      expect(state.upsert).not.toHaveBeenCalled();
      await page.getByRole("button", { name: "Create routine" }).click();
      await vi.waitFor(() =>
        expect(state.upsert).toHaveBeenCalledWith(expect.anything(), {
          environmentId,
          input: expect.objectContaining({
            projectId,
            threadId: bot.threadId,
            botId: bot.id,
            prompt: bot.starter.prompt,
            schedule: expect.objectContaining(
              trigger === "blockers"
                ? { type: "webhook" }
                : trigger === "morning"
                  ? { type: "fixed_time", timeOfDay: "09:00" }
                  : { type: "interval", everyMs: 3600000 },
            ),
            matterTrigger:
              trigger === "blockers"
                ? {
                    type: "event",
                    projectId,
                    events: ["thread.failed", "thread.needs_input", "pull_request.changed"],
                  }
                : trigger === "gmail"
                  ? { type: "gmail", email: bot.starter.email }
                  : null,
          }),
        }),
      );
    },
  );
  it("keeps the original version on a global edit and refuses a host that silently advances it", async () => {
    setupEffortTask();
    const file = { artifactId: "241ed42c-58b8-4491-91d1-de832eea057e", version: 2 };
    const routine = {
      ...task,
      botId: "project-lead",
      threadId: main.id,
      enabled: false,
      matterInputs: { revision: 7, files: [file] },
    };
    state.tasks = [routine];
    state.artifacts.mockResolvedValue([
      {
        id: file.artifactId,
        botId: routine.botId,
        title: "Brief",
        kind: "doc",
        version: 4,
        createdAt: task.createdAt,
        updatedAt: task.updatedAt,
      },
    ]);
    state.upsertWithInputs.mockReturnValue(
      Effect.succeed({
        task: { ...routine, matterInputs: { revision: 8, files: [{ ...file, version: 4 }] } },
      }),
    );
    await using _screen = await render(<ScheduledTasksSettings taskId={task.id} />);
    await expect.element(page.getByText("Brief", { exact: true })).toBeVisible();
    await expect.element(page.getByText("Version 2", { exact: true })).toBeVisible();
    await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "Weekly review");
    await page.getByRole("button", { name: "Save routine" }).click();
    await expect.element(page.getByText(/Couldn’t confirm the saved inputs/)).toBeVisible();
    expect(state.upsertWithInputs).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
      environmentId,
      input: {
        task: expect.objectContaining({
          id: task.id,
          requireExisting: true,
          botId: routine.botId,
          projectId,
          threadId: main.id,
          title: "Weekly review",
          enabled: false,
        }),
        files: [file],
        expected: { createdAt: task.createdAt, updatedAt: task.updatedAt, revision: 7 },
      },
    });
    expect(state.upsert).not.toHaveBeenCalled();
    expect(state.run).not.toHaveBeenCalled();
  });

  it("keeps a page watch on its host when a schedule conversion is cancelled", async () => {
    setupEffortTask();
    const watch = {
      ...task,
      botId: "project-lead",
      schedule: { type: "interval", everyMs: 900_000 },
      matterTrigger: {
        type: "watch",
        url: "https://example.test/prices",
        extract: { kind: "selector", selector: ".price" },
      },
    } as const;
    state.tasks = [watch];
    await using _screen = await render(
      <>
        <ScheduledTasksSettings environmentId={environmentId} taskId={watch.id} />
        <ConfirmDialogHost />
      </>,
    );
    await expect.element(page.getByLabelText("Selector", { exact: false })).toHaveValue(".price");
    expect(document.getElementById("scheduled-task-interval")).toBeNull();
    await page.getByText("On a schedule", { exact: true }).click();
    await page.getByRole("button", { name: "Save routine" }).click();
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    expect(state.upsert).not.toHaveBeenCalled();
    await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
    await page.getByText("When a page changes", { exact: true }).click();
    await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "Watch prices");
    await page.getByRole("button", { name: "Save routine" }).click();
    await vi.waitFor(() =>
      expect(state.upsert).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          title: "Watch prices",
          botId: watch.botId,
          projectId,
          threadId: watch.threadId,
          schedule: watch.schedule,
          matterTrigger: watch.matterTrigger,
        }),
      }),
    );
  });

  it("keeps the bot and mailbox pinned when editing a Gmail filter from Scheduled tasks", async () => {
    const modelSelection = setupEffortTask();
    const watch = {
      ...task,
      botId: "project-lead",
      modelSelection,
      schedule: { type: "interval" as const, everyMs: 3600000 },
      matterTrigger: { type: "gmail" as const, email: "work@example.test", query: "invoices" },
    };
    state.tasks = [watch];
    await using _screen = await render(
      <ScheduledTaskEditorDialog
        task={watch}
        initialEnvironmentId={environmentId}
        onClose={() => {}}
      />,
    );
    const filter = page.getByRole("textbox", { name: "Gmail filter" });
    await expect.element(filter).toHaveValue("invoices");
    await userEvent.fill(filter, "  {invoices estimates}  ");
    await page.getByRole("button", { name: "Save routine" }).click();
    await vi.waitFor(() =>
      expect(state.upsert).toHaveBeenCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          projectId,
          threadId: task.threadId,
          botId: watch.botId,
          schedule: watch.schedule,
          matterTrigger: { ...watch.matterTrigger, query: "{invoices estimates}" },
        }),
      }),
    );
  });

  it("requires a deliberate run after a missed bot slot, even after cancelling", async () => {
    setup();
    state.tasks = [
      {
        ...task,
        botId: "project-lead",
        matterIncident: {
          id: "miss",
          kind: "missed",
          occurredAt: "2026-12-12T09:00:00Z",
          observedAt: "2026-12-12T09:30:00Z",
          count: 1,
          recoveredAt: null,
        },
        nextRunAt: "2026-12-13T09:00:00Z",
      },
    ];
    await using screen = await render(
      <>
        <ScheduledTasksSettings />
        <ConfirmDialogHost />
      </>,
    );
    const open = async () => {
      await screen.getByRole("button", { name: "Actions for Review issues" }).click();
      await page.getByRole("menuitem", { name: "Run now" }).click();
    };
    await expect.element(screen.getByText(/Missed run/)).toBeVisible();
    await open();
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByText(/A new run could repeat that work\./)).toBeVisible();
    expect(state.run).not.toHaveBeenCalled();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(state.run).not.toHaveBeenCalled();
    await open();
    await dialog.getByRole("button", { name: "Run now" }).click();
    await vi.waitFor(() =>
      expect(state.run).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        environmentId,
        input: { id: task.id, clientRequestId: expect.any(String) },
      }),
    );
  });

  it("only deletes a scheduled task after confirmation, including after cancelling", async () => {
    setup();
    await using screen = await render(
      <>
        <ScheduledTasksSettings />
        <ConfirmDialogHost />
      </>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Actions for Review issues" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete", exact: true }));
    await expect.element(page.getByRole("alertdialog")).toBeVisible();
    expect(state.remove).not.toHaveBeenCalled();
    await userEvent.click(page.getByRole("button", { name: "Cancel", exact: true }));
    expect(state.remove).not.toHaveBeenCalled();
    await expect
      .element(screen.getByRole("button", { name: "Actions for Review issues" }))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Review issues" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Delete", exact: true }));
    await userEvent.click(page.getByRole("button", { name: "Confirm", exact: true }));
    await vi.waitFor(() =>
      expect(state.remove).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
        environmentId,
        input: { id: task.id },
      }),
    );
  });

  it("keeps model options when the same model is reselected on a new task", async () => {
    const selection = setupEffortTask();
    await using screen = await render(<ScheduledTasksSettings />);
    await screen.getByRole("button", { name: "New task" }).click();
    await page.getByRole("combobox", { name: "Workspace" }).click();
    await page.getByRole("option", { name: "Use the project checkout" }).click();
    await fillTitleAndPrompt();
    await page.getByRole("button", { name: "Model: GPT-5.4", exact: true }).click();
    await page.getByRole("option", { name: /GPT-5.4/ }).click();
    await expect.element(page.getByRole("button", { name: "High", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Create task" }).click();
    await vi.waitFor(() =>
      expect(state.upsert).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({ modelSelection: selection }),
      }),
    );
  });

  it("saves a changed effort and drops options when switching models", async () => {
    const selection = setupEffortTask();
    await using screen = await render(<ScheduledTasksSettings taskId={task.id} />);
    await fillTitleAndPrompt();
    await page.getByRole("button", { name: "High", exact: true }).click();
    await page.getByRole("menuitemradio", { name: /^Low/ }).click();
    await expect.element(page.getByRole("button", { name: "Low", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Save task" }).click();
    await vi.waitFor(() =>
      expect(state.upsert).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          modelSelection: {
            ...selection,
            options: expect.arrayContaining([{ id: "reasoningEffort", value: "low" }]),
          },
        }),
      }),
    );

    await screen.rerender(<ScheduledTasksSettings />);
    await screen.rerender(<ScheduledTasksSettings taskId={task.id} />);
    await page.getByRole("button", { name: "Model: GPT-5.4", exact: true }).click();
    await page.getByRole("option", { name: /Plain model/ }).click();
    expect(page.getByRole("button", { name: "High", exact: true }).query()).toBeNull();
    await page.getByRole("button", { name: "Save task" }).click();
    await vi.waitFor(() =>
      expect(state.upsert).toHaveBeenLastCalledWith(expect.anything(), {
        environmentId,
        input: expect.objectContaining({
          modelSelection: { instanceId: selection.instanceId, model: "plain" },
        }),
      }),
    );
  });

  it.each([
    { runs: "in new threads", threadId: null, hidden: "gpt-5.4", name: "Model: GPT-5.4" },
    {
      runs: "in one thread",
      threadId: task.threadId,
      hidden: "gpt-5.5",
      name: "Model: Bound model",
    },
  ])("names the hidden model of a task that runs $runs", async ({ threadId, hidden, name }) => {
    const selection = setupEffortTask();
    state.tasks = [{ ...task, threadId, modelSelection: selection }];
    state.settings = {
      ...state.settings,
      providerModelPreferences: {
        [selection.instanceId]: { hiddenModels: [hidden], modelOrder: [] },
      },
    };
    await using _screen = await render(<ScheduledTasksSettings taskId={task.id} />);
    await expect.element(page.getByRole("button", { name: "Save task" })).toBeVisible();
    await expect
      .element(page.getByRole("button", { name, exact: true }), { timeout: 3_000 })
      .toBeVisible();
  });

  it("keeps changes another client saved while the form was open", async () => {
    setupEffortTask();
    await using screen = await render(<ScheduledTasksSettings taskId={task.id} />);
    await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "New title");
    const live = { ...state.tasks[0]!, prompt: "Prompt from another client", enabled: false };
    state.tasks = [live];
    await screen.rerender(
      <ScheduledTasksSettings environmentId={environmentId} taskId={task.id} />,
    );
    // Any task's run sends the whole list again.
    state.tasks = [{ ...live }];
    await screen.rerender(<ScheduledTasksSettings taskId={task.id} />);
    await page.getByRole("button", { name: "Save task" }).click();
    await vi.waitFor(() => expect(state.upsert).toHaveBeenCalledOnce());
    // Fields left out of the request keep their stored value.
    expect({ ...live, ...state.upsert.mock.lastCall?.[1].input }).toMatchObject({
      title: "New title",
      prompt: live.prompt,
      enabled: false,
    });
  });

  it("follows a schedule type another client saved after a look at Once", async () => {
    setupEffortTask();
    const daily = {
      ...state.tasks[0]!,
      schedule: { type: "fixed_time", timeOfDay: "09:00" },
    } as const;
    state.tasks = [daily];
    await using _screen = await render(<ScheduledTasksSettings taskId={task.id} />);
    await page.getByRole("button", { name: "Once", exact: true }).click();
    await page.getByRole("button", { name: "At a time", exact: true }).click();
    const schedule = { type: "interval", everyMs: 7_200_000 } as const;
    await act(() => {
      state.tasks = [{ ...daily, schedule }];
    });
    await userEvent.fill(page.getByRole("textbox", { name: "Name" }), "New title");
    await page.getByRole("button", { name: "Save task" }).click();
    await vi.waitFor(() => expect(state.upsert).toHaveBeenCalledOnce());
    expect(state.upsert.mock.lastCall?.[1].input).toMatchObject({ title: "New title", schedule });
  });

  it("shows loading instead of disconnected while a machine's config is pending", async () => {
    setup();
    state.connected = false;
    await using screen = await render(<ScheduledTasksSettings />);
    for (const phase of ["connecting", "connected"] as const) {
      state.pendingPhase = phase;
      await screen.rerender(<ScheduledTasksSettings key={phase} />);
      await expect
        .element(screen.getByRole("status", { name: "Loading scheduled tasks…" }))
        .toBeVisible();
      await expect.element(screen.getByText("Environment disconnected")).not.toBeInTheDocument();
    }
    state.secondary = true;
    await screen.rerender(<ScheduledTasksSettings key="multi" />);
    await expect.element(screen.getByText(/Not connected/)).not.toBeInTheDocument();
    state.pendingPhase = null;
    await screen.rerender(<ScheduledTasksSettings key="disconnected" />);
    await expect.element(screen.getByText(/Not connected: Laptop/)).toBeVisible();
  });

  it("creates on a permitted secondary and reacts to permission changes", async () => {
    setup();
    state.secondary = true;
    const registry = AtomRegistry.make();
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    registry.set(permissions.get(environmentId)!, false);
    await using screen = await render(
      <RegistryContext.Provider value={registry}>
        <ScheduledTasksSettings />
      </RegistryContext.Provider>,
    );
    const create = screen.getByRole("button", { name: "New task" });
    await expect.element(create).toBeEnabled();
    await act(() => registry.set(permissions.get(secondaryId)!, false));
    await expect.element(create).toBeDisabled();
    await act(() => registry.set(permissions.get(secondaryId)!, true));
    await expect.element(create).toBeEnabled();
    await create.click();
    await expect.element(page.getByLabelText("Runs on")).toHaveTextContent("Secondary");
  });
});
