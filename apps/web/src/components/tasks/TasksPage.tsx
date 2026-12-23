/* oxlint-disable shadcn/no-unknown-classes -- the `mtk-*` classes come from the fork stylesheet matter/tasks.css, which loads outside Tailwind. */
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  MATTER_TASK_STATUSES,
  MATTER_TASK_TITLE_MAX_LENGTH,
  type MatterTask,
  type MatterTaskCreateRequest,
  type MatterTaskStatus,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CheckIcon, PlusIcon } from "lucide-react";
import {
  Fragment,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";

import { formatMatterApiError } from "../../addons/matterApi";
import { environmentCatalog } from "../../connection/catalog";
import {
  attachPresenceMotion,
  useMatterPresence,
  type MatterPresencePhase,
} from "../../lib/matterPresence";
import { usePrimaryEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { MatterLiveText } from "../matter/MatterLiveText";
import { MatterInsetPage } from "../MatterInsetPage";
import { Button } from "../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { toastManager } from "../ui/toast";
import { WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import {
  awaitingTaskIds,
  describeTaskDueDate,
  groupTasksByStatus,
  isTaskOverdue,
  listViewTasks,
  openTaskCount,
  planTaskMove,
  splitAwaitingTasks,
} from "./matterTasks.logic";
import {
  createMatterTasksActions,
  type MatterTasksActions,
  useMatterTasks,
} from "./matterTasksStore";
import { TaskInspector, usePriorityLabel } from "./TaskInspector";
import { useTaskStatusLabel } from "./TaskStatusLabel";
import { TaskThreadChip, useOpenTaskThread } from "./TaskThreadChip";

type TasksView = "list" | "kanban";
const VIEW_STORAGE_KEY = "mattr:tasks:view:v1";

function readView(): TasksView {
  try {
    return window.localStorage.getItem(VIEW_STORAGE_KEY) === "kanban" ? "kanban" : "list";
  } catch {
    return "list";
  }
}

function writeView(view: TasksView) {
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // Storage can be unavailable (private mode); the view just resets next time.
  }
}

export function TasksPage() {
  const gt = useGT();
  const { config, tasks, loaded, error } = useMatterTasks();
  const environmentId = usePrimaryEnvironmentId();
  const primaryEnvironment = usePrimaryEnvironment();
  const retryNow = useAtomCommand(environmentCatalog.retryNow);
  const projects = useProjects().filter(
    (project) =>
      project.environmentId === environmentId && !project.isScratch && !project.archivedAt,
  );
  const [view, setView] = useState<TasksView>(readView);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  const actions = config ? createMatterTasksActions(config) : null;
  const selected = tasks.find((task) => task.id === selectedId) ?? null;
  const remaining = openTaskCount(tasks);
  const awaitingIds = awaitingTaskIds(tasks, useQuietThreadShells());
  const inspectorPresence = useMatterPresence(
    selected && actions && environmentId ? [selected] : [],
    (task) => task.id,
  );

  const changeView = (next: TasksView) => {
    setView(next);
    writeView(next);
  };

  const selectAndHandOff = (task: MatterTask) => {
    flushSync(() => setSelectedId(task.id));
    startRef.current?.focus();
  };

  return (
    <MatterInsetPage
      label={gt`Tasks`}
      breadcrumb={
        <WorkspaceBreadcrumbText className="mtk-crumb">
          {gt`Tasks`}
          {loaded ? (
            <MatterLiveText className="mtk-crumb-count" text={gt`${{ count: remaining }} to do`} />
          ) : null}
        </WorkspaceBreadcrumbText>
      }
      actions={
        <div className="mk-seg" role="radiogroup" aria-label={gt`Tasks view`}>
          <button
            type="button"
            role="radio"
            aria-checked={view === "list"}
            onClick={() => changeView("list")}
          >
            {gt({ context: "tasks view" })`List`}
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={view === "kanban"}
            onClick={() => changeView("kanban")}
          >
            {gt({ context: "tasks board view" })`Kanban`}
          </button>
        </div>
      }
    >
      <div
        className="mtk"
        data-view={view}
        data-inspector={selected ? "open" : undefined}
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            selected &&
            !event.defaultPrevented &&
            event.currentTarget.contains(event.target as Node)
          ) {
            event.preventDefault();
            setSelectedId(null);
          }
        }}
      >
        {!actions ? (
          primaryEnvironment?.connection.phase === "connecting" ? (
            <Empty className="flex-1">
              <EmptyHeader>
                <EmptyTitle>{gt`Connecting…`}</EmptyTitle>
                <EmptyDescription>{primaryEnvironment.label}</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <Empty className="flex-1">
              <EmptyHeader>
                <EmptyTitle>
                  {primaryEnvironment
                    ? gt`${{ label: primaryEnvironment.label }} is offline`
                    : gt`No computer connected`}
                </EmptyTitle>
                <EmptyDescription>
                  {primaryEnvironment
                    ? gt`It may be asleep. Your tasks are safe there.`
                    : gt`Connect a computer to view and edit your tasks.`}
                </EmptyDescription>
              </EmptyHeader>
              {primaryEnvironment ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void retryNow(primaryEnvironment.environmentId)}
                >
                  {gt`Try again`}
                </Button>
              ) : (
                <Button size="sm" variant="outline" render={<Link to="/settings/connections" />}>
                  {gt`Open Machines`}
                </Button>
              )}
            </Empty>
          )
        ) : !loaded && error ? (
          <Empty className="flex-1">
            <EmptyHeader>
              <EmptyTitle>{gt`Couldn't load tasks`}</EmptyTitle>
              <EmptyDescription>{error}</EmptyDescription>
            </EmptyHeader>
            <Button size="sm" variant="outline" onClick={() => void actions.reload()}>
              {gt`Retry`}
            </Button>
          </Empty>
        ) : view === "list" ? (
          <TaskListView
            tasks={tasks}
            awaitingIds={awaitingIds}
            loaded={loaded}
            error={error}
            remaining={remaining}
            projects={projects}
            actions={actions}
            selectedId={selected?.id ?? null}
            onSelect={setSelectedId}
            onHandOff={selectAndHandOff}
          />
        ) : (
          <TaskBoardView
            tasks={tasks}
            awaitingIds={awaitingIds}
            loaded={loaded}
            error={error}
            projects={projects}
            actions={actions}
            selectedId={selected?.id ?? null}
            onSelect={setSelectedId}
            onHandOff={selectAndHandOff}
          />
        )}
        {actions && environmentId
          ? inspectorPresence.entries.map((entry) => (
              <TaskInspector
                key={entry.key}
                environmentId={environmentId}
                task={entry.item}
                projects={projects}
                actions={actions}
                presence={entry.phase}
                onPresenceEnd={(phase) =>
                  phase === "exit"
                    ? inspectorPresence.exited(entry.key)
                    : inspectorPresence.entered(entry.key)
                }
                onClose={() => setSelectedId(null)}
                startRef={startRef}
              />
            ))
          : null}
      </div>
    </MatterInsetPage>
  );
}

