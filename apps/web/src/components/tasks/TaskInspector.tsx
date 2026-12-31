/* oxlint-disable shadcn/no-unknown-classes -- the `mtk-*` and `mk-*` classes come from the fork stylesheets matter/tasks.css and matter/kit.css, which load outside Tailwind. */
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import {
  MATTER_TASK_NOTE_MAX_LENGTH,
  MATTER_TASK_STATUSES,
  MATTER_TASK_TITLE_MAX_LENGTH,
  type MatterTask,
  type MatterTaskPriority,
  type MatterTaskStatus,
  type MatterTaskThreadRef,
  type MatterTaskUpdateRequest,
} from "@t3tools/contracts/matterTasks";
import type { ServerProvider } from "@t3tools/contracts/server";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { T, useGT, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  CalendarIcon,
  ChevronDownIcon,
  CopyIcon,
  EllipsisIcon,
  FolderIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { matterErrorText } from "../../addons/matterErrorText";

import { endWithoutAnimation, type MatterPresencePhase } from "../../lib/matterPresence";
import { useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useTextareaAutosize } from "../../hooks/useTextareaAutosize.matter";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from "../ui/menu";
import { MatterSegmented } from "../matter/kit/MatterSegmented";
import { MatterLiveText } from "../matter/MatterLiveText";
import { Popover, PopoverPopup } from "../ui/popover";
import { toastManager } from "../ui/toast";
import { localIsoDate, taskPrompt } from "./matterTasks.logic";
import type { MatterTasksActions } from "./matterTasksStore";
import {
  modelLabel,
  providerLabel,
  resolveTaskAgentChoice,
  taskModelSelection,
  taskProviderModels,
  usableTaskProviders,
} from "./taskAgent";
import { useOpenTaskThread, useTaskThread, useTaskThreadStateLabel } from "./TaskThreadChip";
import { taskThreadDone, useStartTaskThread } from "./useStartTaskThread";
import { useTaskStatusLabel } from "./TaskStatusLabel";

export function TaskInspector({
  environmentId,
  task,
  projects,
  actions,
  onClose,
  startRef,
  presence = "steady",
  onPresenceEnd,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: MatterTask;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly actions: MatterTasksActions;
  readonly onClose: () => void;
  readonly startRef: RefObject<HTMLButtonElement | null>;
  readonly presence?: MatterPresencePhase;
  readonly onPresenceEnd?: (phase: "enter" | "exit") => void;
}) {
  const gt = useGT();
  const leaving = presence === "exit";
  const [kept, setKept] = useState(task);
  if (!leaving && kept !== task) setKept(task);
  const shown = leaving ? kept : task;
  const save = (patch: MatterTaskUpdateRequest) =>
    actions.update(shown.id, patch).then(
      () => true,
      () => {
        toastManager.add({ type: "error", title: gt`Could not save the task` });
        return false;
      },
    );
  const update = (patch: MatterTaskUpdateRequest) => {
    void save(patch);
  };

  return (
    <aside
      ref={(element) => {
        if (presence === "enter" || presence === "exit") {
          const name = presence === "enter" ? "mtk-inspector-in" : "mtk-inspector-out";
          endWithoutAnimation(element, name, () => onPresenceEnd?.(presence));
        }
      }}
      className="mtk-inspector"
      aria-label={gt`Task details`}
      data-presence={presence === "steady" ? undefined : presence}
      inert={leaving || undefined}
      aria-hidden={leaving || undefined}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (presence === "enter" && event.animationName === "mtk-inspector-in") {
          onPresenceEnd?.("enter");
        } else if (presence === "exit" && event.animationName === "mtk-inspector-out") {
          onPresenceEnd?.("exit");
        }
      }}
      onKeyDown={(event) => {
        // Menus portal out but still bubble here; their own Escape only closes the menu.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (!event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        // Blurring commits a title or note still being typed before the fields unmount.
        const focused = document.activeElement;
        if (focused instanceof HTMLElement && event.currentTarget.contains(focused)) {
          focused.blur();
        }
        onClose();
      }}
    >
      <div className="mtk-inspector-head">
        <TaskTitleField key={shown.id} task={shown} onCommit={(title) => save({ title })} />
        <button
          type="button"
          className="mtk-icon-button"
          aria-label={gt`Close task`}
          onClick={onClose}
        >
          <XIcon aria-hidden />
        </button>
      </div>
      <TaskNoteField key={`note-${shown.id}`} task={shown} onCommit={(note) => save({ note })} />
      {shown.createdByThreadRef ? <TaskFiledBy threadRef={shown.createdByThreadRef} /> : null}
      <div className="mtk-inspector-tools">
        <TaskSchedulePicker task={shown} onChange={update} />
        <TaskProjectPicker
          projects={projects}
          projectId={shown.projectId}
          onChange={(projectId) => update({ projectId })}
          variant="icon"
        />
        <TaskMoreMenu task={shown} actions={actions} onClose={onClose} onChange={update} />
      </div>
      <TaskAgentSection
        environmentId={environmentId}
        task={shown}
        projects={projects}
        onChange={update}
        onSave={save}
        startRef={leaving ? undefined : startRef}
        leaving={leaving}
      />
    </aside>
  );
}

