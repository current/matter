import { RegistryContext } from "@effect/atom-react";
import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const { Children, mocks } = vi.hoisted(() => ({
  Children: ({ children }: { children?: ReactNode }) => children,
  mocks: {
    upsert: vi.fn(),
    alert: vi.fn(),
<<<<<<< refs/up/ours
    setEnabled: vi.fn(),
||||||| refs/up/base
    tasks: [] as ScheduledTask[],
=======
    confirm: vi.fn(),
    preventRemove: null as ((event: { data: { action: unknown } }) => void) | null,
    tasks: [] as ScheduledTask[],
>>>>>>> refs/up/theirs
    timePicker: null as {
      value: Date;
      onValueChange: (event: unknown, selected: Date) => void;
    } | null,
  },
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: Children,
  TextInput: () => null,
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ isFocused: () => false }),
<<<<<<< refs/up/ours
  usePreventRemove: () => {},
  useFocusEffect: () => {},
||||||| refs/up/base
  usePreventRemove: () => {},
=======
  usePreventRemove: (_prevent: boolean, callback: NonNullable<typeof mocks.preventRemove>) => {
    mocks.preventRemove = callback;
  },
>>>>>>> refs/up/theirs
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("@expo/ui/community/datetime-picker", () => ({
  DateTimePicker: (props: NonNullable<typeof mocks.timePicker>) => {
    mocks.timePicker = props;
    return null;
  },
}));
<<<<<<< refs/up/ours
vi.mock("../cloud/publicConfig", () => ({ hasCloudPublicConfig: () => false }));
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
||||||| refs/up/base
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert }));
=======
vi.mock("../../components/ui/Dialog", () => ({ alert: mocks.alert, confirm: mocks.confirm }));
>>>>>>> refs/up/theirs
vi.mock("../../components/ui/AppText", () => ({ AppText: Children }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  EnvironmentMachineSymbol: () => null,
  ENVIRONMENT_MACHINE_SYMBOLS: {},
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({
    actions,
    onPressAction,
  }: {
    actions: readonly { id: string; title: string }[];
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
  }) =>
    actions.map(({ id, title }) => (
      <button key={id} onClick={() => onPressAction({ nativeEvent: { event: id } })}>
        Select {title}
      </button>
    )),
}));
vi.mock("../../components/ui/ScreenScrollView", () => ({ ScreenScrollView: Children }));
vi.mock("./components/SettingsScreen", () => ({ SettingsScreen: Children }));
vi.mock("./components/SettingsSection", () => ({ SettingsSection: Children }));
vi.mock("./components/SettingsEnvironmentFilterHeader", () => ({
  useSettingsEnvironmentMenu: () => null,
}));
vi.mock("./components/ScheduledTaskPromptField", () => ({ ScheduledTaskPromptField: () => null }));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../../state/threads", () => ({ threadFamilies: { familyAtom: () => null } }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: vi.fn() }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "id" }));
vi.mock("../voice-input/useVoiceInputController", () => ({
  useVoiceInputController: () => ({ blocksSubmission: false }),
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    onSelect,
  }: {
    options: readonly { value: string; label: string }[];
    onSelect: (value: string) => void;
  }) =>
    options.map(({ value, label }) => (
      <button key={value} onClick={() => onSelect(value)}>
        {label}
      </button>
    )),
}));
vi.mock("../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: ({
    value,
    onValueChange,
  }: {
    value: boolean;
    onValueChange: (value: boolean) => void;
  }) => <button onClick={() => onValueChange(!value)}>Toggle enabled</button>,
}));
vi.mock("../../state/entities", () => ({
  useProjects: () => [
    { environmentId: "environment", id: "project", title: "Project" },
    { environmentId: "target", id: "target-project", title: "Target project" },
  ],
  useServerConfigs: () => new Map(),
  useEnvironmentServerConfig: () => null,
  useQuietThreadShell: () => null,
}));
vi.mock("./settings-environment-filter", () => ({
  useSettingsEnvironmentFilter: () => ({
    selectedTargets: [{ environmentId: "environment", label: "Environment" }],
    availableTargets: [
      { environmentId: "environment", label: "Environment" },
      { environmentId: "target", label: "Target" },
    ],
    selectedProjectKey: null,
    projectGroups: [],
  }),
}));
vi.mock("../../lib/modelOptions", () => ({
  buildModelOptions: () => [],
  resolveDefaultableModelSelection: () => null,
  resolveNewTaskModelSelection: () => null,
}));
vi.mock("../../state/session", () => ({
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
  usePreparedConnection: () => ({ _tag: "None" }),
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    scheduledTasksLive: () => tasksAtom,
    setScheduledTaskEnabled: mocks.setEnabled,
    upsertScheduledTask: { permissionAtom: () => Atom.make(true) },
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) =>
    command === mocks.setEnabled ? mocks.setEnabled : mocks.upsert,
}));
vi.mock("../../state/queries", () => ({
  usePaginatedBranches: () => ({ refs: [], data: null, error: null }),
}));

