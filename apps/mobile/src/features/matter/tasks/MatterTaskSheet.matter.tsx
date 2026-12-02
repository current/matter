import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import {
  localIsoDate,
  modelLabel,
  parseLocalIsoDate,
  providerLabel,
} from "@t3tools/client-runtime/matter/tasks";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  MATTER_TASK_TITLE_MAX_LENGTH,
  type EnvironmentId,
  type MatterTask,
  type MatterTaskInteractionMode,
  type MatterTaskPriority,
  type MatterTaskStatus,
  type MatterTaskThreadRef,
  type MatterTaskUpdateRequest,
  type MatterTaskWorkspaceMode,
} from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, TextInput, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Menu } from "../../../components/ui/Menu";
import { Sheet } from "../../../components/ui/Sheet";
import { ThemedSwitch } from "../../../components/ui/ThemedSwitch";
import { m } from "../../../i18n/messages";
import { cn } from "../../../lib/cn";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import type { EnvironmentPresentation } from "../../../state/environments";
import { useProjects, useThreadShells } from "../../../state/entities";
import {
  describeMatterTaskError,
  indexThreadsForTasks,
  linkedTaskThread,
  MATTER_TASK_STATUS_OPTIONS,
  matterTaskPriorityLabel,
  matterTaskStatusLabel,
  type MatterTaskEntry,
} from "./matterTasksList";
import { matterTasksActions } from "./useMatterTasks";
import { useStartMatterTask } from "./useStartMatterTask";

export type MatterTaskSheetTarget =
  | { readonly kind: "new" }
  | { readonly kind: "edit"; readonly key: string };

const PRIORITIES = ["none", "low", "medium", "high"] as const;

/** The fields a new task is drafted with before it is saved. */
interface TaskDraft {
  readonly title: string;
  readonly note: string;
  readonly status: MatterTaskStatus;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: string | null;
  readonly dueDate: string | null;
  readonly priority: MatterTaskPriority;
  readonly workspaceMode: MatterTaskWorkspaceMode;
  readonly interactionMode: MatterTaskInteractionMode;
}

/**
 * A task's form sheet: title and notes, then status, project, due date and priority, then how an
 * agent would work on it. A new task saves with the header's Add; an existing one saves each change
 * as made.
 */