function TaskFiledBy({ threadRef }: { readonly threadRef: MatterTaskThreadRef }) {
  const { thread } = useTaskThread(threadRef);
  const openThread = useOpenTaskThread();
  if (thread === null) return null;
  return (
    <button type="button" className="mtk-link mtk-filed-by" onClick={() => openThread(threadRef)}>
      <span className="mtk-filed-by-text">
        <T>
          Filed by{" "}
          <span className="mtk-filed-by-title">
            <Var>{thread.title}</Var>
          </span>
        </T>
      </span>
      <ArrowUpRightIcon aria-hidden />
    </button>
  );
}

/**
 * Text typed over a saved value. Until something is typed the field follows the saved value, so
 * a change made elsewhere shows and a mere blur never writes an old copy back. A failed save
 * keeps what was typed.
 */
function useTypedOver(saved: string, onCommit: (value: string) => Promise<boolean>) {
  const [typed, setTyped] = useState<string | null>(null);
  return {
    value: typed ?? saved,
    type: setTyped,
    commit: (value: string | null) => {
      if (typed === null) return;
      if (value === null || value === saved) {
        setTyped(null);
        return;
      }
      void onCommit(value).then((ok) => {
        if (ok) setTyped((current) => (current === typed ? null : current));
      });
    },
  };
}