import { appAtomRegistry } from "../../state/atom-registry";
import { editDraft } from "./scheduledTaskDraft";
import {
  scheduledTaskEditorSessionAtom,
  startScheduledTaskEditor,
  updateScheduledTaskEditor,
} from "./scheduled-task-editor-state";
import {
  SettingsScheduledTaskEditRouteScreen,
  SettingsScheduledTasksRouteScreen,
} from "./SettingsScheduledTasksRouteScreen";

const tasksAtom = Atom.make(AsyncResult.success({ tasks: [] as ScheduledTask[] }));
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  root = createRoot(container);
  mocks.alert.mockReset();
  mocks.confirm.mockReset();
  mocks.upsert.mockReset();
  mocks.timePicker = null;
  const task: ScheduledTask = {
    id: ScheduledTaskId.make("task"),
    title: "Task",
    prompt: "Prompt",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "05:00" },
    projectId: ProjectId.make("project"),
    threadId: null,
    sendMode: "queue",
    workspaceStrategy: { type: "root" },
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "model",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "mobile",
    createdAt: "2026-10-22T00:00:00.000Z",
    updatedAt: "2026-10-22T00:00:00.000Z",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  };
<<<<<<< refs/up/ours
  mocks.setEnabled.mockReset().mockResolvedValue({ _tag: "Success" });
  appAtomRegistry.set(tasksAtom, AsyncResult.success({ tasks: [task] }));
||||||| refs/up/base
  mocks.tasks = [task];
=======
  mocks.tasks = [task];
  mocks.upsert.mockResolvedValue({ _tag: "Success", value: { task } });