function useCreateTask(actions: MatterTasksActions) {
  const gt = useGT();
  return async (input: MatterTaskCreateRequest) => {
    try {
      return await actions.create(input);
    } catch (error) {
      toastManager.add({
        type: "error",
        title: gt`Could not add the task`,
        description: formatMatterApiError(error),
      });
      return null;
    }
  };
}

function TaskListView({
  tasks,
  awaitingIds,
  loaded,
  error,
  remaining,
  projects,
  actions,
  selectedId,
  onSelect,
  onHandOff,
}: {
  readonly tasks: ReadonlyArray<MatterTask>;
  readonly awaitingIds: ReadonlySet<string>;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly remaining: number;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onHandOff: (task: MatterTask) => void;
}) {
  const gt = useGT();
  const [showCompleted, setShowCompleted] = useState(false);
  const { open, completed, completedCount } = listViewTasks(tasks, showCompleted);
  const { awaiting, rest } = splitAwaitingTasks(open, awaitingIds);
  return (
    <div className="mtk-scroll">
      <div className="mtk-list">
        <header className="mtk-list-head">
          <h1>{gt`Tasks`}</h1>
          <p className="mtk-sub">
            <MatterLiveText
              className="mtk-sub-text"
              text={
                !loaded
                  ? gt`Loading…`
                  : awaiting.length > 0
                    ? gt`${{ count: remaining }} to do · ${{ awaiting: awaiting.length }} awaiting you`
                    : gt`${{ count: remaining }} to do`
              }
              live={!loaded}
            />
            {completedCount > 0 ? (
              <button
                type="button"
                className="mtk-link"
                aria-pressed={showCompleted}
                onClick={() => setShowCompleted((shown) => !shown)}
              >
                {showCompleted
                  ? gt`Hide completed`
                  : gt`Show completed (${{ count: completedCount }})`}
              </button>
            ) : null}
          </p>
          {error ? (
            <div className="mtk-error flex items-center gap-2" role="alert">
              <span>{gt`Tasks could not load: ${{ error }}`}</span>
              <Button size="xs" variant="outline" onClick={() => void actions.reload()}>
                {gt`Retry`}
              </Button>
            </div>
          ) : null}
        </header>
        <TaskListSections
          key={loaded ? "loaded" : "loading"}
          awaiting={awaiting}
          rest={rest}
          completed={completed}
          projects={projects}
          actions={actions}
          selectedId={selectedId}
          onSelect={onSelect}
          onHandOff={onHandOff}
        />
      </div>
    </div>
  );
}