function TaskTitleField({
  task,
  onCommit,
}: {
  readonly task: MatterTask;
  readonly onCommit: (title: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const title = useTypedOver(task.title, onCommit);
  return (
    <input
      className="mtk-inspector-title"
      aria-label={gt`Task title`}
      value={title.value}
      maxLength={MATTER_TASK_TITLE_MAX_LENGTH}
      onChange={(event) => title.type(event.target.value)}
      onBlur={() => title.commit(title.value.trim() || null)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function TaskNoteField({
  task,
  onCommit,
}: {
  readonly task: MatterTask;
  readonly onCommit: (note: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const note = useTypedOver(task.note, onCommit);
  const field = useRef<HTMLTextAreaElement>(null);
  useTextareaAutosize(field);
  return (
    <textarea
      ref={field}
      className="mtk-inspector-note"
      aria-label={gt`Note`}
      placeholder={gt`Add a note`}
      value={note.value}
      maxLength={MATTER_TASK_NOTE_MAX_LENGTH}
      rows={1}
      onChange={(event) => note.type(event.target.value)}
      onBlur={() => note.commit(note.value)}
    />
  );
}

export function usePriorityLabel() {
  const gt = useGT();
  return (priority: MatterTaskPriority) => {
    switch (priority) {
      case "high":
        return gt({ context: "task priority" })`High`;
      case "medium":
        return gt({ context: "task priority" })`Medium`;
      case "low":
        return gt({ context: "task priority" })`Low`;
      default:
        return gt`No priority`;
    }
  };
}

function TaskSchedulePicker({
  task,
  onChange,
}: {
  readonly task: MatterTask;
  readonly onChange: (patch: MatterTaskUpdateRequest) => void;
}) {
  const gt = useGT();
  const priorityLabel = usePriorityLabel();
  const [today] = useState(() => new Date());
  const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
  const nextWeek = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7);
  const active = task.dueDate !== null || task.priority !== "none";
  return (
    <Popover>
      <PopoverPrimitive.Trigger
        className="mtk-icon-button"
        data-active={active ? "" : undefined}
        aria-label={gt`Due date and priority`}
      >
        <CalendarIcon aria-hidden />
      </PopoverPrimitive.Trigger>
      <PopoverPopup align="start" padding="compact">
        <div className="mtk-popover-body">
          <span className="mtk-popover-label">{gt`Due date`}</span>
          <div className="mtk-quick-dates">
            <button
              type="button"
              className="mk-chip"
              onClick={() => onChange({ dueDate: localIsoDate(today) })}
            >
              {gt`Today`}
            </button>
            <button
              type="button"
              className="mk-chip"
              onClick={() => onChange({ dueDate: localIsoDate(tomorrow) })}
            >
              {gt`Tomorrow`}
            </button>
            <button
              type="button"
              className="mk-chip"
              onClick={() => onChange({ dueDate: localIsoDate(nextWeek) })}
            >
              {gt`Next week`}
            </button>
          </div>
          <div className="mtk-date-row">
            <input
              type="date"
              className="mtk-date-input"
              aria-label={gt`Due date`}
              value={task.dueDate ?? ""}
              onChange={(event) =>
                onChange({ dueDate: event.target.value === "" ? null : event.target.value })
              }
            />
            {task.dueDate !== null ? (
              <button
                type="button"
                className="mtk-link"
                onClick={() => onChange({ dueDate: null })}
              >
                {gt`Clear`}
              </button>
            ) : null}
          </div>
          <span className="mtk-popover-label">{gt`Priority`}</span>
          <MatterSegmented
            label={gt`Priority`}
            value={task.priority}
            options={(["none", "low", "medium", "high"] as const).map((priority) => ({
              value: priority,
              label:
                priority === "none"
                  ? gt({ context: "no task priority" })`None`
                  : priorityLabel(priority),
            }))}
            onChange={(priority) => onChange({ priority })}
          />
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function TaskProjectPicker({
  projects,
  projectId,
  onChange,
  variant,
}: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly projectId: string | null;
  readonly onChange: (projectId: string | null) => void;
  readonly variant: "icon" | "pill";
}) {
  const gt = useGT();
  const project = projects.find((candidate) => candidate.id === projectId) ?? null;
  return (
    <Menu>
      <MenuPrimitive.Trigger
        className={variant === "icon" ? "mtk-icon-button" : "mtk-picker"}
        data-active={project ? "" : undefined}
        aria-label={gt`Project`}
      >
        <FolderIcon aria-hidden />
        {variant === "pill" ? (
          <>
            <span className="mtk-picker-text">{project?.title ?? gt`Project`}</span>
            <ChevronDownIcon aria-hidden className="mtk-chevron" />
          </>
        ) : null}
      </MenuPrimitive.Trigger>
      <MenuPopup align="start">
        <MenuRadioGroup
          value={projectId ?? ""}
          onValueChange={(value: string) => onChange(value === "" ? null : value)}
        >
          <MenuRadioItem closeOnClick value="">
            {gt`No project`}
          </MenuRadioItem>
          {projects.length > 0 ? <MenuSeparator /> : null}
          {projects.map((candidate) => (
            <MenuRadioItem closeOnClick key={candidate.id} value={candidate.id}>
              <span className="truncate">{candidate.title}</span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

function TaskMoreMenu({
  task,
  actions,
  onClose,
  onChange,
}: {
  readonly task: MatterTask;
  readonly actions: MatterTasksActions;
  readonly onClose: () => void;
  readonly onChange: (patch: MatterTaskUpdateRequest) => void;
}) {
  const gt = useGT();
  const statusLabel = useTaskStatusLabel();
  return (
    <Menu>
      <MenuPrimitive.Trigger className="mtk-icon-button" aria-label={gt`More task actions`}>
        <EllipsisIcon aria-hidden />
      </MenuPrimitive.Trigger>
      <MenuPopup align="start">
        <MenuGroup>
          <MenuGroupLabel>{gt`Move to`}</MenuGroupLabel>
          <MenuRadioGroup
            value={task.status}
            onValueChange={(value: MatterTaskStatus) => onChange({ status: value })}
          >
            {MATTER_TASK_STATUSES.map((status) => (
              <MenuRadioItem closeOnClick key={status} value={status}>
                {statusLabel(status)}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem
          onClick={() =>
            void actions
              .create({
                title: task.title,
                note: task.note,
                status: task.status === "done" ? "todo" : task.status,
                projectId: task.projectId,
                dueDate: task.dueDate,
                priority: task.priority,
                providerInstanceId: task.providerInstanceId,
                model: task.model,
                effort: task.effort,
                workspaceMode: task.workspaceMode,
                interactionMode: task.interactionMode,
              })
              .catch(() =>
                toastManager.add({ type: "error", title: gt`Could not duplicate the task` }),
              )
          }
        >
          <CopyIcon aria-hidden />
          {gt`Duplicate`}
        </MenuItem>
        <MenuItem
          variant="destructive"
          onClick={() => {
            onClose();
            void actions
              .remove(task.id)
              .catch(() =>
                toastManager.add({ type: "error", title: gt`Could not delete the task` }),
              );
          }}
        >
          <Trash2Icon aria-hidden />
          {gt`Delete`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function TaskAgentSection({
  environmentId,
  task,
  projects,
  onChange,
  onSave,
  startRef,
  leaving,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: MatterTask;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly onChange: (patch: MatterTaskUpdateRequest) => void;
  readonly onSave: (patch: MatterTaskUpdateRequest) => Promise<boolean>;
  readonly startRef: RefObject<HTMLButtonElement | null> | undefined;
  readonly leaving: boolean;
}) {
  const gt = useGT();
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const settings = useEnvironmentSettings(environmentId);
  const project = projects.find((candidate) => candidate.id === task.projectId) ?? null;
  const projectSettings = resolveProjectSettings(
    settings,
    (project?.id ?? null) as ProjectId | null,
  ).settings;
  const choice = resolveTaskAgentChoice({
    providers,
    providerInstanceId: task.providerInstanceId,
    model: task.model,
    effort: task.effort,
    defaultSelection: projectSettings.defaultModelSelection,
  });
  const [moreOpen, setMoreOpen] = useState(
    task.workspaceMode !== "local" || task.interactionMode !== "default",
  );
  const [starting, setStarting] = useState(false);
  const startTaskThread = useStartTaskThread();
  const linked = useTaskThread(task.linkedThreadRef);
  const threadStateLabel = useTaskThreadStateLabel();
  const openThread = useOpenTaskThread();
  const hasLinkedThread = task.linkedThreadRef !== null && linked.thread !== null;

  const start = async () => {
    if (!project) {
      toastManager.add({ type: "error", title: gt`Pick a project for the agent to work in` });
      return;
    }
    if (!choice) {
      toastManager.add({
        type: "error",
        title: gt`No agent is ready. Sign in to a provider first.`,
      });
      return;
    }
    setStarting(true);
    const prompt = taskPrompt(task);
    // Edited or moved to another project, the task asks for another chat.
    const startKey = `task:${environmentId}:${project.id}:${task.id}:${prompt}`;
    const outcome = await startTaskThread({
      startKey,
      project,
      title: task.title,
      prompt,
      modelSelection: taskModelSelection(choice),
      runtimeMode: projectSettings.defaultRuntimeMode,
      interactionMode: task.interactionMode,
      workspaceMode: task.workspaceMode,
    }).then(
      (ref) => ({ ref, error: null }),
      (error: unknown) => ({ ref: null, error }),
    );
    setStarting(false);
    if (outcome.ref === null) {
      toastManager.add({
        type: "error",
        title: gt`Could not start the agent`,
        description: matterErrorText(outcome.error),
      });
      return;
    }
    const linkedThreadRef = {
      environmentId: outcome.ref.environmentId,
      threadId: outcome.ref.threadId,
    };
    const linkedSaved = await onSave({
      linkedThreadRef,
      status: task.status === "todo" || task.status === "done" ? "in_progress" : task.status,
      providerInstanceId: choice.provider.instanceId,
      model: choice.model.slug,
      effort: choice.effort,
    });
    // Unlinked, the task still offers Start, which then links this same chat.
    if (!linkedSaved) return;
    taskThreadDone(startKey);
    toastManager.add({
      type: "success",
      title: gt`Agent started`,
      actionProps: { children: gt`Open thread`, onClick: () => openThread(linkedThreadRef) },
    });
  };

  return (
    <section className="mtk-agent" aria-label={gt`Hand it to an agent`}>
      <h3 className="mtk-agent-title">{gt`Hand it to an agent`}</h3>
      {hasLinkedThread && task.linkedThreadRef ? (
        <div className="mtk-agent-linked" data-state={linked.state}>
          <span className="mtk-dot" aria-hidden />
          <MatterLiveText
            className="mtk-agent-linked-state"
            text={threadStateLabel(linked.state, linked.thread)}
            live={linked.state === "running" && !leaving}
            hold={leaving}
          />
          <span className="mtk-agent-linked-title">{linked.thread?.title}</span>
          <button
            type="button"
            className="mtk-link"
            onClick={() => task.linkedThreadRef && openThread(task.linkedThreadRef)}
          >
            {gt`Open thread`}
            <ArrowUpRightIcon aria-hidden />
          </button>
        </div>
      ) : null}
      <div className="mtk-agent-pickers">
        <TaskModelPicker
          providers={usableTaskProviders(providers)}
          choice={choice}
          onChange={(providerInstanceId, model) =>
            onChange({ providerInstanceId, model, effort: null })
          }
        />
        {choice && choice.effortChoices.length > 0 ? (
          <Menu>
            <MenuPrimitive.Trigger className="mtk-picker" aria-label={gt`Effort`}>
              <span className="mtk-picker-text">
                {choice.effortChoices.find((entry) => entry.id === choice.effort)?.label ??
                  gt`Effort`}
              </span>
              <ChevronDownIcon aria-hidden className="mtk-chevron" />
            </MenuPrimitive.Trigger>
            <MenuPopup align="start">
              <MenuRadioGroup
                value={choice.effort ?? ""}
                onValueChange={(effort: string) => onChange({ effort })}
              >
                {choice.effortChoices.map((entry) => (
                  <MenuRadioItem closeOnClick key={entry.id} value={entry.id}>
                    {entry.label}
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuPopup>
          </Menu>
        ) : null}
        <TaskProjectPicker
          projects={projects}
          projectId={task.projectId}
          onChange={(projectId) => onChange({ projectId })}
          variant="pill"
        />
      </div>
      {moreOpen ? (
        <div className="mtk-agent-more">
          <MatterSegmented
            label={gt`Workspace`}
            value={task.workspaceMode}
            options={[
              { value: "local", label: gt`Local` },
              { value: "worktree", label: gt`Worktree` },
            ]}
            onChange={(workspaceMode) => onChange({ workspaceMode })}
          />
          <MatterSegmented
            label={gt`Mode`}
            value={task.interactionMode}
            options={[
              {
                value: "default",
                label: gt({ context: "agent interaction mode that just does the work" })`Default`,
              },
              {
                value: "plan",
                label: gt({ context: "agent interaction mode that plans first" })`Plan`,
              },
            ]}
            onChange={(interactionMode) => onChange({ interactionMode })}
          />
        </div>
      ) : null}
      <div className="mtk-agent-foot">
        <button
          type="button"
          className="mtk-link mtk-more-toggle"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
        >
          {moreOpen ? gt`Fewer options` : gt`More options`}
        </button>
        <button
          ref={startRef}
          type="button"
          className="mtk-start"
          disabled={starting}
          aria-busy={starting}
          onClick={() => void start()}
        >
          {hasLinkedThread ? gt`Start new run` : gt`Start`}
        </button>
      </div>
    </section>
  );
}

function TaskModelPicker({
  providers,
  choice,
  onChange,
}: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly choice: ReturnType<typeof resolveTaskAgentChoice>;
  readonly onChange: (providerInstanceId: string, model: string) => void;
}) {
  const gt = useGT();
  if (!choice) {
    return <span className="mtk-picker mtk-picker-empty">{gt`No agent ready`}</span>;
  }
  return (
    <Menu>
      <MenuPrimitive.Trigger
        className="mtk-picker mtk-picker-model"
        aria-label={gt`Agent and model`}
      >
        <ProviderInstanceIcon
          driverKind={choice.provider.driver}
          displayName={providerLabel(choice.provider)}
          accentColor={choice.provider.accentColor}
          iconClassName="size-3.5"
        />
        <span className="mtk-picker-text">{modelLabel(choice.model)}</span>
        <ChevronDownIcon aria-hidden className="mtk-chevron" />
      </MenuPrimitive.Trigger>
      <MenuPopup align="start">
        <MenuRadioGroup
          value={`${choice.provider.instanceId}\u0000${choice.model.slug}`}
          onValueChange={(value: string) => {
            const [instanceId, model] = value.split("\u0000");
            if (instanceId && model) onChange(instanceId, model);
          }}
        >
          {providers.map((provider, index) => (
            <MenuGroup key={provider.instanceId}>
              {index > 0 ? <MenuSeparator /> : null}
              <MenuGroupLabel>{providerLabel(provider)}</MenuGroupLabel>
              {taskProviderModels(provider).map((model) => (
                <MenuRadioItem
                  closeOnClick
                  key={model.slug}
                  value={`${provider.instanceId}\u0000${model.slug}`}
                >
                  <span className="truncate">{model.name}</span>
                </MenuRadioItem>
              ))}
            </MenuGroup>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