>>>>>>> refs/up/theirs
  const draft = editDraft(task);
  startScheduledTaskEditor({
    environmentId: EnvironmentId.make("environment"),
    environmentLabel: "Environment",
    draft: { ...draft, schedule: { ...draft.schedule, intervalMinutes: "60" } },
  });
  act(() =>
    root.render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <SettingsScheduledTaskEditRouteScreen />
      </RegistryContext.Provider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  appAtomRegistry.set(scheduledTaskEditorSessionAtom, null);
});
function button(label: string) {
  const element = Array.from(container.querySelectorAll("button")).find(
    (button) => button.textContent === label,
  );
  if (!element) throw new Error(`Missing button: ${label}`);
  return element;
}
it("lets Android Back close the discard question", () => {
  act(() => mocks.preventRemove?.({ data: { action: { type: "GO_BACK" } } }));

  // Android Back closes a confirm, and an alert with a Cancel button unless it opts out.
  const alertOptions = mocks.alert.mock.lastCall?.[3];
  expect(mocks.confirm.mock.calls.length + mocks.alert.mock.calls.length).toBe(1);
  expect(mocks.confirm.mock.calls.length === 1 || alertOptions?.cancelable !== false).toBe(true);
});
describe("scheduled task batched edits", () => {
  it("submits the selected interval when saved before React commits", async () => {
    await act(async () => {
      button("Interval").click();
      button("Save changes").click();
    });
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledExactlyOnceWith({
      environmentId: "environment",
      input: expect.objectContaining({
        id: "task",
        requireExisting: true,
        schedule: { type: "interval", everyMs: 3_600_000 },
      }),
    });
  });
<<<<<<< refs/up/ours
  it("blocks a stale save before React sees new inputs and allows only a pause from the list", async () => {
    const task = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current?.draft.task;
    if (!task) throw new Error("Missing task");
    const pinned = {
      ...task,
      botId: "bot",
      threadId: ThreadId.make("main"),
      matterInputs: {
        revision: 1,
        files: [{ artifactId: "00be5e5e-5cd1-441a-b13d-452655440001", version: 3 }],
      },
    };
    act(() => {
      appAtomRegistry.set(tasksAtom, AsyncResult.success({ tasks: [pinned] }));
      button("Save changes").click();
    });
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Saved inputs · 1");
    expect(container.textContent).not.toContain("Save changes");

    act(() =>
      updateScheduledTaskEditor(
        (editor) =>
          editor && {
            ...editor,
            draft: { ...editor.draft, task: null },
          },
        null,
      ),
    );
    expect(container.textContent).not.toContain("Create task");
    act(() =>
      root.render(
        <RegistryContext.Provider value={appAtomRegistry}>
          <SettingsScheduledTasksRouteScreen />
        </RegistryContext.Provider>,
      ),
    );
    await act(async () => button("Select Pause").click());
    expect(mocks.setEnabled).toHaveBeenCalledExactlyOnceWith({
      environmentId: "environment",
      input: { id: "task", enabled: false },
    });
    expect(container.textContent).not.toContain("Run now");

    const paused = { ...task, enabled: false };
    act(() => appAtomRegistry.set(tasksAtom, AsyncResult.success({ tasks: [paused] })));
    await act(async () => {
      appAtomRegistry.set(
        tasksAtom,
        AsyncResult.success({ tasks: [{ ...pinned, enabled: false }] }),
      );
      button("Select Resume").click();
      button("Select Run now").click();
    });
    expect(mocks.setEnabled).toHaveBeenCalledTimes(1);
    expect(mocks.upsert).not.toHaveBeenCalled();
  });

  it("keeps an invalid draft read-only across a clear until the cleared task is reopened", async () => {
    const editor = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current;
    if (!editor?.draft.task) throw new Error("Missing task");
    const invalid = {
      ...editor.draft.task,
      botId: "bot",
      threadId: ThreadId.make("main"),
      matterInputs: { revision: 1, files: [], invalid: true },
    };
    const cleared = { ...invalid, matterInputs: { revision: 2, files: [] } };
    act(() => {
      appAtomRegistry.set(tasksAtom, AsyncResult.success({ tasks: [invalid] }));
      startScheduledTaskEditor({ ...editor, draft: editDraft(invalid) });
    });
    expect(container.textContent).toContain("Saved inputs need repair");
    expect(container.textContent).toContain("Routines");
    expect(container.textContent).not.toContain("Save changes");
    act(() => appAtomRegistry.set(tasksAtom, AsyncResult.success({ tasks: [cleared] })));
    expect(container.textContent).not.toContain("Save changes");
    act(() => startScheduledTaskEditor({ ...editor, draft: editDraft(cleared) }));
    await act(async () => button("Save changes").click());
    expect(mocks.upsert).toHaveBeenCalledExactlyOnceWith({
      environmentId: "environment",
      input: expect.objectContaining({ id: "task", requireExisting: true }),
    });
  });

||||||| refs/up/base
=======
  it("keeps changes another client saved while the form was open", async () => {
    const live = { ...mocks.tasks[0]!, prompt: "Prompt from another client", enabled: false };
    mocks.tasks = [live];
    await act(async () => button("Interval").click());
    await act(async () => button("Save changes").click());
    expect(mocks.upsert).toHaveBeenCalledOnce();
    // Fields left out of the request keep their stored value.
    expect({ ...live, ...mocks.upsert.mock.lastCall?.[0].input }).toMatchObject({
      schedule: { type: "interval", everyMs: 3_600_000 },
      prompt: live.prompt,
      enabled: false,
    });
  });
  it("updates the task it created when saved again after another screen covered it", async () => {
    const editor = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current;
    if (!editor) throw new Error("Missing editor");
    act(() => startScheduledTaskEditor({ ...editor, draft: { ...editor.draft, task: null } }));
    await act(async () => button("Create task").click());
    await act(async () => button("Save changes").click());
    expect(mocks.upsert.mock.calls.map(([{ input }]) => input.id)).toEqual([undefined, "task"]);
  });
>>>>>>> refs/up/theirs
  it("keeps a fixed time on a DST spring-forward day in the phone's zone", () => {
    const editor = appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current;
    if (!editor) throw new Error("Missing editor");
    const previousZone = process.env.TZ;
    process.env.TZ = "America/New_York";
    vi.useFakeTimers({ toFake: ["Date"] });
    // 02:00 to 02:59 does not exist in New York on this day.
    vi.setSystemTime(new Date("2026-03-08T12:00:00-04:00"));
    try {
      act(() =>
        startScheduledTaskEditor({
          ...editor,
          draft: { ...editor.draft, schedule: { ...editor.draft.schedule, timeOfDay: "02:30" } },
        }),
      );
      const timeRow = Array.from(container.querySelectorAll("button")).find((element) =>
        element.textContent?.startsWith("Time"),
      );
      if (!timeRow) throw new Error("Missing time row");
      const label = timeRow.textContent;
      act(() => timeRow.click());
      const picker = mocks.timePicker;
      if (!picker) throw new Error("Missing time picker");
      // Native pickers keep the value's date and set the chosen local hour and minute.
      const picked = new Date(picker.value);
      picked.setHours(2, 30);
      act(() => picker.onValueChange({}, picked));
      expect({
        label,
        pickerTime: [picker.value.getHours(), picker.value.getMinutes()],
        saved: appAtomRegistry.get(scheduledTaskEditorSessionAtom)?.current?.draft.schedule
          .timeOfDay,
      }).toEqual({
        label: `Time${new Date(Date.UTC(2000, 0, 1, 2, 30)).toLocaleTimeString([], {
          hour: "numeric",
          minute: "2-digit",
          timeZone: "UTC",
        })}`,
        pickerTime: [2, 30],
        saved: "02:30",
      });
    } finally {
      vi.useRealTimers();
      if (previousZone === undefined) delete process.env.TZ;
      else process.env.TZ = previousZone;
    }
  });
});
