import { formatMatterError } from "@t3tools/client-runtime/matter/plain-error";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { usePreventRemove } from "@react-navigation/native";
import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import {
  localIsoDate,
  modelLabel,
  parseLocalIsoDate,
  providerLabel,
} from "@t3tools/client-runtime/matter/tasks";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  MATTER_TASK_TITLE_MAX_LENGTH,
  type EnvironmentId,
  type MatterTask,
  type MatterTaskCreateRequest,
  type MatterTaskThreadRef,
  type MatterTaskUpdateRequest,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { StyleSheet, Switch, TextInput, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { useStableCallback } from "../../../../lib/useStableCallback";
import * as Dialog from "../../../../components/ui/Dialog";
import type { EnvironmentPresentation } from "../../../../state/environments";
import { useProjects, useServerConfigs, useThreadShells } from "../../../../state/entities";
import {
  describeMatterTaskError,
  indexThreadsForTasks,
  linkedTaskThread,
  MATTER_TASK_STATUS_OPTIONS,
  matterTaskEntryKey,
  matterTaskPriorityLabel,
  type MatterLinkedThread,
} from "../../tasks/matterTasksList";
import { useStartMatterTask } from "../../tasks/useStartMatterTask";
import { matterTasksActions, useMachineTasks } from "../api/matterTasks";
import { useMatterNavigation, useMatterRoute } from "../navigation/matterRoutes";
import { useOpenChat } from "../navigation/useOpenChat";
import type { MChoice } from "../settings/kit/MSettingsRows";
import { errorHaptic, successHaptic } from "../ui/haptics";
import { MEmptyState } from "../ui/MEmptyState";
import { MRow, MRowTile, MSection, useMatterRowTextEdge } from "../ui/MList";
import { MGroupedScreen } from "../ui/MScreen";
import { MText } from "../ui/MText";
import {
  MatterColors,
  MatterSpace,
  useAccessibilityTextSize,
  useMatterGlyphScale,
  useMatterTint,
  useMatterTintFill,
  type MatterColorName,
} from "../ui/tokens";
import type { MatterTasksStackParamList } from "./routes";
import { MachineNotes } from "./MachineNotes";
import { TaskMenuRow } from "./TaskMenuRow";
import { taskAgentLabel } from "./TaskRow";
import { taskStatusTitle } from "./taskTitles";

const PRIORITIES = ["none", "low", "medium", "high"] as const;

/** The fields a task is drafted with: a new one before it is saved, an existing one as stored. */
type TaskFields = Pick<
  MatterTask,
  | "title"
  | "note"
  | "status"
  | "projectId"
  | "dueDate"
  | "priority"
  | "workspaceMode"
  | "interactionMode"
> & { readonly environmentId: EnvironmentId | null };

type Navigation = ReturnType<typeof useMatterNavigation<MatterTasksStackParamList>>;

/**
 * A task's form sheet, as Reminders' details: title and notes, then status, project, due date and
 * priority, then how an agent works on it. A new task saves with Add; an existing one saves each
 * change as it is made.
 */
export function TaskSheetScreen() {
  const gt = useGT();
  const navigation = useMatterNavigation<MatterTasksStackParamList>();
  const { params } = useMatterRoute<MatterTasksStackParamList, "TaskSheet">();
  const tasks = useMachineTasks();
  if (params.kind === "new") {
    return <NewTaskForm navigation={navigation} environments={tasks.environments} />;
  }
  const key = matterTaskEntryKey(params.environmentId, params.taskId);
  const entry = tasks.entries.find((candidate) => candidate.key === key) ?? null;
  if (entry === null) {
    return (
      <MGroupedScreen>
        <DoneButton navigation={navigation} onDone={() => navigation.goBack()} />
        {tasks.loaded ? (
          <MEmptyState
            symbol="checklist"
            title={gt`Task Not Found`}
            description={gt`It may have been deleted on another device.`}
          />
        ) : null}
      </MGroupedScreen>
    );
  }
  const offline = tasks.sources.find(
    (source) =>
      source.environmentId === entry.environmentId && source.connection.phase !== "connected",
  );
  return (
    <EditTaskForm
      navigation={navigation}
      environmentId={entry.environmentId}
      task={entry.task}
      environments={tasks.environments}
      offlineMachine={offline?.label ?? null}
    />
  );
}

const saveFailed = (title: string, m: ReturnType<typeof useMessages>) => (error: unknown) => {
  errorHaptic();
  Dialog.alert(title, describeMatterTaskError(error, m));
};

function NewTaskForm(props: {
  readonly navigation: Navigation;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
}) {
  const gt = useGT();
  const m = useMessages();
  const { navigation } = props;
  const [draft, setDraft] = useState<TaskFields>(() => ({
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
  const saved = useRef(false);
  const title = draft.title.trim();
  const environmentId = draft.environmentId ?? props.environments[0]?.environmentId ?? null;
  const canAdd = title.length > 0 && environmentId !== null && !saving;
  const dirty = title.length > 0 || draft.note.trim().length > 0;
  const patch = (next: Partial<TaskFields>) => setDraft((current) => ({ ...current, ...next }));

  const add = useStableCallback(() => {
    if (!canAdd || environmentId === null) return;
    setSaving(true);
    const input: MatterTaskCreateRequest = {
      title,
      note: draft.note.trim(),
      status: draft.status,
      projectId: draft.projectId,
      dueDate: draft.dueDate,
      priority: draft.priority,
      workspaceMode: draft.workspaceMode,
      interactionMode: draft.interactionMode,
    };
    matterTasksActions.create(environmentId, input).then(
      () => {
        saved.current = true;
        successHaptic();
        navigation.goBack();
      },
      (error: unknown) => {
        setSaving(false);
        saveFailed(gt`Couldn’t Add the Task`, m)(error);
      },
    );
  });

  // UIKit's keyboard insets misjudge a form sheet's overlap and scroll the title under the header,
  // so the keyboard's height is room at the end instead, to scroll the lower rows into view.
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Cancel and Add are native bar items
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: (): NativeStackHeaderItem[] => [
        { type: "button", label: gt`Cancel`, onPress: () => navigation.goBack() },
      ],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt({ context: "header button, save a new task" })`Add`,
          // A disabled done-style item still reads as enabled in dark, so it stays plain until valid.
          variant: canAdd ? "done" : "plain",
          tintColor: canAdd ? tintFill : undefined,
          disabled: !canAdd,
          onPress: () => add(),
        },
      ],
    });
  }, [navigation, gt, canAdd, add, tintFill]);

  usePreventRemove(dirty, ({ data }) => {
    if (saved.current) {
      navigation.dispatch(data.action);
      return;
    }
    if (saving) return;
    Dialog.confirm({
      title: gt`Discard This Task?`,
      message: gt`What you typed will be lost.`,
      cancelText: gt`Keep Editing`,
      confirmText: gt({ context: "throw away an unsaved task" })`Discard`,
      destructive: true,
      onConfirm: () => navigation.dispatch(data.action),
    });
  });

  return (
    <MGroupedScreen>
      <TitleNoteSection
        autoFocus
        title={draft.title}
        note={draft.note}
        onTitleChange={(value) => patch({ title: value })}
        onNoteChange={(value) => patch({ note: value })}
        onSubmitTitle={() => add()}
      />
      <DetailsSection
        value={{ ...draft, environmentId }}
        environments={props.environments}
        pickEnvironment
        onChange={patch}
      />
      <AgentFieldsSection value={draft} onChange={patch} />
      <View style={{ height: keyboardHeight }} />
    </MGroupedScreen>
  );
}