/** Latches a section's entrance so an interrupted leave never replays an open from zero. */
function useFreshSectionEnter(shown: boolean, allEntering: boolean): boolean {
  const [latch, setLatch] = useState({ shown, fresh: false });
  let fresh = latch.fresh;
  if (latch.shown !== shown) {
    fresh = shown;
    setLatch({ shown, fresh });
  } else if (latch.fresh && !allEntering) {
    fresh = false;
    setLatch({ shown, fresh });
  }
  return fresh && allEntering;
}

function TaskListSections({
  awaiting,
  rest,
  completed,
  projects,
  actions,
  selectedId,
  onSelect,
  onHandOff,
}: {
  readonly awaiting: ReadonlyArray<MatterTask>;
  readonly rest: ReadonlyArray<MatterTask>;
  readonly completed: ReadonlyArray<MatterTask>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onHandOff: (task: MatterTask) => void;
}) {
  const gt = useGT();
  const awaitingPresence = useMatterPresence(awaiting, (task) => task.id);
  const restPresence = useMatterPresence(rest, (task) => task.id);
  const completedPresence = useMatterPresence(completed, (task) => task.id);
  const [keptAwaitingCount, setKeptAwaitingCount] = useState(awaiting.length);
  if (awaiting.length > 0 && awaiting.length !== keptAwaitingCount) {
    setKeptAwaitingCount(awaiting.length);
  }
  const [keptRestCount, setKeptRestCount] = useState(rest.length);
  if (rest.length > 0 && rest.length !== keptRestCount) {
    setKeptRestCount(rest.length);
  }
  const awaitingCount = awaiting.length > 0 ? awaiting.length : keptAwaitingCount;
  const openCount = rest.length > 0 ? rest.length : keptRestCount;
  const awaitingShown = awaitingPresence.entries.length > 0;
  const restShown = restPresence.entries.length > 0;
  const awaitingLeaving = awaitingShown && awaiting.length === 0;
  const restLeaving = restShown && rest.length === 0;
  const allAwaitingEntering =
    awaitingShown &&
    awaiting.length > 0 &&
    awaitingPresence.entries.every((entry) => entry.phase === "enter");
  const allRestEntering =
    restShown && rest.length > 0 && restPresence.entries.every((entry) => entry.phase === "enter");
  const awaitingEntering = useFreshSectionEnter(awaitingShown, allAwaitingEntering);
  const [openVisible, setOpenVisible] = useState(awaiting.length > 0 && rest.length > 0);
  const canShowOpen = awaitingShown && restShown;
  const wantOpen = awaiting.length > 0 && rest.length > 0;
  let showOpen = openVisible;
  if (!canShowOpen && openVisible) {
    showOpen = false;
    setOpenVisible(false);
  } else if (wantOpen && !openVisible) {
    showOpen = true;
    setOpenVisible(true);
  }
  const openLeaving = awaitingLeaving || restLeaving;
  const openEntering = useFreshSectionEnter(
    showOpen,
    !openLeaving && (awaitingEntering || allRestEntering),
  );
  return (
    <>
      {awaitingShown ? (
        <section
          className="mtk-awaiting"
          data-entering={awaitingEntering ? "" : undefined}
          data-leaving={awaitingLeaving ? "" : undefined}
        >
          <h2 className="mtk-section-head">
            {gt`Awaiting you`}
            <span className="mtk-section-count">{awaitingCount}</span>
          </h2>
          <ul className="mtk-rows" aria-label={gt`Awaiting you`}>
            {awaitingPresence.entries.map((entry) => (
              <TaskRow
                key={entry.key}
                task={entry.item}
                projects={projects}
                actions={actions}
                selected={entry.key === selectedId}
                presence={entry.phase}
                onPresenceEnd={(phase) =>
                  phase === "exit"
                    ? awaitingPresence.exited(entry.key)
                    : awaitingPresence.entered(entry.key)
                }
                onSelect={onSelect}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {showOpen ? (
        <h2
          className="mtk-section-head"
          data-tone="muted"
          data-entering={openEntering ? "" : undefined}
          data-leaving={openLeaving ? "" : undefined}
        >
          {gt({ context: "tasks that are not done yet" })`Open`}
          <span className="mtk-section-count">{openCount}</span>
        </h2>
      ) : null}
      <ul className="mtk-rows" aria-label={gt`To do`}>
        {restPresence.entries.map((entry) => (
          <TaskRow
            key={entry.key}
            task={entry.item}
            projects={projects}
            actions={actions}
            selected={entry.key === selectedId}
            presence={entry.phase}
            onPresenceEnd={(phase) =>
              phase === "exit" ? restPresence.exited(entry.key) : restPresence.entered(entry.key)
            }
            onSelect={onSelect}
          />
        ))}
      </ul>
      <TaskQuickAdd
        actions={actions}
        status="todo"
        placeholder={gt`Add a task, or press Tab to hand it to an agent`}
        onHandOff={onHandOff}
      />
      {completedPresence.entries.length > 0 ? (
        <ul className="mtk-rows mtk-rows-done" aria-label={gt`Completed`}>
          {completedPresence.entries.map((entry) => (
            <TaskRow
              key={entry.key}
              task={entry.item}
              projects={projects}
              actions={actions}
              selected={entry.key === selectedId}
              presence={entry.phase}
              onPresenceEnd={(phase) =>
                phase === "exit"
                  ? completedPresence.exited(entry.key)
                  : completedPresence.entered(entry.key)
              }
              onSelect={onSelect}
            />
          ))}
        </ul>
      ) : null}
    </>
  );
}

function TaskCheck({
  task,
  actions,
}: {
  readonly task: MatterTask;
  readonly actions: MatterTasksActions;
}) {
  const gt = useGT();
  const done = task.status === "done";
  return (
    <button
      type="button"
      className="mtk-check"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? gt`Mark as not done` : gt`Mark as done`}
      onClick={(event) => {
        event.stopPropagation();
        void actions.update(task.id, { status: done ? "todo" : "done" }).catch((error: unknown) =>
          toastManager.add({
            type: "error",
            title: gt`Could not save the task`,
            description: formatMatterApiError(error),
          }),
        );
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {done ? <CheckIcon aria-hidden /> : null}
    </button>
  );
}

function TaskMeta({
  task,
  projects,
  leaving = false,
}: {
  readonly task: MatterTask;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly leaving?: boolean;
}) {
  const gt = useGT();
  const priorityLabel = usePriorityLabel();
  const project = projects.find((candidate) => candidate.id === task.projectId);
  const [today] = useState(() => new Date());
  const due = task.dueDate ? describeTaskDueDate(task.dueDate, today) : null;
  const dueLabel =
    due === null
      ? null
      : due.relativeDays === 0
        ? gt`Today`
        : due.relativeDays === 1
          ? gt`Tomorrow`
          : due.relativeDays === -1
            ? gt`Yesterday`
            : due.label;
  return (
    <span className="mtk-meta">
      {task.priority !== "none" ? (
        <span
          className="mtk-priority"
          data-priority={task.priority}
          aria-label={gt`Priority: ${{ priority: priorityLabel(task.priority) }}`}
        >
          {task.priority === "high" ? "!!!" : task.priority === "medium" ? "!!" : "!"}
        </span>
      ) : null}
      {dueLabel ? (
        <span className="mtk-chip" data-overdue={isTaskOverdue(task, today) ? "" : undefined}>
          {dueLabel}
        </span>
      ) : null}
      {project ? <span className="mtk-chip">{project.title}</span> : null}
      {task.linkedThreadRef ? (
        <TaskThreadChip threadRef={task.linkedThreadRef} leaving={leaving} />
      ) : null}
    </span>
  );
}

function TaskRow({
  task,
  projects,
  actions,
  selected,
  presence,
  onPresenceEnd,
  onSelect,
}: {
  readonly task: MatterTask;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly selected: boolean;
  readonly presence: MatterPresencePhase;
  readonly onPresenceEnd: (phase: "enter" | "exit") => void;
  readonly onSelect: (id: string | null) => void;
}) {
  const leaving = presence === "exit";
  const [kept, setKept] = useState(task);
  if (!leaving && kept !== task) setKept(task);
  const shown = leaving ? kept : task;
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          presence === "enter" ? "open" : leaving ? "close" : null,
          presence === "enter" ? "mtk-row-open" : "mtk-row-close",
          presence === "enter" || leaving ? () => onPresenceEnd(presence) : undefined,
          { endName: presence === "enter" ? "mtk-enter-done" : "mtk-row-close" },
        )
      }
      className="mtk-row"
      data-selected={selected && !leaving ? "" : undefined}
      data-done={shown.status === "done" ? "" : undefined}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (presence === "enter" && event.animationName === "mtk-enter-done") {
          onPresenceEnd("enter");
        } else if (presence === "exit" && event.animationName === "mtk-row-close") {
          onPresenceEnd("exit");
        }
      }}
    >
      <TaskCheck task={shown} actions={actions} />
      <button
        type="button"
        className="mtk-row-main"
        aria-pressed={selected}
        onClick={() => onSelect(selected ? null : shown.id)}
      >
        <span className="mtk-row-title">{shown.title}</span>
      </button>
      <TaskMeta task={shown} projects={projects} leaving={leaving} />
    </li>
  );
}

function TaskQuickAdd({
  actions,
  status,
  placeholder,
  onHandOff,
  autoFocus = false,
  onDismiss,
}: {
  readonly actions: MatterTasksActions;
  readonly status: MatterTaskStatus;
  readonly placeholder: string;
  readonly onHandOff: (task: MatterTask) => void;
  readonly autoFocus?: boolean;
  readonly onDismiss?: () => void;
}) {
  const gt = useGT();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const createTask = useCreateTask(actions);
  const submit = async (handOff: boolean) => {
    const trimmed = title.trim();
    if (trimmed.length === 0 || busy) return;
    setBusy(true);
    const task = await createTask({ title: trimmed, status });
    setBusy(false);
    if (!task) return;
    setTitle("");
    if (handOff) onHandOff(task);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void submit(false);
    } else if (event.key === "Tab" && !event.shiftKey && title.trim().length > 0) {
      event.preventDefault();
      void submit(true);
    } else if (event.key === "Escape" && onDismiss) {
      event.preventDefault();
      onDismiss();
    }
  };
  return (
    <div className="mtk-add">
      <span className="mtk-add-ring" aria-hidden />
      <input
        className="mtk-add-input"
        aria-label={gt`New task`}
        placeholder={placeholder}
        value={title}
        maxLength={MATTER_TASK_TITLE_MAX_LENGTH}
        autoFocus={autoFocus}
        aria-busy={busy}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => {
          if (onDismiss && title.trim().length === 0) onDismiss();
        }}
      />
    </div>
  );
}