export function MatterTaskSheet(props: {
  readonly target: MatterTaskSheetTarget;
  readonly entries: ReadonlyArray<MatterTaskEntry>;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  readonly onOpenThread: (ref: MatterTaskThreadRef) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { target, onClose } = props;
  const entry =
    target.kind === "edit"
      ? (props.entries.find((candidate) => candidate.key === target.key) ?? null)
      : null;
  const gone = target.kind === "edit" && entry === null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a task deleted on another device or by a failed write's reload leaves nothing to edit
  useEffect(() => {
    if (gone) onClose();
  }, [gone, onClose]);
  if (gone) return null;
  if (entry === null) {
    return <NewTaskSheet environments={props.environments} onClose={props.onClose} />;
  }
  return (
    <Sheet title={gt("Task")} onClose={props.onClose}>
      <EditTaskForm
        entry={entry}
        environments={props.environments}
        onOpenThread={props.onOpenThread}
        onClose={props.onClose}
      />
    </Sheet>
  );
}

function FormScroll(props: { readonly children: React.ReactNode }) {
  return (
    <NativeScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      alwaysBounceVertical
      contentContainerClassName="gap-6 px-5 pb-10 pt-3"
    >
      {props.children}
    </NativeScrollView>
  );
}

const saveFailed = (title: string) => (error: unknown) =>
  Dialog.alert(title, describeMatterTaskError(error, m));

function NewTaskSheet(props: {
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState<TaskDraft>(() => ({
    title: "",
    note: "",
    status: "todo",
    environmentId: props.environments[0]?.environmentId ?? null,
    projectId: null,
    dueDate: null,
    priority: "none",
    workspaceMode: "local",
    interactionMode: "default",
  }));
  const [saving, setSaving] = useState(false);
  const title = draft.title.trim();
  const canAdd = title.length > 0 && draft.environmentId !== null && !saving;
  const add = () => {
    if (!canAdd || draft.environmentId === null) return;
    setSaving(true);
    matterTasksActions
      .create(draft.environmentId, {
        title,
        note: draft.note.trim(),
        status: draft.status,
        projectId: draft.projectId,
        dueDate: draft.dueDate,
        priority: draft.priority,
        workspaceMode: draft.workspaceMode,
        interactionMode: draft.interactionMode,
      })
      .then(props.onClose, (error: unknown) => {
        setSaving(false);
        saveFailed(gt("Could not add the task"))(error);
      });
  };
  return (
    <Sheet
      title={gt("New task")}
      onClose={props.onClose}
      dismissDisabled={saving}
      confirmAction={{
        label: gt("Add", { $context: "header button, save a new task" }),
        disabled: !canAdd,
        onPress: add,
      }}
    >
      <FormScroll>
        <TitleNoteGroup
          autoFocus
          title={draft.title}
          note={draft.note}
          onTitleChange={(value) => setDraft((current) => ({ ...current, title: value }))}
          onNoteChange={(value) => setDraft((current) => ({ ...current, note: value }))}
          onSubmitTitle={add}
        />
        <DetailsGroup
          value={draft}
          environments={props.environments}
          pickEnvironment
          onChange={(patch) => setDraft((current) => ({ ...current, ...patch }))}
        />
        <AgentFieldsGroup
          value={draft}
          onChange={(patch) => setDraft((current) => ({ ...current, ...patch }))}
        />
      </FormScroll>
    </Sheet>
  );
}

function EditTaskForm(props: {
  readonly entry: MatterTaskEntry;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  readonly onOpenThread: (ref: MatterTaskThreadRef) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { task, environmentId } = props.entry;
  const [title, setTitle] = useState(task.title);
  const [note, setNote] = useState(task.note);
  const save = (patch: MatterTaskUpdateRequest) =>
    matterTasksActions
      .update(environmentId, task.id, patch)
      .catch(saveFailed(gt("Could not save the task")));
  const commitTitle = () => {
    const next = title.trim();
    if (next.length === 0) setTitle(task.title);
    else if (next !== task.title) void save({ title: next });
  };
  const commitNote = () => {
    if (note.trim() !== task.note.trim()) void save({ note: note.trim() });
  };
  const remove = () =>
    Dialog.confirm({
      title: gt("Delete this task?"),
      message: task.title,
      confirmText: gt("Delete", { $context: "verb, delete a task" }),
      destructive: true,
      onConfirm: () => {
        props.onClose();
        matterTasksActions
          .remove(environmentId, task.id)
          .catch(saveFailed(gt("Could not delete the task")));
      },
    });
  return (
    <FormScroll>
      <TitleNoteGroup
        title={title}
        note={note}
        onTitleChange={setTitle}
        onNoteChange={setNote}
        onTitleBlur={commitTitle}
        onNoteBlur={commitNote}
        onSubmitTitle={commitTitle}
      />
      <DetailsGroup
        value={{ ...task, environmentId }}
        environments={props.environments}
        onChange={(patch) => void save(patch)}
      />
      <AgentFieldsGroup value={task} onChange={(patch) => void save(patch)} />
      <AgentGroup
        entry={props.entry}
        onOpenThread={(ref) => {
          props.onClose();
          props.onOpenThread(ref);
        }}
      />
      <ListSection>
        <ListActionRow icon="trash" label={gt("Delete task")} tone="danger" onPress={remove} />
      </ListSection>
    </FormScroll>
  );
}

function TitleNoteGroup(props: {
  readonly title: string;
  readonly note: string;
  readonly autoFocus?: boolean;
  readonly onTitleChange: (value: string) => void;
  readonly onNoteChange: (value: string) => void;
  readonly onTitleBlur?: () => void;
  readonly onNoteBlur?: () => void;
  readonly onSubmitTitle: () => void;
}) {
  const gt = useGT();
  return (
    <ListSection>
      <TextInput
        accessibilityLabel={gt("Title")}
        autoFocus={props.autoFocus}
        multiline
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
        maxLength={MATTER_TASK_TITLE_MAX_LENGTH}
        placeholder={gt("Title")}
        placeholderTextColorClassName="accent-foreground-muted"
        value={props.title}
        onChangeText={props.onTitleChange}
        onBlur={props.onTitleBlur}
        onSubmitEditing={props.onSubmitTitle}
        className="min-h-12 px-4 py-3 font-sans text-base text-foreground"
      />
      <View className="ml-4 bg-separator" style={{ height: StyleSheet.hairlineWidth }} />
      <TextInput
        accessibilityLabel={gt("Notes")}
        multiline
        placeholder={gt("Notes")}
        placeholderTextColorClassName="accent-foreground-muted"
        value={props.note}
        onChangeText={props.onNoteChange}
        onBlur={props.onNoteBlur}
        textAlignVertical="top"
        className="min-h-24 px-4 py-3 font-sans text-base text-foreground"
      />
    </ListSection>
  );
}

/** A form row whose value opens a native pop-up menu of choices. */
function PickerRow<Value extends string>(props: {
  readonly label: string;
  readonly icon: React.ComponentProps<typeof SymbolView>["name"];
  readonly value: Value;
  readonly options: ReadonlyArray<{ readonly value: Value; readonly label: string }>;
  readonly onChange: (value: Value) => void;
  readonly separator?: boolean;
}) {
  const gt = useGT();
  const current = props.options.find((option) => option.value === props.value)?.label ?? "";
  const actions: MenuAction[] = props.options.map((option) => ({
    id: option.value,
    title: option.label,
    state: option.value === props.value ? "on" : "off",
  }));
  return (
    <Menu
      title={props.label}
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        const picked = props.options.find((option) => option.value === nativeEvent.event);
        if (picked && picked.value !== props.value) props.onChange(picked.value);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("{label}, {value}", { label: props.label, value: current })}
        accessibilityHint={gt("Shows the choices")}
        className="bg-grouped-card active:opacity-70"
      >
        <FormRowLayout label={props.label} icon={props.icon} separator={props.separator}>
          <Text
            textRole="body"
            className="shrink text-right text-foreground-muted"
            numberOfLines={1}
          >
            {current}
          </Text>
          <SymbolView
            name="chevron.down"
            size={13}
            tintColorClassName="accent-chevron"
            type="monochrome"
            weight="semibold"
          />
        </FormRowLayout>
      </Pressable>
    </Menu>
  );
}

function FormRowLayout(props: {
  readonly label: string;
  readonly icon: React.ComponentProps<typeof SymbolView>["name"];
  readonly separator?: boolean;
  readonly children: React.ReactNode;
}) {
  return (
    // The form hands row taps to the row (persistTaps "handled"), so the row puts the keyboard away.
    <View className="min-h-12 flex-row items-center gap-3 pl-4" onTouchStart={Keyboard.dismiss}>
      <View className="size-6 items-center justify-center">
        <SymbolView
          name={props.icon}
          size={Platform.OS === "android" ? 24 : 20}
          tintColorClassName="accent-icon"
          type="monochrome"
          weight="regular"
        />
      </View>
      <View
        className={cn(
          "min-h-12 min-w-0 flex-1 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3 pr-4",
          props.separator && "border-t border-separator",
        )}
        style={props.separator ? { borderTopWidth: StyleSheet.hairlineWidth } : undefined}
      >
        <Text textRole="body" className="text-foreground">
          {props.label}
        </Text>
        <View className="min-w-0 shrink flex-row items-center gap-2">{props.children}</View>
      </View>
    </View>
  );
}

function DetailsGroup(props: {
  readonly value: Pick<
    TaskDraft,
    "status" | "environmentId" | "projectId" | "dueDate" | "priority"
  >;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  /** A new task picks the server it is saved on; an existing one stays where it is. */
  readonly pickEnvironment?: boolean;
  readonly onChange: (patch: Partial<TaskDraft>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const several = props.environments.length > 1;
  const environmentLabel = (environmentId: EnvironmentId) =>
    props.environments.find((environment) => environment.environmentId === environmentId)?.label ??
    "";
  const candidates = projects.filter((project) =>
    props.pickEnvironment
      ? props.environments.some(
          (environment) => environment.environmentId === project.environmentId,
        )
      : project.environmentId === props.value.environmentId,
  );
  const projectKey = (project: Pick<EnvironmentProject, "environmentId" | "id">) =>
    `${project.environmentId}\u0000${project.id}`;
  const selectedProject =
    props.value.projectId === null
      ? "none"
      : projectKey({
          environmentId: props.value.environmentId as EnvironmentId,
          id: props.value.projectId as EnvironmentProject["id"],
        });
  const due = props.value.dueDate === null ? null : parseLocalIsoDate(props.value.dueDate);
  return (
    <ListSection>
      <PickerRow
        label={gt("Status")}
        icon="checklist"
        value={props.value.status}
        options={MATTER_TASK_STATUS_OPTIONS.map((status) => ({
          value: status,
          label: matterTaskStatusLabel(status, m),
        }))}
        onChange={(status) => props.onChange({ status })}
      />
      <PickerRow
        label={gt("Project")}
        icon="folder"
        separator
        value={selectedProject}
        options={[
          { value: "none", label: gt("None", { $context: "no project for a task" }) },
          ...candidates.map((project) => ({
            value: projectKey(project),
            label:
              several && props.pickEnvironment
                ? `${project.title} · ${environmentLabel(project.environmentId)}`
                : project.title,
          })),
        ]}
        onChange={(value) => {
          if (value === "none") return props.onChange({ projectId: null });
          const project = candidates.find((candidate) => projectKey(candidate) === value);
          if (!project) return;
          props.onChange({
            projectId: project.id,
            ...(props.pickEnvironment ? { environmentId: project.environmentId } : {}),
          });
        }}
      />
      {props.pickEnvironment && several && props.value.projectId === null ? (
        <PickerRow
          label={gt("Saved on", { $context: "the computer a new task is saved on" })}
          icon="desktopcomputer"
          separator
          value={String(props.value.environmentId ?? "")}
          options={props.environments.map((environment) => ({
            value: String(environment.environmentId),
            label: environment.label,
          }))}
          onChange={(value) => {
            const environment = props.environments.find(
              (candidate) => String(candidate.environmentId) === value,
            );
            if (environment) props.onChange({ environmentId: environment.environmentId });
          }}
        />
      ) : null}
      <FormRowLayout label={gt("Due date")} icon="calendar.badge.clock" separator>
        <ThemedSwitch
          accessibilityLabel={gt("Due date")}
          value={props.value.dueDate !== null}
          onValueChange={(on) => props.onChange({ dueDate: on ? localIsoDate(new Date()) : null })}
          // The switch is taller than a line of text; it overlaps the row's padding instead of growing the row.
          style={{ marginVertical: -4 }}
        />
      </FormRowLayout>
      {due === null ? null : (
        <View className="flex-row items-center justify-end px-4 pb-3">
          <DateTimePicker
            value={due}
            mode="date"
            display={Platform.OS === "ios" ? "compact" : "default"}
            onValueChange={(_, picked) => props.onChange({ dueDate: localIsoDate(picked) })}
          />
        </View>
      )}
      <PickerRow
        label={gt("Priority")}
        icon="exclamationmark.circle"
        separator
        value={props.value.priority}
        options={PRIORITIES.map((priority) => ({
          value: priority,
          label: matterTaskPriorityLabel(priority, m),
        }))}
        onChange={(priority) => props.onChange({ priority })}
      />
    </ListSection>
  );
}

function AgentFieldsGroup(props: {
  readonly value: Pick<MatterTask, "workspaceMode" | "interactionMode">;
  readonly onChange: (
    patch: Partial<Pick<MatterTask, "workspaceMode" | "interactionMode">>,
  ) => void;
}) {
  const gt = useGT();
  return (
    <ListSection
      title={gt("When an agent starts it")}
      footer={gt("Start runs the task's title and notes as the prompt in its project.")}
    >
      <PickerRow
        label={gt("Workspace", {
          $context: "where an agent works: the project folder or a worktree",
        })}
        icon="arrow.triangle.branch"
        value={props.value.workspaceMode}
        options={[
          { value: "local", label: gt("Local", { $context: "work in the project's own folder" }) },
          { value: "worktree", label: gt("New worktree") },
        ]}
        onChange={(workspaceMode) => props.onChange({ workspaceMode })}
      />
      <PickerRow
        label={gt("Mode", { $context: "an agent's interaction mode" })}
        icon="list.number"
        separator
        value={props.value.interactionMode}
        options={[
          { value: "default", label: gt("Default", { $context: "interaction mode" }) },
          { value: "plan", label: gt("Plan", { $context: "interaction mode" }) },
        ]}
        onChange={(interactionMode) => props.onChange({ interactionMode })}
      />
    </ListSection>
  );
}

/** Start, or the thread already working on the task. */
function AgentGroup(props: {
  readonly entry: MatterTaskEntry;
  readonly onOpenThread: (ref: MatterTaskThreadRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const threads = useThreadShells();
  const { task, environmentId } = props.entry;
  const project =
    projects.find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === task.projectId,
    ) ?? null;
  const linked = linkedTaskThread(task, indexThreadsForTasks(threads), m);
  const { choice, start } = useStartMatterTask(task, project);
  const [starting, setStarting] = useState(false);
  if (linked) {
    return (
      <ListSection title={gt("Agent", { $context: "the agent thread working on a task" })}>
        <ListRow
          icon="text.bubble"
          label={linked.thread.title}
          description={linked.label}
          onPress={() => {
            if (task.linkedThreadRef) props.onOpenThread(task.linkedThreadRef);
          }}
        />
      </ListSection>
    );
  }
  const blocked =
    project === null
      ? gt("Pick a project for the agent to work in.")
      : choice === null
        ? gt("No agent is ready. Sign in to a provider on your computer first.")
        : null;
  const run = () => {
    setStarting(true);
    start().then(
      ({ ref, linked: saved }) => {
        setStarting(false);
        if (!saved) {
          Dialog.alert(
            gt("The agent started"),
            gt("The task couldn't be linked to its thread, so it won't show the agent's progress."),
          );
        }
        props.onOpenThread(ref);
      },
      (error: unknown) => {
        setStarting(false);
        Dialog.alert(
          gt("Could not start the agent"),
          error instanceof Error ? error.message : describeMatterTaskError(error, m),
        );
      },
    );
  };
  return (
    <ListSection
      title={gt("Agent", { $context: "the agent thread working on a task" })}
      footer={blocked ?? undefined}
    >
      <ListActionRow
        icon="play"
        label={gt("Start agent")}
        description={
          choice ? `${providerLabel(choice.provider)} · ${modelLabel(choice.model)}` : undefined
        }
        disabled={blocked !== null}
        loading={starting}
        onPress={run}
      />
    </ListSection>
  );
}