function EditTaskForm(props: {
  readonly navigation: Navigation;
  readonly environmentId: EnvironmentId;
  readonly task: MatterTask;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  /** The task's machine while it isn't connected: nothing about the task can change then. */
  readonly offlineMachine: string | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const openChat = useOpenChat();
  const { navigation, environmentId, task } = props;
  const readOnly = props.offlineMachine !== null;
  const [title, setTitle] = useState(task.title);
  const [note, setNote] = useState(task.note);
  // What the fields started from: only text the user changed is sent, so closing the sheet
  // never writes back a title or note another device or an agent changed meanwhile.
  const seen = useRef({ title: task.title.trim(), note: task.note.trim() });
  const save = (patch: MatterTaskUpdateRequest) =>
    matterTasksActions
      .update(environmentId, task.id, patch)
      .catch(saveFailed(gt`Couldn’t Save the Task`, m));
  const deleting = useRef(false);
  const commitText = useStableCallback(() => {
    // A deleted task's last edits would land after the delete and fail.
    if (deleting.current || readOnly) return;
    const nextTitle = title.trim();
    const nextNote = note.trim();
    const patch: MatterTaskUpdateRequest = {
      ...(nextTitle.length > 0 && nextTitle !== seen.current.title ? { title: nextTitle } : {}),
      ...(nextNote !== seen.current.note ? { note: nextNote } : {}),
    };
    if (Object.keys(patch).length === 0) return;
    seen.current = { title: nextTitle || seen.current.title, note: nextNote };
    void save(patch);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a swipe down closes the sheet without blurring its fields, so typed text saves as the sheet leaves
  useEffect(
    () => navigation.addListener("beforeRemove", () => commitText()),
    [navigation, commitText],
  );
  const removeNow = useStableCallback(() =>
    matterTasksActions
      .remove(environmentId, task.id)
      .catch(saveFailed(gt`Couldn’t Delete the Task`, m)),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- deleting once the sheet is gone keeps it from showing "Task Not Found" as it slides away
  useEffect(
    () => () => {
      if (deleting.current) void removeNow();
    },
    [removeNow],
  );

  const openThread = (ref: MatterTaskThreadRef) => {
    navigation.goBack();
    openChat({ environmentId: ref.environmentId, threadId: ref.threadId });
  };
  const remove = () =>
    Dialog.confirm({
      title: gt`Delete This Task?`,
      message: task.title,
      confirmText: gt({ context: "verb, delete a task" })`Delete`,
      destructive: true,
      onConfirm: () => {
        deleting.current = true;
        navigation.goBack();
      },
    });

  return (
    <MGroupedScreen keyboard>
      <DoneButton navigation={navigation} onDone={() => navigation.goBack()} />
      {props.offlineMachine !== null ? (
        <MachineNotes
          notes={[
            {
              key: "offline",
              text: gt`${{ machine: props.offlineMachine }} isn’t connected. Connect to it again to change this task.`,
            },
          ]}
        />
      ) : null}
      <TitleNoteSection
        title={title}
        note={note}
        readOnly={readOnly}
        onTitleChange={setTitle}
        onNoteChange={setNote}
        onTitleBlur={() => {
          if (title.trim().length === 0) setTitle(task.title);
          else commitText();
        }}
        onNoteBlur={() => commitText()}
        onSubmitTitle={() => commitText()}
      />
      <AgentSection
        environmentId={environmentId}
        task={task}
        readOnly={readOnly}
        onOpenThread={openThread}
        onStarted={(ref) => {
          successHaptic();
          openThread(ref);
        }}
      />
      <DetailsSection
        value={{ ...task, environmentId }}
        environments={props.environments}
        readOnly={readOnly}
        onChange={(patch) => void save(patch)}
      />
      <AgentFieldsSection value={task} readOnly={readOnly} onChange={(patch) => void save(patch)} />
      {readOnly ? null : (
        <MSection>
          <MRow title={gt`Delete Task`} destructive accessory="none" onPress={remove} />
        </MSection>
      )}
    </MGroupedScreen>
  );
}

function DoneButton(props: { readonly navigation: Navigation; readonly onDone: () => void }) {
  const gt = useGT();
  const { navigation } = props;
  const onDone = useStableCallback(props.onDone);
  const tintFill = useMatterTintFill();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Done is a native bar item, set through the navigator's options
  useLayoutEffect(() => {
    navigation.setOptions({
      unstable_headerLeftItems: () => [],
      unstable_headerRightItems: (): NativeStackHeaderItem[] => [
        {
          type: "button",
          label: gt`Done`,
          variant: "done",
          tintColor: tintFill,
          onPress: () => onDone(),
        },
      ],
    });
  }, [navigation, gt, onDone, tintFill]);
  return null;
}

/** Title and notes in one card, as Reminders' details open. */
function TitleNoteSection(props: {
  readonly title: string;
  readonly note: string;
  readonly autoFocus?: boolean;
  readonly readOnly?: boolean;
  readonly onTitleChange: (value: string) => void;
  readonly onNoteChange: (value: string) => void;
  readonly onTitleBlur?: () => void;
  readonly onNoteBlur?: () => void;
  readonly onSubmitTitle: () => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  // Fixed line metrics would clip the scaled text at accessibility sizes.
  const { fontScale } = useWindowDimensions();
  const editable = props.readOnly !== true;
  return (
    <MSection>
      <TextRow>
        <TextInput
          accessibilityLabel={gt`Title`}
          autoFocus={props.autoFocus}
          multiline
          submitBehavior="blurAndSubmit"
          returnKeyType="done"
          maxLength={MATTER_TASK_TITLE_MAX_LENGTH}
          placeholder={gt`Title`}
          placeholderTextColor={MatterColors.placeholder}
          selectionColor={tint}
          value={props.title}
          onChangeText={props.onTitleChange}
          onBlur={props.onTitleBlur}
          onSubmitEditing={props.onSubmitTitle}
          editable={editable}
          style={[
            styles.input,
            { minHeight: 30 * fontScale },
            editable ? null : { color: MatterColors.secondaryLabel },
          ]}
        />
      </TextRow>
      {editable || props.note !== "" ? (
        <TextRow>
          <TextInput
            accessibilityLabel={gt`Notes`}
            multiline
            placeholder={gt`Notes`}
            placeholderTextColor={MatterColors.placeholder}
            selectionColor={tint}
            value={props.note}
            onChangeText={props.onNoteChange}
            onBlur={props.onNoteBlur}
            textAlignVertical="top"
            editable={editable}
            style={[
              styles.input,
              // Room for a few lines, without pushing the rest of a medium sheet out of view.
              { minHeight: Math.max(88, 44 * fontScale) },
              editable ? null : { color: MatterColors.secondaryLabel },
            ]}
          />
        </TextRow>
      ) : null}
    </MSection>
  );
}

function TextRow(props: { readonly children: React.ReactNode }) {
  const onLayout = useMatterRowTextEdge();
  return (
    <View style={styles.textRow} onLayout={onLayout}>
      {props.children}
    </View>
  );
}

function DetailsSection(props: {
  readonly value: Pick<
    TaskFields,
    "status" | "environmentId" | "projectId" | "dueDate" | "priority"
  >;
  readonly environments: ReadonlyArray<EnvironmentPresentation>;
  /** A new task picks the machine it is saved on; an existing one stays where it is. */
  readonly pickEnvironment?: boolean;
  readonly readOnly?: boolean;
  readonly onChange: (patch: Partial<TaskFields>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const serverConfigs = useServerConfigs();
  const several = props.environments.length > 1;
  const environmentLabel = (environmentId: EnvironmentId) =>
    props.environments.find((environment) => environment.environmentId === environmentId)?.label ??
    "";
  const candidates = projects.filter(
    (project) =>
      (props.pickEnvironment
        ? props.environments.some(
            (environment) => environment.environmentId === project.environmentId,
          )
        : project.environmentId === props.value.environmentId) &&
      // As on the web: the scratch folder and archived projects stay out, unless the task has one.
      (project.id === props.value.projectId ||
        (!project.archivedAt &&
          !isScratchProject(
            project,
            serverConfigs.get(project.environmentId)?.scratchWorkspaceRoot,
          ))),
  );
  const projectKey = (project: Pick<EnvironmentProject, "environmentId" | "id">) =>
    `${project.environmentId}\u0000${project.id}`;
  const selectedProject =
    props.value.projectId === null || props.value.environmentId === null
      ? "none"
      : projectKey({
          environmentId: props.value.environmentId,
          id: props.value.projectId as EnvironmentProject["id"],
        });
  const projectChoices: MChoice<string>[] = [
    { value: "none", label: gt({ context: "no project for a task" })`None` },
    ...candidates.map((project) => ({
      value: projectKey(project),
      label: project.title,
      description:
        several && props.pickEnvironment
          ? environmentLabel(project.environmentId)
          : distinguishingFolder(
              project.workspaceRoot,
              candidates
                .filter((other) => other !== project && other.title === project.title)
                .map((other) => other.workspaceRoot),
            ),
    })),
  ];
  const due = props.value.dueDate === null ? null : parseLocalIsoDate(props.value.dueDate);
  return (
    <MSection iconInset>
      <TaskMenuRow
        disabled={props.readOnly}
        title={gt`Status`}
        icon={{ name: "checklist", tile: MatterColors.blue }}
        // A new task can't start out finished.
        choices={MATTER_TASK_STATUS_OPTIONS.filter(
          (status) => !props.pickEnvironment || status !== "done",
        ).map((status) => ({
          value: status,
          label: taskStatusTitle(status, m),
        }))}
        selected={props.value.status}
        onSelect={(status) => props.onChange({ status })}
      />
      <TaskMenuRow
        disabled={props.readOnly}
        title={gt`Project`}
        icon={{ name: "folder.fill", tile: MatterColors.indigo }}
        choices={projectChoices}
        selected={selectedProject}
        onSelect={(value) => {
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
        <TaskMenuRow
          disabled={props.readOnly}
          title={gt({ context: "the computer a new task is saved on" })`Machine`}
          icon={{ name: "desktopcomputer", tile: MatterColors.gray }}
          choices={props.environments.map((environment) => ({
            value: String(environment.environmentId),
            label: environment.label,
          }))}
          selected={String(props.value.environmentId ?? "")}
          onSelect={(value) => {
            const environment = props.environments.find(
              (candidate) => String(candidate.environmentId) === value,
            );
            if (environment) props.onChange({ environmentId: environment.environmentId });
          }}
        />
      ) : null}
      <DueDateRow
        disabled={props.readOnly}
        due={due}
        onChange={(date) => props.onChange({ dueDate: date === null ? null : localIsoDate(date) })}
      />
      <TaskMenuRow
        disabled={props.readOnly}
        title={gt`Priority`}
        icon={{ name: "exclamationmark", tile: MatterColors.red }}
        choices={PRIORITIES.map((priority) => ({
          value: priority,
          label: matterTaskPriorityLabel(priority, m),
        }))}
        selected={props.value.priority}
        onSelect={(priority) => props.onChange({ priority })}
      />
    </MSection>
  );
}

const DUE_GAP = 12;

/** Reminders' Date row: a switch, and once on, a compact picker under the title's text edge. */
function DueDateRow(props: {
  readonly due: Date | null;
  readonly disabled?: boolean;
  readonly onChange: (date: Date | null) => void;
}) {
  const gt = useGT();
  const tint = useMatterTint();
  const onTextLayout = useMatterRowTextEdge();
  const scale = useMatterGlyphScale();
  // At accessibility sizes the switch goes under the label, as UIKit's stacked cells put it.
  const stack = useAccessibilityTextSize();
  const toggle = (
    <Switch
      accessibilityLabel={gt`Due Date`}
      value={props.due !== null}
      disabled={props.disabled}
      trackColor={{ true: tint, false: undefined }}
      onValueChange={(on) => props.onChange(on ? new Date() : null)}
    />
  );
  return (
    <View
      style={styles.dueRow}
      accessible={props.due === null}
      accessibilityRole={props.due === null ? "switch" : undefined}
      accessibilityLabel={props.due === null ? gt`Due Date` : undefined}
      accessibilityState={
        props.due === null ? { checked: false, disabled: props.disabled === true } : undefined
      }
      accessibilityActions={props.due === null ? [{ name: "activate" }] : undefined}
      onAccessibilityAction={() => {
        if (!props.disabled) props.onChange(new Date());
      }}
    >
      <View style={styles.dueLine}>
        <View style={props.disabled ? styles.dimmed : null}>
          <MRowTile icon={{ name: "calendar", tile: MatterColors.red }} />
        </View>
        <View style={styles.dueText} onLayout={onTextLayout}>
          <MText color={props.disabled ? "secondaryLabel" : "label"}>{gt`Due Date`}</MText>
          {stack ? toggle : null}
        </View>
        {stack ? null : toggle}
      </View>
      {props.due ? (
        <View style={{ paddingLeft: MatterSpace.iconTile * scale + DUE_GAP }}>
          <DateTimePicker
            value={props.due}
            mode="date"
            display="compact"
            accentColor={tint}
            disabled={props.disabled}
            onValueChange={(_, picked) => props.onChange(picked)}
          />
        </View>
      ) : null}
    </View>
  );
}

function AgentFieldsSection(props: {
  readonly value: Pick<MatterTask, "workspaceMode" | "interactionMode">;
  readonly readOnly?: boolean;
  readonly onChange: (
    patch: Partial<Pick<MatterTask, "workspaceMode" | "interactionMode">>,
  ) => void;
}) {
  const gt = useGT();
  return (
    <MSection
      iconInset
      header={gt`When an Agent Starts It`}
      footer={gt`Start runs the task’s title and notes as the prompt in its project.`}
    >
      <TaskMenuRow
        disabled={props.readOnly}
        title={gt({ context: "where an agent works: the project folder or a worktree" })`Workspace`}
        icon={{ name: "arrow.triangle.branch", tile: MatterColors.orange }}
        choices={[
          { value: "local", label: gt({ context: "work in the project's own folder" })`Local` },
          { value: "worktree", label: gt`New Worktree` },
        ]}
        selected={props.value.workspaceMode}
        onSelect={(workspaceMode) => props.onChange({ workspaceMode })}
      />
      <TaskMenuRow
        disabled={props.readOnly}
        title={gt({ context: "an agent's interaction mode" })`Mode`}
        icon={{ name: "list.bullet.indent", tile: MatterColors.green }}
        choices={[
          { value: "default", label: gt({ context: "interaction mode" })`Default` },
          { value: "plan", label: gt({ context: "interaction mode" })`Plan` },
        ]}
        selected={props.value.interactionMode}
        onSelect={(interactionMode) => props.onChange({ interactionMode })}
      />
    </MSection>
  );
}

/** The linked chat's tile takes the colour its state has in the task list. */
const AGENT_TILE: Partial<Record<MatterLinkedThread["state"], MatterColorName>> = {
  needs: "orange",
  plan: "orange",
  failed: "red",
  running: "green",
};

/** Start, or the chat already working on the task, and the chat that filed it. */
function AgentSection(props: {
  readonly environmentId: EnvironmentId;
  readonly task: MatterTask;
  readonly readOnly: boolean;
  readonly onOpenThread: (ref: MatterTaskThreadRef) => void;
  readonly onStarted: (ref: MatterTaskThreadRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const threads = useThreadShells();
  const { task, environmentId } = props;
  const project =
    projects.find(
      (candidate) => candidate.environmentId === environmentId && candidate.id === task.projectId,
    ) ?? null;
  const threadsByKey = indexThreadsForTasks(threads);
  const linked = linkedTaskThread(task, threadsByKey, m);
  const filedRef = task.createdByThreadRef;
  const filedBy =
    filedRef === null
      ? null
      : (threads.find(
          (thread) =>
            String(thread.environmentId) === filedRef.environmentId &&
            String(thread.id) === filedRef.threadId,
        ) ?? null);
  const { choice, start } = useStartMatterTask(task, project);
  const [starting, setStarting] = useState(false);
  // A second tap can land before the spinner renders; one start per tap-through.
  const startingNow = useRef(false);

  const filedRow =
    filedBy && filedRef ? (
      <MRow
        key="filed"
        icon={{ name: "text.bubble.fill", tile: MatterColors.gray }}
        title={gt({ context: "the chat whose agent added a task" })`Filed By`}
        value={filedBy.title}
        onPress={() => props.onOpenThread(filedRef)}
      />
    ) : null;

  if (linked && task.linkedThreadRef) {
    const ref = task.linkedThreadRef;
    return (
      <MSection iconInset header={gt({ context: "the agent chat working on a task" })`Agent`}>
        <MRow
          icon={{
            name: "bubble.left.and.text.bubble.right.fill",
            tile: MatterColors[AGENT_TILE[linked.state] ?? "blue"],
          }}
          title={linked.thread.title}
          subtitle={taskAgentLabel(linked, gt)}
          onPress={() => props.onOpenThread(ref)}
        />
        {filedRow}
      </MSection>
    );
  }
  const blocked = props.readOnly
    ? gt`Connect to the task’s machine to start an agent.`
    : project === null
      ? gt`Pick a project for the agent to work in.`
      : choice === null
        ? gt`No agent is ready. Sign in to a provider on your computer first.`
        : null;
  const run = () => {
    if (startingNow.current) return;
    startingNow.current = true;
    setStarting(true);
    start().then(
      ({ ref, linked: saved }) => {
        startingNow.current = false;
        setStarting(false);
        if (!saved) {
          Dialog.alert(
            gt`The Agent Started`,
            gt`The task couldn’t be linked to its chat, so it won’t show the agent’s progress.`,
          );
        }
        props.onStarted(ref);
      },
      (error: unknown) => {
        startingNow.current = false;
        setStarting(false);
        errorHaptic();
        Dialog.alert(
          gt`Couldn’t Start the Agent`,
          formatMatterError(error, describeMatterTaskError(error, m)),
        );
      },
    );
  };
  return (
    <MSection
      iconInset
      header={gt({ context: "the agent chat working on a task" })`Agent`}
      footer={blocked ?? undefined}
    >
      <MRow
        icon={{ name: "play.fill", tile: blocked ? MatterColors.gray : MatterColors.green }}
        title={gt`Start Agent`}
        // The model only matters once the agent can start; until then the footer says why not.
        subtitle={
          choice && blocked === null
            ? `${providerLabel(choice.provider)} · ${modelLabel(choice.model)}`
            : undefined
        }
        action
        disabled={blocked !== null || starting}
        accessory={starting ? "spinner" : "none"}
        onPress={run}
      />
      {filedRow}
    </MSection>
  );
}

const styles = StyleSheet.create({
  textRow: { paddingHorizontal: 16, paddingVertical: MatterSpace.rowVertical },
  input: {
    padding: 0,
    fontSize: 17,
    letterSpacing: -0.43,
    color: MatterColors.label,
  },
  dueRow: {
    minHeight: MatterSpace.rowMinHeight + 8,
    paddingHorizontal: 16,
    paddingVertical: MatterSpace.rowVertical,
    justifyContent: "center",
    gap: 8,
  },
  dueLine: { flexDirection: "row", alignItems: "center", gap: DUE_GAP },
  dueText: { flex: 1, minWidth: 0, gap: 4, alignItems: "flex-start" },
  // A disabled row's tile fades as MRow's does.
  dimmed: { opacity: 0.45 },
});

/** The nearest folder of a project's path that sets it apart from same-titled projects. */
function distinguishingFolder(path: string, others: readonly string[]): string | undefined {
  if (others.length === 0) return undefined;
  const parts = path.split("/").filter(Boolean);
  const otherParts = others.map((other) => other.split("/").filter(Boolean));
  for (let count = 1; count <= parts.length; count += 1) {
    const suffix = parts.slice(-count).join("/");
    if (otherParts.every((other) => other.slice(-count).join("/") !== suffix))
      return parts[parts.length - count];
  }
  return path;
}