interface DropTarget {
  readonly status: MatterTaskStatus;
  readonly beforeId: string | null;
}

function TaskBoardView({
  tasks,
  awaitingIds,
  loaded,
  error,
  projects,
  actions,
  selectedId,
  onSelect,
  onHandOff,
}: {
  readonly tasks: ReadonlyArray<MatterTask>;
  readonly awaitingIds: ReadonlySet<string>;
  readonly loaded: boolean;
  readonly error: string | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onHandOff: (task: MatterTask) => void;
}) {
  const gt = useGT();
  return (
    <>
      {error ? (
        <div className="mtk-error flex items-center gap-2 px-6 pt-3" role="alert">
          <span>{gt`Tasks could not load: ${{ error }}`}</span>
          <Button size="xs" variant="outline" onClick={() => void actions.reload()}>
            {gt`Retry`}
          </Button>
        </div>
      ) : null}
      <TaskBoardColumns
        key={loaded ? "loaded" : "loading"}
        tasks={tasks}
        awaitingIds={awaitingIds}
        projects={projects}
        actions={actions}
        selectedId={selectedId}
        onSelect={onSelect}
        onHandOff={onHandOff}
      />
    </>
  );
}

function TaskBoardColumns({
  tasks,
  awaitingIds,
  projects,
  actions,
  selectedId,
  onSelect,
  onHandOff,
}: {
  readonly tasks: ReadonlyArray<MatterTask>;
  readonly awaitingIds: ReadonlySet<string>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onHandOff: (task: MatterTask) => void;
}) {
  const gt = useGT();
  const statusLabel = useTaskStatusLabel();
  const { awaiting, rest } = splitAwaitingTasks(tasks, awaitingIds);
  const columns = groupTasksByStatus(rest);
  const awaitingColumnPresence = useMatterPresence(
    awaiting.length > 0 ? ["awaiting"] : [],
    (key) => key,
  );
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [addingTo, setAddingTo] = useState<MatterTaskStatus | null>(null);

  const move = (taskId: string, status: MatterTaskStatus, beforeId: string | null) => {
    const planned = planTaskMove(tasks, taskId, status, beforeId);
    if (!planned) return;
    void actions.move([planned]).catch((error: unknown) =>
      toastManager.add({
        type: "error",
        title: gt`Could not move the task`,
        description: formatMatterApiError(error),
      }),
    );
  };

  const targetFromPointer = (
    event: DragEvent<HTMLElement>,
    status: MatterTaskStatus,
  ): DropTarget => {
    const cards = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-task-id]")].filter(
      (card) => card.dataset.taskId !== dragId,
    );
    const before = cards.find((card) => {
      const rect = card.getBoundingClientRect();
      return event.clientY < rect.top + rect.height / 2;
    });
    return { status, beforeId: before?.dataset.taskId ?? null };
  };

  const moveByKeyboard = (event: KeyboardEvent<HTMLElement>, task: MatterTask) => {
    if (!event.altKey) return;
    const column = columns[task.status];
    const index = column.findIndex((candidate) => candidate.id === task.id);
    const statusIndex = MATTER_TASK_STATUSES.indexOf(task.status);
    let target: DropTarget | null = null;
    if (event.key === "ArrowUp" && index > 0) {
      target = { status: task.status, beforeId: column[index - 1]?.id ?? null };
    } else if (event.key === "ArrowDown" && index < column.length - 1) {
      target = { status: task.status, beforeId: column[index + 2]?.id ?? null };
    } else if (event.key === "ArrowLeft" && statusIndex > 0) {
      target = { status: MATTER_TASK_STATUSES[statusIndex - 1] ?? task.status, beforeId: null };
    } else if (event.key === "ArrowRight" && statusIndex < MATTER_TASK_STATUSES.length - 1) {
      target = { status: MATTER_TASK_STATUSES[statusIndex + 1] ?? task.status, beforeId: null };
    }
    if (!target) return;
    event.preventDefault();
    move(task.id, target.status, target.beforeId);
    // A move to another column remounts the card, so focus would drop to <body>.
    const board = event.currentTarget.closest<HTMLElement>(".mtk-board");
    requestAnimationFrame(() => {
      board
        ?.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(task.id)}"] .mtk-card-title`)
        ?.focus();
    });
  };

  return (
    <div className="mtk-board" aria-label={gt`Task board`}>
      {MATTER_TASK_STATUSES.map((status) => {
        const column = columns[status];
        const isTarget = dragId !== null && dropTarget?.status === status;
        return (
          <Fragment key={status}>
            <section
              className="mtk-column"
              data-status={status}
              data-drop-target={isTarget ? "" : undefined}
              aria-label={statusLabel(status)}
              onDragOver={(event) => {
                if (dragId === null) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                const next = targetFromPointer(event, status);
                if (next.status !== dropTarget?.status || next.beforeId !== dropTarget.beforeId) {
                  setDropTarget(next);
                }
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDropTarget((current) => (current?.status === status ? null : current));
                }
              }}
              onDrop={(event) => {
                event.preventDefault();
                const id = dragId ?? event.dataTransfer.getData("text/plain");
                const target = targetFromPointer(event, status);
                setDragId(null);
                setDropTarget(null);
                if (id) move(id, target.status, target.beforeId);
              }}
            >
              <header className="mtk-column-head">
                <span className="mtk-column-dot" aria-hidden />
                <h2>{statusLabel(status)}</h2>
                <span className="mtk-count">{column.length}</span>
              </header>
              <TaskBoardCardList
                tasks={column}
                isTarget={isTarget}
                dropBeforeId={dropTarget?.beforeId ?? null}
                projects={projects}
                actions={actions}
                selectedId={selectedId}
                dragId={dragId}
                onSelect={onSelect}
                onKeyDown={moveByKeyboard}
                onDragStart={(event, task) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", task.id);
                  setDragId(task.id);
                }}
                onDragEnd={() => {
                  setDragId(null);
                  setDropTarget(null);
                }}
              />
              {addingTo === status ? (
                <TaskQuickAdd
                  actions={actions}
                  status={status}
                  placeholder={gt`Task title`}
                  onHandOff={onHandOff}
                  autoFocus
                  onDismiss={() => setAddingTo(null)}
                />
              ) : (
                <button
                  type="button"
                  className="mtk-column-add"
                  onClick={() => setAddingTo(status)}
                >
                  <PlusIcon aria-hidden />
                  {gt`Add task`}
                </button>
              )}
            </section>
            {status === "in_progress"
              ? awaitingColumnPresence.entries.map((entry) => (
                  <TaskBoardAwaitingColumn
                    key={entry.key}
                    phase={entry.phase}
                    awaiting={awaiting}
                    projects={projects}
                    actions={actions}
                    selectedId={selectedId}
                    onSelect={onSelect}
                    onPresenceEnd={(phase) =>
                      phase === "exit"
                        ? awaitingColumnPresence.exited(entry.key)
                        : awaitingColumnPresence.entered(entry.key)
                    }
                  />
                ))
              : null}
          </Fragment>
        );
      })}
    </div>
  );
}

function TaskBoardAwaitingColumn({
  phase,
  awaiting,
  projects,
  actions,
  selectedId,
  onSelect,
  onPresenceEnd,
}: {
  readonly phase: MatterPresencePhase;
  readonly awaiting: ReadonlyArray<MatterTask>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onPresenceEnd: (phase: "enter" | "exit") => void;
}) {
  const gt = useGT();
  const awaitingPresence = useMatterPresence(awaiting, (task) => task.id);
  const [keptAwaitingCount, setKeptAwaitingCount] = useState(awaiting.length);
  if (awaiting.length > 0 && awaiting.length !== keptAwaitingCount) {
    setKeptAwaitingCount(awaiting.length);
  }
  const awaitingCount = awaiting.length > 0 ? awaiting.length : keptAwaitingCount;
  const leaving = phase === "exit";
  return (
    <section
      ref={(element) =>
        attachPresenceMotion(
          element,
          phase === "enter" ? "open" : phase === "exit" ? "close" : null,
          phase === "enter" ? "mtk-column-open" : "mtk-column-close",
          phase === "steady" ? undefined : () => onPresenceEnd(phase),
        )
      }
      className="mtk-column"
      data-status="awaiting"
      data-presence={phase === "steady" ? undefined : phase}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      aria-label={gt({ context: "task board column" })`Awaiting You`}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget || phase === "steady") return;
        const name = phase === "enter" ? "mtk-column-open" : "mtk-column-close";
        if (event.animationName !== name) return;
        onPresenceEnd(phase);
      }}
    >
      <header className="mtk-column-head">
        <span className="mtk-column-dot" aria-hidden />
        <h2>{gt({ context: "task board column" })`Awaiting You`}</h2>
        <span className="mtk-count">{awaitingCount}</span>
      </header>
      <ul className="mtk-cards">
        {awaitingPresence.entries.map((entry) => (
          <TaskBoardCardSlot
            key={entry.key}
            phase={entry.phase}
            onPresenceEnd={(slotPhase) =>
              slotPhase === "exit"
                ? awaitingPresence.exited(entry.key)
                : awaitingPresence.entered(entry.key)
            }
          >
            <TaskCard
              task={entry.item}
              projects={projects}
              actions={actions}
              selected={entry.key === selectedId}
              dragging={false}
              leaving={entry.phase === "exit"}
              onSelect={onSelect}
            />
          </TaskBoardCardSlot>
        ))}
      </ul>
    </section>
  );
}

function TaskBoardCardList({
  tasks,
  isTarget,
  dropBeforeId,
  projects,
  actions,
  selectedId,
  dragId,
  onSelect,
  onKeyDown,
  onDragStart,
  onDragEnd,
}: {
  readonly tasks: ReadonlyArray<MatterTask>;
  readonly isTarget: boolean;
  readonly dropBeforeId: string | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly selectedId: string | null;
  readonly dragId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>, task: MatterTask) => void;
  readonly onDragStart: (event: DragEvent<HTMLElement>, task: MatterTask) => void;
  readonly onDragEnd: () => void;
}) {
  const presence = useMatterPresence(tasks, (task) => task.id);
  return (
    <ul className="mtk-cards">
      {presence.entries.map((entry) => {
        const leaving = entry.phase === "exit";
        return (
          <TaskBoardCardSlot
            key={entry.key}
            phase={entry.phase}
            onPresenceEnd={(phase) =>
              phase === "exit" ? presence.exited(entry.key) : presence.entered(entry.key)
            }
          >
            {isTarget && !leaving && dropBeforeId === entry.key ? (
              <span className="mtk-drop-line" aria-hidden />
            ) : null}
            <TaskCard
              task={entry.item}
              projects={projects}
              actions={actions}
              selected={entry.key === selectedId}
              dragging={entry.key === dragId}
              leaving={leaving}
              onSelect={onSelect}
              onKeyDown={(event) => onKeyDown(event, entry.item)}
              onDragStart={(event) => onDragStart(event, entry.item)}
              onDragEnd={onDragEnd}
            />
          </TaskBoardCardSlot>
        );
      })}
      {isTarget && dropBeforeId === null ? (
        <li className="mtk-card-slot" aria-hidden>
          <span className="mtk-drop-line" />
        </li>
      ) : null}
    </ul>
  );
}

function TaskBoardCardSlot({
  phase,
  onPresenceEnd,
  children,
}: {
  readonly phase: MatterPresencePhase;
  readonly onPresenceEnd: (phase: "enter" | "exit") => void;
  readonly children: ReactNode;
}) {
  const leaving = phase === "exit";
  return (
    <li
      ref={(element) =>
        attachPresenceMotion(
          element,
          phase === "enter" ? "open" : leaving ? "close" : null,
          phase === "enter" ? "mtk-card-open" : "mtk-card-close",
          phase === "enter" || leaving ? () => onPresenceEnd(phase) : undefined,
          { endName: phase === "enter" ? "mtk-enter-done" : "mtk-card-close" },
        )
      }
      className="mtk-card-slot"
      data-presence={phase === "steady" ? undefined : phase}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (phase === "enter" && event.animationName === "mtk-enter-done") {
          onPresenceEnd("enter");
        } else if (phase === "exit" && event.animationName === "mtk-card-close") {
          onPresenceEnd("exit");
        }
      }}
    >
      <div className="mtk-card-slot-inner">{children}</div>
    </li>
  );
}

function TaskCard({
  task,
  projects,
  actions,
  selected,
  dragging,
  leaving = false,
  onSelect,
  onKeyDown,
  onDragStart,
  onDragEnd,
}: {
  readonly task: MatterTask;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly selected: boolean;
  readonly dragging: boolean;
  readonly leaving?: boolean;
  readonly onSelect: (id: string | null) => void;
  readonly onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  readonly onDragStart?: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd?: () => void;
}) {
  const openThread = useOpenTaskThread();
  const [kept, setKept] = useState(task);
  if (!leaving && kept !== task) setKept(task);
  const shown = leaving ? kept : task;
  const note = shown.note.trim();
  return (
    <article
      className="mtk-card"
      data-task-id={leaving ? undefined : shown.id}
      data-selected={selected && !leaving ? "" : undefined}
      data-dragging={dragging && !leaving ? "" : undefined}
      data-done={shown.status === "done" ? "" : undefined}
      draggable={!leaving && onDragStart !== undefined}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDoubleClick={() => {
        if (shown.linkedThreadRef) openThread(shown.linkedThreadRef);
      }}
    >
      <div className="mtk-card-top">
        <TaskCheck task={shown} actions={actions} />
        <button
          type="button"
          className="mtk-card-title"
          aria-pressed={selected}
          aria-keyshortcuts={
            onKeyDown ? "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" : undefined
          }
          onClick={() => onSelect(selected ? null : shown.id)}
          onKeyDown={onKeyDown}
        >
          {shown.title}
        </button>
      </div>
      {note.length > 0 ? <p className="mtk-card-note">{note}</p> : null}
      <TaskMeta task={shown} projects={projects} leaving={leaving} />
    </article>
  );
}
