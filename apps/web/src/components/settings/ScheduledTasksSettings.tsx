import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { managedCapabilityDenial } from "@t3tools/client-runtime/contract-labels";
import { useAtomValue } from "@effect/atom-react";
import { connectionStatusTitle } from "@t3tools/client-runtime/connection";
import { isServerConfigPending } from "@t3tools/client-runtime/state/shared-settings";
import { scheduledTaskDestinationRows } from "@t3tools/client-runtime/scheduled-task-destination";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  AlarmClockIcon,
  ArrowRightIcon,
  CalendarClockIcon,
  ChevronDownIcon,
  CopyIcon,
  FlaskConicalIcon,
  InboxIcon,
  LockKeyholeIcon,
  MessageSquareIcon,
  MoreHorizontalIcon,
  PackageIcon,
  PencilIcon,
  PlayIcon,
  GitBranchIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  type EnvironmentId,
  type ProjectId,
  type ScheduledTaskId,
  type ThreadId,
  trimAsciiWhitespace,
} from "@t3tools/contracts/baseSchemas";
import { clampManagedRuntimeMode } from "@t3tools/contracts/managedPolicy";
import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import {
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  type OrchestrationV2ThreadReference,
  isMatterBotDirectChat,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  type ScheduledTask,
  type ScheduledTaskThreadMode,
  type ScheduledTaskSendMode,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskWebhookDeliverySummary,
  MAX_WEBHOOK_DELIVERY_AGE_MINUTES,
  MAX_WEBHOOK_FILTERS,
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  reportedScheduledRunStatus,
  scheduledTaskThreadMode,
} from "@t3tools/contracts/scheduledTask";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import {
  DEFAULT_WEBHOOK_PROMPT,
  emptyWebhookFilterDraft,
  parseWebhookFilterDrafts,
  removeWebhookFilterDraft,
  WEBHOOK_FILTER_OPS,
  webhookFilterDraftsChanged,
  type WebhookFilterDraft,
  cannotInheritWebhookSettings,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import {
  nextLocalHour,
  scheduledRunAtDraft,
  scheduleTimeZoneLabel,
} from "@t3tools/client-runtime/scheduled-task-time-zone";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import {
  SCHEDULED_TASK_TEMPLATES,
  scheduledTaskGateScriptExample,
  type ScheduledTaskTemplate,
} from "@t3tools/client-runtime/scheduled-task-templates";
import { scheduledTaskWorktreeBaseRef } from "@t3tools/client-runtime/scheduled-task-worktree";
import {
  SCHEDULED_TASK_SEND_MODE_COPY,
  SCHEDULED_TASK_SEND_MODES,
} from "@t3tools/client-runtime/scheduled-task-send-mode";
import { commandErrorText } from "@t3tools/client-runtime/matter/command-error";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  atomCommandFailureMessage,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  getMessages,
  msg,
  T,
  useGT,
  useLocale,
  useMessages,
  Var,
  plural,
  part,
  type Msg,
} from "gt-react";

import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import { getCustomModelOptionsByInstance, selectsPlanAgent } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { usePrimaryCloudLinkState } from "../../cloud/cloudLinkState";
import { hasCloudPublicConfig } from "../../cloud/publicConfig";
import { requestConfirmDialog } from "../../confirmDialog";
import { useStableCallback } from "../../hooks/useStableCallback";
import { runScheduledTaskOnce } from "~/lib/matterRunNow";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import { Link, useNavigate } from "@tanstack/react-router";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { formatDateTimeTimestamp, formatShortTimestamp } from "../../timestampFormat";
import { useMatterRoutineInputs } from "../bots/matter/MatterRoutineInputs";
import { botWatchOutcome } from "../bots/matter/botWatchOutcome";
import { ScheduledRelativeLabel } from "./ScheduledRelativeLabel";
import {
  readEnvironment,
  useEnvironment,
  useEnvironmentHttpBaseUrl,
  type EnvironmentPresentation,
} from "../../state/environments";
import {
  useDestinationThreadShells,
  useProjects,
  useQuietThreadShell,
  useQuietThreadShellSelector,
  useThreadModelSelection,
} from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { linkedThreadRouteParams } from "../../linkedThreadSurface";
import { useLinkedThreadOpen } from "../../state/linkedThreadView";
import { useThreadTitle } from "../../state/threadTitles";
import { threadReferenceRef } from "@t3tools/client-runtime/thread-origin";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { usePaginatedBranches, useThreadSearch } from "../../state/queries";
import { formatEnvironmentQueryError, useEnvironmentQuery } from "../../state/query";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { threadFamilies } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { WorktreeBaseBranchPicker } from "../WorktreeBaseBranchPicker";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { PageEmptyState, PageEmptyTile, PageEmptyTiles } from "../PageEmptyState";
import { ConnectionStatusDot, connectionPhaseDotClassName } from "../ConnectionStatusDot";
import { resolvePastedPath } from "@t3tools/shared/path";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { useManagedPolicy } from "~/state/managedPolicy";
import { ManagedNotice } from "../ManagedPolicy";
import { readEnvironmentScope } from "~/state/session";
import { useSettingsScope } from "./SettingsScopeContext";
import { EnvironmentRow, useEnvironmentTransportLabel } from "./EnvironmentRow";
import { SettingsGroup } from "./SettingsGroup";
import { settingsScopeEnvironmentLabel, settingsScopeEnvironmentLabels } from "./settingsScopeAxis";
import {
  WEBHOOK_SIGNATURE_DEFAULTS,
  changeDraftProject,
  replacesRoutineTrigger,
  routineBindingChanged,
  routineInputRequest,
  routineInputsConfirmed,
  timedRoutineTarget,
  routineScheduleMatchesTrigger,
  routineScheduleFromDraft,
  routineTriggerDraft,
  routineTriggerToSave,
  scheduledTaskBot,
  scheduleDraftErrors,
  webhookDeliveryLabel,
  defaultScheduledTaskProjectId,
  matchesScheduledTaskScope,
  scheduleFromDraft,
  scheduleLabel,
  weekdayShortLabel,
  rebaseTaskDraft,
  taskToDraft,
  unbindDraftFromThread,
  type DraftState,
  type ScheduleMode,
  type WorkspaceMode,
} from "./scheduledTasksSettings.logic";
import { Label } from "../ui/label";
import {
  MatterEventFields,
  MatterRoutineTriggerKindPicker,
  MatterWatchFields,
  MatterWebhookOptions,
  useMatterRoutineLabel,
} from "../bots/matter/MatterRoutineTriggerFields";
import {
  type BotRoutineStarter,
  MATTER_EVENT_LABELS,
  matterTriggerError,
  watchIntervalMinutes,
} from "../bots/matter/matterRoutineTriggerDraft";
import { Menu, MenuTrigger, MenuPopup, MenuItem, MenuSeparator } from "../ui/menu";
import { ToggleGroup, Toggle } from "../ui/toggle-group";
import { Skeleton } from "../ui/skeleton";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { TraitsPicker } from "../chat/TraitsPicker";
import { createModelSelection } from "@t3tools/shared/model";
import { Badge } from "../ui/badge";
import { ComputerUnavailable } from "../matter/ComputerUnavailable";
import { Button } from "../ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../ui/combobox";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { useSearchableSetting } from "./settingsSearch";
import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SETTINGS_PICKER_TRIGGER_CLASSNAME,
} from "./settingsLayout";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
const WEEKDAY_SHORT = [
  msg({ context: "two-letter Sunday" })`Su`,
  msg({ context: "two-letter Monday" })`Mo`,
  msg({ context: "two-letter Tuesday" })`Tu`,
  msg({ context: "two-letter Wednesday" })`We`,
  msg({ context: "two-letter Thursday" })`Th`,
  msg({ context: "two-letter Friday" })`Fr`,
  msg({ context: "two-letter Saturday" })`Sa`,
] as const;

const WORKSPACE_MODE_LABELS: Record<WorkspaceMode, string> = {
  worktree: msg("Create a new worktree"),
  root: msg("Use the project checkout"),
  existing_worktree: msg("Use a specific checkout"),
};

const SCOPE_SUMMARY_TEMPLATES: Record<string, (values: { environments: string }) => string | Msg> =
  {
    "Not connected:": ({ environments }: { environments: string }) =>
      msg`Not connected: ${{ environments }}`,
    "Loading scheduled tasks on": ({ environments }: { environments: string }) =>
      msg`Loading scheduled tasks on ${{ environments }}`,
    "No tasks on": ({ environments }: { environments: string }) =>
      msg`No tasks on ${{ environments }}`,
  };

const EMPTY_DRAFT: DraftState = {
  editingId: null,
  title: "",
  prompt: "",
  enabled: true,
  scheduleMode: "fixed",
  intervalMinutes: "15",
  timeOfDay: "09:00",
  ...scheduledRunAtDraft(),
  weekdays: new Set([1, 2, 3, 4, 5]),
  projectId: "",
  threadId: "",
  threadMode: "new_thread",
  sendMode: "queue",
  inChat: false,
  workspaceMode: "worktree",
  baseRef: "",
  startFromOrigin: true,
  existingWorktreePath: "",
  modelSelection: null,
  runtimeMode: "full-access",
  interactionMode: "default",
  gateScript: "",
  signatureEnabled: false,
  ...WEBHOOK_SIGNATURE_DEFAULTS,
  signatureSecret: "",
  maxDeliveryAgeMinutes: "",
  replayKey: "",
  coalesceKey: "",
  coalesceWindowSeconds: "",
  filters: [],
  savedFilters: [],
};

const TASK_TEMPLATE_ICONS: Record<ScheduledTaskTemplate["id"], ReactNode> = {
  "dependency-check": <PackageIcon />,
  "triage-issues": <InboxIcon />,
  "flaky-tests": <FlaskConicalIcon />,
};

function templateDraft(template: ScheduledTaskTemplate): Partial<DraftState> {
  return template.schedule.type === "interval"
    ? { scheduleMode: "interval", intervalMinutes: String(template.schedule.everyMs / 60_000) }
    : {
        scheduleMode: "fixed",
        timeOfDay: template.schedule.timeOfDay,
        weekdays: new Set(template.schedule.weekdays ?? []),
      };
}

function WebhookFiltersField({
  filters,
  onChange,
}: {
  filters: ReadonlyArray<WebhookFilterDraft>;
  onChange: (filters: ReadonlyArray<WebhookFilterDraft>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const update = (index: number, patch: Partial<WebhookFilterDraft>) =>
    onChange(filters.map((filter, at) => (at === index ? { ...filter, ...patch } : filter)));
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 space-y-1">
          <Label>
            <T>Filters</T>
          </Label>
          <p className="text-sm text-muted-foreground">
            <T>
              Run only when every filter matches. Other requests are logged as filtered. Separate
              “is one of” values with commas; a value can't contain a comma.
            </T>
          </p>
        </div>
        <Button
          className="shrink-0"
          variant="outline"
          size="sm"
          disabled={filters.length >= MAX_WEBHOOK_FILTERS}
          onClick={() => onChange([...filters, emptyWebhookFilterDraft()])}
        >
          <PlusIcon />
          <T>Add filter</T>
        </Button>
      </div>
      {filters.map((filter, index) => (
        // Always stacked: the dialog stays narrow on wide windows, so a single line
        // would cut off typical paths and values. The grid wrappers size each control
        // without restyling it; a grid item stretches to its minmax(0, 1fr) track.
        <div key={filter.id} className="space-y-2 pt-1">
          <div className="flex items-center gap-2">
            <div className="grid min-w-0 flex-1 grid-cols-1">
              <Input
                dir="ltr"
                aria-label={gt`Filter ${{ number: index + 1 }} path`}
                placeholder="body.action"
                value={filter.path}
                onChange={(event) => update(index, { path: event.target.value })}
              />
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={gt`Remove filter ${{ number: index + 1 }}`}
              onClick={() => onChange(removeWebhookFilterDraft(filters, filter.id))}
            >
              <Trash2Icon />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={filter.op}
              onValueChange={(op) => {
                const known = WEBHOOK_FILTER_OPS.find((option) => option.op === op);
                if (known) update(index, { op: known.op });
              }}
            >
              <div className="grid w-44 shrink-0 grid-cols-1">
                <SelectTrigger size="sm" aria-label={gt`Filter ${{ number: index + 1 }} test`}>
                  <SelectValue>
                    {messages(WEBHOOK_FILTER_OPS.find((option) => option.op === filter.op)?.label)}
                  </SelectValue>
                </SelectTrigger>
              </div>
              <SelectPopup>
                {WEBHOOK_FILTER_OPS.map((option) => (
                  <SelectItem key={option.op} value={option.op}>
                    {messages(option.label)}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            {filter.op === "exists" ? null : (
              <div className="grid min-w-0 flex-1 grid-cols-1">
                <Input
                  aria-label={gt`Filter ${{ number: index + 1 }} value`}
                  // oxlint-disable-next-line t3code/no-untranslated-copy -- webhook action values, matched literally
                  placeholder={filter.op === "in" ? "opened, reopened" : "opened"}
                  value={filter.value}
                  onChange={(event) => update(index, { value: event.target.value })}
                />
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="flex items-baseline justify-between" htmlFor={htmlFor}>
        <span>{label}</span>
        {hint ? (
          <span className="font-normal text-2xs text-muted-foreground/80">{hint}</span>
        ) : null}
      </Label>
      {children}
    </div>
  );
}

function deliveryOutcomeVariant(outcome: string) {
  if (outcome === "accepted") return "success";
  if (
    outcome === "duplicate" ||
    outcome === "coalesced" ||
    outcome === "disabled" ||
    outcome === "rate_limited" ||
    outcome === "expired"
  ) {
    return "warning";
  }
  if (outcome === "dispatch_failed" || outcome === "rejected_signature") return "error";
  return "outline";
}

const RUN_STATUS_LABELS: Record<ScheduledTask["lastRunStatus"], string | Msg> = {
  never: msg("Never run"),
  running: msg({ context: "scheduled task run status" })`Running`,
  succeeded: msg("Succeeded"),
  failed: msg({ context: "scheduled task run status" })`Failed`,
};

function statusVariant(status: ScheduledTask["lastRunStatus"]) {
  if (status === "failed") return "error";
  if (status === "succeeded") return "success";
  if (status === "running") return "info";
  return "outline";
}

export function ScheduledTasksSettings(target: {
  readonly environmentId?: EnvironmentId | undefined;
  readonly taskId?: ScheduledTaskId | undefined;
}) {
  const setting = useSearchableSetting();
  const section = setting("scheduled-tasks");
  const gt = useGT();
  const { scope, environments, connectedEnvironments, environment } = useSettingsScope();
  const [editor, setEditor] = useState<{
    environmentId: EnvironmentId;
    task: ScheduledTask | null;
    finalFocus?: () => boolean;
    template?: Partial<DraftState>;
  } | null>(null);
  const openForEdit = (environmentId: EnvironmentId, task: ScheduledTask) => {
    setEditor({ environmentId, task });
  };
  const defaultEnvironment = environment ?? connectedEnvironments[0];
  const linkedEnvironmentId = target.environmentId ?? defaultEnvironment?.environmentId;
  const linkedEnvironmentConnected = environments.some(
    (entry) =>
      entry.environmentId === linkedEnvironmentId &&
      entry.connection.phase === "connected" &&
      entry.serverConfig !== null,
  );
  const linkedTasksQuery = useEnvironmentQuery(
    target.taskId !== undefined && linkedEnvironmentId !== undefined && linkedEnvironmentConnected
      ? serverEnvironment.scheduledTasksLive({ environmentId: linkedEnvironmentId, input: {} })
      : null,
  );
  const linkedTask = linkedTasksQuery.data?.tasks.find(
    (task) =>
      task.id === target.taskId &&
      linkedEnvironmentId !== undefined &&
      matchesScheduledTaskScope(scope, linkedEnvironmentId, task.projectId),
  );
  // A `taskId` link opens its editor once, the first time the task loads. The editor then owns
  // the session until close, so a disconnect that disables the query cannot drop unsaved edits.
  // An editor the user already opened wins: a late-loading link must not replace its draft.
  const [openedLinkTaskId, setOpenedLinkTaskId] = useState<ScheduledTaskId | undefined>();
  if (target.taskId === undefined && openedLinkTaskId !== undefined) {
    setOpenedLinkTaskId(undefined);
  }
  if (linkedTask && linkedEnvironmentId !== undefined && openedLinkTaskId !== target.taskId) {
    setOpenedLinkTaskId(target.taskId);
    if (editor === null) {
      const actionsId = taskActionsId(linkedEnvironmentId, linkedTask.id);
      setEditor({
        environmentId: linkedEnvironmentId,
        task: linkedTask,
        finalFocus: () => {
          // Removing taskId remounts Settings, including on Back. Focus the replacement row
          // after React commits so it scrolls into view.
          queueMicrotask(() => {
            const actions = document.getElementById(actionsId);
            if (actions && !actions.matches(":disabled")) actions.focus();
            else document.getElementById(section.id)?.focus();
          });
          return false;
        },
      });
    }
  }
  const navigate = useNavigate({ from: "/settings/scheduled-tasks" });
  const closeEditor = async () => {
    if (target.taskId !== undefined) {
      await navigate({
        to: "/settings/scheduled-tasks",
        search: ({ taskId: _closed, ...rest }) => rest,
        replace: true,
      });
    }
    setEditor(null);
  };
  const createPermissions = useAtomValue(
    scheduledTaskCreatePermissionsAtom(
      environmentIdsKey(connectedEnvironments.map((entry) => entry.environmentId)),
    ),
  );
  const permittedEnvironments = connectedEnvironments.filter(
    (_entry, index) => createPermissions[index],
  );
  const creationEnvironment =
    permittedEnvironments.find(
      (entry) => entry.environmentId === defaultEnvironment?.environmentId,
    ) ?? permittedEnvironments[0];
  const openCreationTemplate = creationEnvironment
    ? (template: Partial<DraftState>) =>
        setEditor({ environmentId: creationEnvironment.environmentId, task: null, template })
    : undefined;
  return (
    <SettingsPageContainer>
      <SettingsSection
        {...section}
        variant="plain"
        headerAction={
          <Button
            size="xs"
            variant="outline"
            disabled={!creationEnvironment}
            onClick={() =>
              creationEnvironment &&
              setEditor({ environmentId: creationEnvironment.environmentId, task: null })
            }
          >
            <PlusIcon className="size-3" />
            <T>New task</T>
          </Button>
        }
      >
        {scope.kind === "unavailable" ? (
          <SettingsSection title={gt`Unavailable selection`}>
            <SettingsRow title={scope.message} />
          </SettingsSection>
        ) : environments.length === 0 ? (
          <ComputerUnavailable
            environment={null}
            none={gt`Connect one to see its scheduled tasks.`}
          />
        ) : environments.length > 1 ? (
          <div className="space-y-8">
            <ScheduledTaskEnvironmentList
              environmentId={linkedEnvironmentId}
              taskId={target.taskId}
              onEdit={openForEdit}
              onUseTemplate={openCreationTemplate}
            />
          </div>
        ) : (
          <div className="space-y-8">
            {environments.map((entry) => (
              <ScheduledTaskEnvironmentSection
                key={entry.environmentId}
                environment={entry}
                taskId={linkedEnvironmentId === entry.environmentId ? target.taskId : undefined}
                onEdit={openForEdit}
                onUseTemplate={openCreationTemplate}
              />
            ))}
          </div>
        )}
      </SettingsSection>
      {editor ? (
        <ScheduledTaskEditorDialog
          key={`${editor.environmentId}:${editor.task?.id ?? "new"}`}
          initialEnvironmentId={editor.environmentId}
          finalFocus={editor.finalFocus}
          task={editor.task}
          template={editor.template}
          onClose={closeEditor}
        />
      ) : null}
    </SettingsPageContainer>
  );
}

const scheduledTaskCreatePermissionsAtom = environmentAtomList(
  "web-scheduled-task-create-permissions",
  serverEnvironment.upsertScheduledTask.permissionAtom,
);

const scheduledTasksListAtom = environmentAtomList("web-scheduled-tasks-list", (environmentId) =>
  serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

function ScheduledTaskEnvironmentList({
  environmentId,
  taskId,
  onEdit,
  onUseTemplate,
}: {
  readonly environmentId: EnvironmentId | undefined;
  readonly taskId: ScheduledTaskId | undefined;
  readonly onEdit: (environmentId: EnvironmentId, task: ScheduledTask) => void;
  readonly onUseTemplate: ((template: Partial<DraftState>) => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const { scope, environments } = useSettingsScope();
  const connectedIds = environments.flatMap((environment) =>
    environment.connection.phase === "connected" && environment.serverConfig !== null
      ? [environment.environmentId]
      : [],
  );
  const queries = useAtomValue(scheduledTasksListAtom(environmentIdsKey(connectedIds)));
  const states = environments.map((environment) => {
    const index = connectedIds.indexOf(environment.environmentId);
    const query = index < 0 ? null : queries[index]!;
    const data = query === null ? null : AsyncResult.getOrElse(query, () => null);
    return {
      environment,
      connected: index >= 0,
      pending: isServerConfigPending(environment),
      timeZone: data?.timeZone,
      hasAnyTask: (data?.tasks.length ?? 0) > 0,
      tasks: data?.tasks.filter((task) =>
        matchesScheduledTaskScope(scope, environment.environmentId, task.projectId),
      ),
      error: query?._tag === "Failure" ? formatEnvironmentQueryError(query.cause, messages) : null,
    };
  });
  const linkedState = states.find((state) => state.environment.environmentId === environmentId);
  const linkedTask = linkedState?.tasks?.find((task) => task.id === taskId);

  const loaded = states.filter((state) => state.connected && state.error === null && state.tasks);
  const populated = loaded.filter((state) => state.tasks && state.tasks.length > 0);
  const loading = states.some(
    (state) => (state.connected || state.pending) && state.error === null && !state.tasks,
  );
  // Until one machine has tasks to show, rows stand in for the list instead of a status line.
  const placeholder = loading && populated.length === 0;
  const summaries: Record<string, string[]> = {
    "Not connected:": [],
    "Loading scheduled tasks on": [],
    "No tasks on": [],
  };
  for (const { environment, connected, pending, tasks, error } of states) {
    const label = settingsScopeEnvironmentLabel(environment, environments);
    if (!connected && !pending) {
      summaries["Not connected:"]!.push(
        `${label} (${connectionStatusTitle(environment.connection, messages)})`,
      );
    } else if (error !== null) {
      continue;
    } else if (!tasks) {
      if (!placeholder) summaries["Loading scheduled tasks on"]!.push(label);
    } else if (tasks.length === 0 && populated.length > 0) {
      summaries["No tasks on"]!.push(label);
    }
  }

  const failed = states.filter((state) => state.error !== null);
  const unreachable = loaded.length === 0 && failed.length === 0 && !loading;
  const empty = populated.length === 0 && loaded.length > 0 && !loading;
  const hiddenBySelection = loaded.some((state) => state.hasAnyTask);
  return (
    <>
      <SettingsGroup>
        {populated.map(({ environment, tasks, timeZone }) => {
          const { primary, secondary } = settingsScopeEnvironmentLabels(environment, environments);
          return (
            <div key={environment.environmentId} className="divide-y divide-border/50">
              <EnvironmentRow
                kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                label={primary}
                subtitle={
                  <ScheduledTaskEnvironmentSubtitle
                    environment={environment}
                    secondary={secondary}
                  />
                }
              >
                <ConnectionStatusDot
                  dotClassName={connectionPhaseDotClassName(environment.connection.phase)}
                  tooltipText={connectionStatusTitle(environment.connection, messages)}
                />
                <span className="text-xs text-muted-foreground">
                  {connectionStatusTitle(environment.connection, messages)}
                </span>
              </EnvironmentRow>
              {tasks?.map((task) => (
                <ScheduledTaskRow
                  key={task.id}
                  showRoutineStatus
                  environmentId={environment.environmentId}
                  task={task}
                  timeZone={timeZone}
                  onEdit={() => onEdit(environment.environmentId, task)}
                />
              ))}
            </div>
          );
        })}
        {taskId && linkedState?.tasks && linkedState.error === null && !linkedTask ? (
          <SettingsRow
            title={gt`Task unavailable`}
            description={gt`This task was deleted or belongs to a different project. Check your project filter.`}
            role="status"
          />
        ) : null}
        {placeholder ? <ScheduledTaskRowsSkeleton /> : null}
        {unreachable ? (
          <ComputerUnavailable
            environment={environments.find((entry) => entry.connection.phase === "offline") ?? null}
            none={gt`The scheduled tasks of these machines show here once one is back.`}
          />
        ) : null}
        {failed.map(({ environment }) => (
          <ScheduledTasksReadError
            key={environment.environmentId}
            environmentId={environment.environmentId}
            label={settingsScopeEnvironmentLabel(environment, environments)}
          />
        ))}
        {empty ? (
          <SettingsRow
            title={gt`No scheduled tasks`}
            description={gt`No tasks match this machine and project selection.`}
          />
        ) : null}
        {Object.entries(summaries).map(([label, entries]) => {
          if (entries.length === 0) return null;
          const summary = messages(
            SCOPE_SUMMARY_TEMPLATES[label]?.({ environments: entries.join(", ") }) ?? label,
          );
          return (
            <SharedTooltipTrigger
              key={label}
              render={
                <p
                  className="truncate px-3 py-2.5 text-xs text-muted-foreground sm:px-4"
                  role="status"
                />
              }
              label={summary}
            >
              {summary}
            </SharedTooltipTrigger>
          );
        })}
      </SettingsGroup>
      {empty && !hiddenBySelection && onUseTemplate ? (
        <ScheduledTaskTemplates onUseTemplate={onUseTemplate} />
      ) : null}
      {empty && !hiddenBySelection ? <ScheduledTaskRunTiles /> : null}
    </>
  );
}

/** A read that failed on a connected machine, named when the list covers several. */
function ScheduledTasksReadError({
  environmentId,
  label,
}: {
  readonly environmentId: EnvironmentId;
  readonly label?: string;
}) {
  const gt = useGT();
  const { error, isPending, refresh } = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
    useMessages(),
  );
  return (
    <SettingsRow
      role="status"
      title={
        label === undefined
          ? gt`Could not load scheduled tasks`
          : gt`Could not load scheduled tasks on ${{ label }}`
      }
      description={error}
      control={
        <Button size="xs" variant="outline" disabled={isPending} onClick={refresh}>
          <T>Try again</T>
        </Button>
      }
    />
  );
}

function ScheduledTaskEnvironmentSubtitle({
  environment,
  secondary,
}: {
  readonly environment: EnvironmentPresentation;
  readonly secondary: string;
}) {
  const transport = useEnvironmentTransportLabel(environment);
  return (
    <>
      {secondary && secondary !== transport ? (
        <span className="block truncate">{secondary}</span>
      ) : null}
      <span className="block truncate">{transport}</span>
    </>
  );
}

function ScheduledTaskEnvironmentSection({
  environment,
  taskId,
  onEdit,
  onUseTemplate,
}: {
  readonly environment: EnvironmentPresentation;
  readonly taskId?: ScheduledTaskId | undefined;
  readonly onEdit: (environmentId: EnvironmentId, task: ScheduledTask) => void;
  readonly onUseTemplate: ((template: Partial<DraftState>) => void) | undefined;
}) {
  const gt = useGT();
  const { scope } = useSettingsScope();
  const connected =
    environment.connection.phase === "connected" && environment.serverConfig !== null;
  const tasksQuery = useEnvironmentQuery(
    connected
      ? serverEnvironment.scheduledTasksLive({
          environmentId: environment.environmentId,
          input: {},
        })
      : null,
    useMessages(),
  );
  const tasks = tasksQuery.data?.tasks.filter((task) =>
    matchesScheduledTaskScope(scope, environment.environmentId, task.projectId),
  );
  const hasAnyTask = (tasksQuery.data?.tasks.length ?? 0) > 0;
  const linkedTask = tasks?.find((task) => task.id === taskId);
  return (
    <>
      <SettingsSection
        title={environment.label}
        hideTitle
        icon={
          <EnvironmentMachineIcon
            kind={resolveEnvironmentMachineKind(environment.serverConfig)}
            className="size-3.5"
          />
        }
      >
        {!connected ? (
          <ComputerUnavailable
            environment={environment}
            offline={gt`Its scheduled tasks show here again once it is back.`}
            loading={<ScheduledTaskRowsSkeleton />}
          />
        ) : tasksQuery.error ? (
          <ScheduledTasksReadError environmentId={environment.environmentId} />
        ) : !tasks ? (
          <ScheduledTaskRowsSkeleton />
        ) : (
          <>
            {taskId && !linkedTask ? (
              <SettingsRow
                title={gt`Task unavailable`}
                description={gt`This task was deleted or belongs to a different project. Check your project filter.`}
                role="status"
              />
            ) : null}
            {tasks.length === 0 && hasAnyTask ? (
              <SettingsRow
                title={gt`No scheduled tasks`}
                description={gt`No tasks match this machine and project selection.`}
              />
            ) : tasks.length === 0 ? (
              <PageEmptyState
                className="py-8"
                icon={<CalendarClockIcon />}
                title={gt`No scheduled tasks yet`}
                description={gt`A task runs a prompt on a schedule, in a project checkout or a new worktree, and shows up in the sidebar as a thread when it runs.`}
              />
            ) : (
              tasks.map((task) => (
                <ScheduledTaskRow
                  key={task.id}
                  showRoutineStatus
                  environmentId={environment.environmentId}
                  task={task}
                  timeZone={tasksQuery.data?.timeZone}
                  onEdit={() => onEdit(environment.environmentId, task)}
                />
              ))
            )}
          </>
        )}
      </SettingsSection>
      {connected && !tasksQuery.error && tasks?.length === 0 && !hasAnyTask && onUseTemplate ? (
        <ScheduledTaskTemplates onUseTemplate={onUseTemplate} />
      ) : null}
      {connected && !tasksQuery.error && tasks?.length === 0 && !hasAnyTask ? (
        <ScheduledTaskRunTiles />
      ) : null}
    </>
  );
}

function ScheduledTaskTemplates({
  onUseTemplate,
}: {
  readonly onUseTemplate: (template: Partial<DraftState>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  return (
    <PageEmptyTiles title={gt`Start from an example`} wide>
      {SCHEDULED_TASK_TEMPLATES.map((template) => (
        <PageEmptyTile
          key={template.id}
          icon={TASK_TEMPLATE_ICONS[template.id]}
          title={messages(template.title)}
          description={messages(template.description)}
          aside={<Badge variant="secondary">{messages(template.badge)}</Badge>}
        >
          <Button
            size="xs"
            variant="ghost"
            onClick={() =>
              onUseTemplate({
                ...templateDraft(template),
                title: messages(template.title),
                prompt: template.description,
              })
            }
          >
            <T>Use template</T>
            <ArrowRightIcon />
          </Button>
        </PageEmptyTile>
      ))}
    </PageEmptyTiles>
  );
}

function ScheduledTaskRunTiles() {
  const gt = useGT();
  return (
    <PageEmptyTiles title={gt`How a run works`} wide>
      <PageEmptyTile
        icon={<AlarmClockIcon />}
        title={gt`On schedule`}
        description={gt`The task starts at its time as long as its machine is on.`}
      />
      <PageEmptyTile
        icon={<GitBranchIcon />}
        title={gt`In its workspace`}
        description={gt`A project checkout or a fresh worktree, with the model you chose.`}
      />
      <PageEmptyTile
        icon={<MessageSquareIcon />}
        title={gt`As a thread`}
        description={gt`It lands in the sidebar as a thread, like any other run.`}
      />
    </PageEmptyTiles>
  );
}

const SKELETON_ROWS = [0, 1] as const;

function ScheduledTaskRowsSkeleton() {
  const gt = useGT();
  return (
    <div
      role="status"
      aria-label={gt`Loading scheduled tasks…`}
      className="divide-y divide-border/50"
    >
      {SKELETON_ROWS.map((row) => (
        <div
          key={row}
          aria-hidden
          className="flex items-center justify-between gap-3 px-3 py-3 sm:px-4"
        >
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton shape="pill" className="h-4 w-40" />
            <Skeleton shape="pill" className="h-3 w-full max-w-sm" />
            <Skeleton shape="pill" className="h-3 w-48" />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Skeleton shape="pill" className="h-5 w-9" />
            <Skeleton className="size-7" />
          </div>
        </div>
      ))}
    </div>
  );
}

<<<<<<< refs/up/ours
function useRoutineStatus(task: ScheduledTask | null) {
  const messages = useMessages();
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  if (!task?.botId) return null;
  const format = (at: string, timeOnly = false) =>
    timeOnly
      ? formatShortTimestamp(at, timestampFormat)
      : formatDateTimeTimestamp(at, timestampFormat);
  const watch = botWatchOutcome(task, format, messages);
  const check = task.matterTrigger?.type === "gmail" || task.matterTrigger?.type === "watch";
  const time = task.nextRunAt && format(task.nextRunAt);
  const next =
    task.blockedByPolicy ??
    (!task.enabled
      ? gt`Paused`
      : task.schedule.type === "webhook"
        ? gt`Listening`
        : check
          ? time
            ? gt`Next check ${{ time }}`
            : gt`No further check scheduled`
          : time
            ? gt`Next run ${{ time }}`
            : gt`No further run scheduled`);
  const activity = watch?.issues.length
    ? watch.activity
    : [watch?.label, watch?.details].filter(Boolean).join(" · ");
  const turn = task.matterWatch?.lastTurn?.status;
  return {
    next,
    confirmRun:
      watch?.failed ||
      task.lastRunStatus === "running" ||
      turn === "accepted" ||
      turn === "dispatching",
    evidence: watch ? (
      <div className="min-w-0 basis-full wrap-anywhere">
        {watch.issues.map((issue) => (
          <div key={issue.kind}>
            <span className={issue.recovered ? "text-foreground" : "text-destructive"}>
              {issue.label}
            </span>
            {issue.date ? (
              <>
                {" "}
                · <span className="whitespace-nowrap">{issue.date}</span>
              </>
            ) : null}
            {issue.history ? <div>{issue.history}</div> : null}
            {issue.error ? ` · ${issue.error}` : null}
          </div>
        ))}
        {activity ? <div>{activity}</div> : null}
      </div>
    ) : null,
  };
}

export function ScheduledTaskRow({
  showRoutineStatus = false,
||||||| refs/up/base
function ScheduledTaskRow({
=======
function taskActionsId(environmentId: EnvironmentId, taskId: ScheduledTaskId) {
  return `scheduled-task-actions-${environmentId}:${taskId}`;
}

function ScheduledTaskRow({
>>>>>>> refs/up/theirs
  environmentId,
  task,
  timeZone,
  onEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly timeZone: string | undefined;
  /** The bot page renders its own review controls and evidence below this row. */
  readonly showRoutineStatus?: boolean;
  readonly onEdit: () => void;
}) {
  const messages = useMessages();
  const locale = useLocale();
  const gt = useGT();
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const [busy, setBusy] = useState(false);
  const [deliveriesOpen, setDeliveriesOpen] = useState(false);
  const isWebhook = task.schedule.type === "webhook";
  const isGmail = task.matterTrigger?.type === "gmail";
  const matterLabel = useMatterRoutineLabel(task);
  const routine = useRoutineStatus(task);
  const count = task.matterInputs?.files.length ?? 0;
  const evidence = showRoutineStatus && routine?.evidence;
  const runStatus = reportedScheduledRunStatus(task);
  const toggle = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    label: "scheduled task enabled",
  });
  const run = useAtomCommand(serverEnvironment.runScheduledTaskNow, {
    label: "scheduled task run now",
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, {
    label: "scheduled task delete",
  });
  const canRun = useStableCallback((before: ScheduledTask) => {
    if (!before.matterInputs && !task.matterInputs) return true;
    if (routineBindingChanged(before, task) || task.matterInputs?.invalid) return false;
    if (!task.matterInputs?.files.length) return true;
    const host = readEnvironment(environmentId);
    return (
      host?.connection.phase === "connected" &&
      host.serverConfig?.environment.capabilities.matterRoutineInputs === true &&
      readEnvironmentScope(environmentId, AuthOrchestrationReadScope)
    );
  });
  const act = async (action: "toggle" | "run" | "delete") => {
    if (busy || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    if (action === "run" && (count > 0 || routine?.confirmRun)) {
      const title = isGmail
        ? gt`Check “${{ title: task.title }}” now?`
        : gt`Run “${{ title: task.title }}” now?`;
      const warning =
        count > 0
          ? gt`This run will copy the saved versions into the bot’s main chat. Anyone who can read the chat can read the copies. The bot may repeat work it already started.`
          : isGmail
            ? gt`Checking Gmail can start a new run. The bot may repeat work it already started.`
            : gt`The bot may have completed part of this task. A new run could repeat that work.`;
      const message = `${title}\n${warning}`;
      const confirmed =
        (await requestConfirmDialog(message, {
          confirmLabel: isGmail ? gt`Check now` : gt`Run now`,
        })) ?? window.confirm(message);
      if (!confirmed || !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) return;
    }
    if (action === "delete") {
      const message = `${gt`Delete "${{ title: task.title }}"?`}\n${gt`This cannot be undone.`}`;
      const confirmed =
        (await requestConfirmDialog(message, { variant: "destructive" })) ??
        window.confirm(message);
      if (!confirmed) return;
    }
    if ((action === "run" || (action === "toggle" && !task.enabled)) && !canRun(task)) return;
    setBusy(true);
    const result =
      action === "toggle"
        ? await toggle({ environmentId, input: { id: task.id, enabled: !task.enabled } })
        : action === "run"
          ? await runScheduledTaskOnce(run, environmentId, task.id)
          : await remove({ environmentId, input: { id: task.id } });
    setBusy(false);
    // A lost answer is not a failure: the machine may have started it.
    if (action === "run" && result._tag === "Failure" && isAtomCommandOutcomeUnknown(result)) {
      const machine = readEnvironment(environmentId)?.label ?? environmentId;
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: task.title,
          description: commandErrorText(machine, result, await getMessages()),
        }),
      );
    } else if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not update scheduled task`,
          description: atomCommandFailureMessage(result, await getMessages()),
        }),
      );
    }
  };
  return (
    <SettingsRow
      title={<span dir={textDirection(task.title)}>{task.title}</span>}
      description={
        <span dir="auto" className="line-clamp-2">
          {task.prompt}
        </span>
      }
      status={
        <div className="flex flex-wrap items-center gap-2">
          <span>
            {matterLabel ??
              scheduleLabel(
                task.schedule,
                timestampFormat,
                timeZone,
                task.nextRunAt,
                messages,
                locale,
              )}{" "}
            ·{" "}
            {showRoutineStatus && routine ? (
              routine.next
            ) : task.blockedByPolicy !== undefined ? (
              task.blockedByPolicy
            ) : !task.enabled ? (
              gt`Paused`
            ) : isWebhook ? (
              gt`Listening`
            ) : task.nextRunAt ? (
              <T>
                Next run <ScheduledRelativeLabel value={task.nextRunAt} />
              </T>
            ) : (
              gt`Not scheduled`
            )}
          </span>
          {task.matterInputs?.invalid ? (
            <span className="text-destructive">{gt`Saved inputs need attention`}</span>
          ) : count ? (
            <span>{gt`${plural({ count }, { one: part`${{ count }} saved input`, other: part`${{ count }} saved inputs` })}`}</span>
          ) : null}
          {runStatus === "queued" ? (
            <Badge variant="outline">{gt({ context: "scheduled task run status" })`Queued`}</Badge>
          ) : !evidence && runStatus !== "never" ? (
            <Badge variant={statusVariant(runStatus)}>
              {messages(RUN_STATUS_LABELS[runStatus])}
            </Badge>
          ) : null}
          {task.threadId !== null && scheduledTaskThreadMode(task) !== "new_thread" ? (
            <ScheduledTaskThreadLink
              environmentId={environmentId}
              reference={{ threadId: task.threadId }}
            />
          ) : null}
          {task.createdFrom && task.createdFrom.threadId !== task.threadId ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <T>
                Scheduled by{" "}
                <Var>
                  <ScheduledTaskThreadLink
                    environmentId={environmentId}
                    reference={task.createdFrom}
                  />
                </Var>
              </T>
            </span>
          ) : null}
          {evidence ||
            (task.lastRunError ? (
              <span className="text-destructive">{task.lastRunError}</span>
            ) : null)}
        </div>
      }
      control={
        <div className="flex items-center gap-2">
          <Switch
            checked={task.enabled}
            disabled={busy || !canOperate || (!task.enabled && task.matterInputs?.invalid)}
            aria-label={gt`Enable ${{ title: task.title }}`}
            onCheckedChange={() => void act("toggle")}
          />
          <Menu>
            <MenuTrigger
              id={taskActionsId(environmentId, task.id)}
              render={
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={busy || !canOperate}
                  aria-label={gt`Actions for ${{ title: task.title }}`}
                />
              }
            >
              <MoreHorizontalIcon className="size-4" />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={onEdit}>
                <PencilIcon />
                <T>Edit</T>
              </MenuItem>
              {isWebhook ? (
                <MenuItem onClick={() => setDeliveriesOpen(true)}>
                  <InboxIcon />
                  <T>Deliveries</T>
                </MenuItem>
              ) : isGmail && !task.enabled ? null : (
                <MenuItem
                  disabled={task.matterInputs?.invalid === true}
                  onClick={() => void act("run")}
                >
                  <PlayIcon />
                  {isGmail ? gt`Check now` : <T>Run now</T>}
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem onClick={() => void act("delete")}>
                <Trash2Icon />
                <T context="verb, delete the scheduled task">Delete</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
          {deliveriesOpen ? (
            <WebhookDeliveriesDialog
              environmentId={environmentId}
              task={task}
              onClose={() => setDeliveriesOpen(false)}
            />
          ) : null}
        </div>
      }
    />
  );
}

const selectShellTitle = (shell: EnvironmentThreadShell | null) =>
  shell === null ? null : shell.title.trim();

function ScheduledTaskThreadLink({
  environmentId,
  reference,
}: {
  readonly environmentId: EnvironmentId;
  readonly reference: OrchestrationV2ThreadReference;
}) {
  const gt = useGT();
  const ref = threadReferenceRef(reference, environmentId);
  const title = useThreadTitle(ref, environmentId) || reference.title?.trim() || gt`Open thread`;
  const open = useLinkedThreadOpen(environmentId, ref.environmentId);
  const linkProps = {
    className: "max-w-64 truncate underline underline-offset-2 hover:text-foreground",
    dir: textDirection(title),
  };
  return open === "direct" ? (
    <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(ref)} {...linkProps}>
      {title}
    </Link>
  ) : (
    <Link
      to="/linked/$viaEnvironmentId/$linkedEnvironmentId/$linkedThreadId"
      params={linkedThreadRouteParams({ viaEnvironmentId: environmentId, ...ref })}
      {...linkProps}
    >
      {title}
    </Link>
  );
}

function WebhookDeliveriesDialog({
  environmentId,
  task,
  onClose,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask;
  readonly onClose: () => void;
}) {
  const messages = useMessages();
  const gt = useGT();
  const deliveriesQuery = useEnvironmentQuery(
    serverEnvironment.scheduledTaskWebhookDeliveries({
      environmentId,
      input: { id: task.id, acceptAnyOutcome: true },
    }),
    messages,
  );
  const [selectedId, setSelectedId] = useState<ScheduledTaskWebhookDeliverySummary["id"] | null>(
    null,
  );
  const selectedQuery = useEnvironmentQuery(
    selectedId === null
      ? null
      : serverEnvironment.scheduledTaskWebhookDelivery({
          environmentId,
          input: { id: task.id, deliveryId: selectedId, acceptAnyOutcome: true },
        }),
    messages,
  );
  const deliveries = deliveriesQuery.data?.deliveries ?? null;
  const selected = selectedQuery.data?.delivery ?? null;
  const error = selectedId === null ? deliveriesQuery.error : selectedQuery.error;
  const taskTitle = <bdi dir={textDirection(task.title)}>{task.title}</bdi>;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>
              Deliveries · <Var>{taskTitle}</Var>
            </T>
          </DialogTitle>
          <DialogDescription>
            <T>Recent requests to this task's webhook URL.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          {selectedId !== null && selected === null && selectedQuery.error === null ? (
            <p className="text-sm text-muted-foreground" role="status">
              <T>Loading delivery…</T>
            </p>
          ) : selected ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge
                  variant={deliveryOutcomeVariant(
                    selected.pendingWindow ? "coalesced" : selected.outcome,
                  )}
                >
                  {webhookDeliveryLabel(selected, messages)}
                </Badge>
                <span>
                  {selected.method} · <ScheduledRelativeLabel value={selected.receivedAt} />
                </span>
                {selected.signatureVerified ? (
                  <span className="text-muted-foreground">
                    <T>Signature verified</T>
                  </span>
                ) : null}
              </div>
              {selected.error ? (
                <p
                  className={
                    selected.outcome === "filtered"
                      ? "text-sm text-muted-foreground"
                      : "text-sm text-destructive"
                  }
                >
                  {selected.error}
                </p>
              ) : null}
              <DeliveryBlock
                title={selected.pendingWindow ? gt`Scheduled run` : gt`Prompt sent to the agent`}
              >
                {selected.renderedPrompt ??
                  (selected.pendingWindow
                    ? gt`Run scheduled when the window closes; no run started yet.`
                    : gt`No run was started for this request.`)}
              </DeliveryBlock>
              {selected.missingFields.length > 0 ? (
                <p className="text-sm text-muted-foreground">
                  {gt`Empty placeholders: ${{ fields: selected.missingFields.join(", ") }}`}
                </p>
              ) : null}
              <DeliveryBlock title={gt`Headers`}>
                {Object.entries(selected.headers)
                  .map(([name, value]) => `${name}: ${value}`)
                  .join("\n")}
              </DeliveryBlock>
              {selected.query ? (
                <DeliveryBlock title={gt`Query`}>{selected.query}</DeliveryBlock>
              ) : null}
              <DeliveryBlock title={selected.bodyTruncated ? gt`Body (truncated)` : gt`Body`}>
                {selected.body || gt`(empty)`}
              </DeliveryBlock>
            </div>
          ) : selectedId !== null ? null : deliveries === null ? (
            <p className="text-sm text-muted-foreground" role="status">
              <T>Loading deliveries…</T>
            </p>
          ) : deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>No requests yet.</T>
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {deliveries.map((delivery) => (
                <li key={delivery.id}>
                  <button
                    type="button"
                    className="flex w-full flex-wrap items-center gap-2 py-2 text-left text-sm hover:bg-accent/40"
                    onClick={() => setSelectedId(delivery.id)}
                  >
                    <Badge
                      variant={deliveryOutcomeVariant(
                        delivery.pendingWindow ? "coalesced" : delivery.outcome,
                      )}
                    >
                      {webhookDeliveryLabel(delivery, messages)}
                    </Badge>
                    <span>{delivery.method}</span>
                    <span className="text-muted-foreground">
                      <ScheduledRelativeLabel value={delivery.receivedAt} />
                    </span>
                    {delivery.outcome === "filtered" && delivery.error ? (
                      <span className="text-muted-foreground">{delivery.error}</span>
                    ) : null}
                    {delivery.missingFields.length > 0 ? (
                      <span className="text-muted-foreground">
                        {gt`${plural(
                          { count: delivery.missingFields.length },
                          {
                            one: part`${{ count: delivery.missingFields.length }} empty placeholder`,
                            other: part`${{ count: delivery.missingFields.length }} empty placeholders`,
                          },
                        )}`}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          {selectedId !== null ? (
            <Button variant="outline" size="sm" onClick={() => setSelectedId(null)}>
              <T>Back</T>
            </Button>
          ) : (
            <Button
              variant="outline"
              size="sm"
              disabled={deliveriesQuery.isPending}
              onClick={deliveriesQuery.refresh}
            >
              <T>Refresh</T>
            </Button>
          )}
          <DialogClose render={<Button size="sm" />}>
            <T>Done</T>
          </DialogClose>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function DeliveryBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <Label>{title}</Label>
      <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-all">
        {children}
      </pre>
    </div>
  );
}

function WebhookEndpointField({
  environmentId,
  task,
}: {
  readonly environmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const canRotate = useAtomValue(
    serverEnvironment.rotateScheduledTaskWebhookToken.permissionAtom(environmentId),
  );
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "webhook URL",
      unavailableMessage: msg("Clipboard API is unavailable while copying webhook URL."),
      failureMessage: msg("Failed to copy webhook URL to the clipboard."),
    },
  });
  const rotate = useAtomCommand(serverEnvironment.rotateScheduledTaskWebhookToken, {
    label: "scheduled task rotate webhook token",
  });
  const [rotating, setRotating] = useState(false);
  const endpoint = task?.webhook;
  if (!task || !endpoint) {
    return (
      <p className="text-sm text-muted-foreground">
        <T>The URL appears after you save.</T>
      </p>
    );
  }
  const {
    address: url,
    copyable,
    note,
  } = webhookAddress(endpoint, httpBaseUrl, hasCloudPublicConfig(), messages);
  const rotateUrl = async () => {
    const confirmed =
      (await requestConfirmDialog(
        `${gt`Rotate this webhook URL?`}\n${gt`The current URL stops working.`}`,
        {
          variant: "destructive",
        },
      )) ?? window.confirm(gt`Rotate this webhook URL? The current URL stops working.`);
    if (!confirmed) return;
    setRotating(true);
    const result = await rotate({ environmentId, input: { id: task.id } });
    setRotating(false);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Could not rotate webhook URL`,
          description: atomCommandFailureMessage(result, await getMessages()),
        }),
      );
    }
  };
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        {task.botId ? (
          <span className="min-w-0 flex-1 text-sm">{gt`Webhook URL`}</span>
        ) : (
          <Input
            readOnly
            aria-label={gt`Webhook URL`}
            value={url}
            onFocus={(event) => event.currentTarget.select()}
          />
        )}
        <Button
          size="sm"
          variant="outline"
          type="button"
          disabled={!copyable}
          onClick={() => copyToClipboard(url, undefined)}
        >
          <CopyIcon />
          {isCopied ? gt`Copied` : gt`Copy`}
        </Button>
        <Button
          size="sm"
          variant="outline"
          type="button"
          disabled={rotating || !canRotate}
          onClick={() => void rotateUrl()}
        >
          <T context="verb, replace the webhook URL">Rotate</T>
        </Button>
      </div>
      {note !== null ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      {endpoint.url !== null ? <WebhookDeliveryMode environmentId={environmentId} /> : null}
    </div>
  );
}

function WebhookDeliveryMode({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const cloudLink = usePrimaryCloudLinkState();
  if (cloudLink.target?.environmentId !== environmentId || cloudLink.data === null) return null;
  return (
    <p className="text-xs text-muted-foreground">
      {cloudLink.data.holdWebhooksWhileOffline
        ? gt`Held for up to 24 hours while this environment is offline. `
        : gt`Forwarded live. Requests fail while this environment is offline. `}
      <Link to="/settings/access" className="underline underline-offset-2">
        <T>Change in Sharing & access</T>
      </Link>
    </p>
  );
}

<<<<<<< refs/up/ours
export function ScheduledTaskEditorDialog({
||||||| refs/up/base
function ScheduledTaskEditorDialog({
=======
function ScheduledTaskEditorDialog({
  finalFocus,
>>>>>>> refs/up/theirs
  initialEnvironmentId,
  task: initialTask,
  bot,
  template,
  onClose,
}: {
  readonly finalFocus: (() => boolean) | undefined;
  readonly initialEnvironmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  /** Matter: a bot's routine runs in its main thread, which the server binds. */
  readonly bot?: ScheduledTaskBot | undefined;
  readonly template?: Partial<DraftState> | undefined;
  readonly onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [task] = useState(initialTask);
  return (
    <Dialog
      open
      // A stray click outside would discard the unsaved draft; Escape and Cancel still close it.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      {/* The form owns the draft so a keystroke re-renders it, not the dialog chrome. */}
      <DialogPopup className="max-w-xl" {...(finalFocus && { finalFocus })}>
        <ScheduledTaskEditorForm
          initialEnvironmentId={initialEnvironmentId}
          task={task}
          bot={bot ?? scheduledTaskBot(task)}
          template={template}
          saving={saving}
          onSavingChange={setSaving}
          onClose={onClose}
        />
      </DialogPopup>
    </Dialog>
  );
}

const THREAD_MODE_LABELS: Record<ScheduledTaskThreadMode, string> = {
  new_thread: msg("New thread each run"),
  continue: msg("One thread, continuing the conversation"),
  fresh_session: msg("One thread, fresh session each run"),
};

function useScheduledTaskThreadTitle(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): string | null {
  const ref = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const shellTitle = useQuietThreadShellSelector(ref, selectShellTitle);
  // The shell can omit older settled threads; their family read still carries the row.
  const family = useEnvironmentQuery(
    ref !== null && shellTitle === null
      ? threadFamilies.familyAtom(environmentId, ref.threadId)
      : null,
  );
  return (
    shellTitle ?? family.data?.threads.find((row) => row.id === threadId)?.title.trim() ?? null
  );
}

/** A bot routine's editor reads the bound thread's source, handoff and model. */
function useScheduledTaskThread(environmentId: EnvironmentId, threadId: ThreadId | null) {
  const ref = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const shell = useQuietThreadShell(ref);
  // The shell can omit older settled threads; their family read still carries the row.
  const family = useEnvironmentQuery(
    ref !== null && shell === null ? threadFamilies.familyAtom(environmentId, ref.threadId) : null,
  );
  return shell ?? family.data?.threads.find((row) => row.id === threadId) ?? null;
}

function ScheduledTaskDestination({
  environmentId,
  projectId,
  threadId,
  threadMode,
  disabled,
  onSelect,
  onThreadModeChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: string;
  readonly threadId: ThreadId | null;
  readonly threadMode: ScheduledTaskThreadMode;
  readonly disabled: boolean;
  readonly onSelect: (threadId: ThreadId) => void;
  /** Absent on servers that predate thread modes. */
  readonly onThreadModeChange: ((mode: ScheduledTaskThreadMode) => void) | undefined;
}) {
  const messages = useMessages();
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const ref = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const threadTitle = useScheduledTaskThreadTitle(environmentId, threadId);
  const currentLabel =
    ref !== null
      ? threadTitle || gt`Thread ${{ id: ref.threadId }}`
      : threadMode === "new_thread"
        ? gt`New thread each run`
        : gt`Started by the first run`;
  const shells = useDestinationThreadShells(open);
  // Mounts older settled threads matching the query, which shells may leave out.
  useThreadSearch(open && projectId ? [environmentId] : [], query, {
    titlesOnly: true,
    ...(projectId
      ? { projectIdsByEnvironment: { [environmentId]: [projectId as ProjectId] } }
      : {}),
  });
  // Matter: room discussion threads belong to their room, never to a task.
  const rows = scheduledTaskDestinationRows(
    shells.filter((shell) => !shell.id.startsWith(MATTER_ROOM_THREAD_PREFIX)),
    {
      environmentId,
      projectId,
      current: threadId === null ? null : { id: threadId, title: currentLabel },
      query,
      untitledTitle: gt`Untitled thread`,
    },
  );
  const items = rows.map((row) => row.id);
  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setQuery("");
  };
  const detail =
    threadMode === "new_thread"
      ? gt`Each run starts a new thread with the workspace and model below.`
      : ref === null
        ? threadMode === "continue"
          ? gt`The first run starts a thread with the workspace and model below. Later runs continue that conversation.`
          : gt`The first run starts a thread with the workspace and model below. Later runs post there, each in a fresh session without earlier runs' context.`
        : threadMode === "continue"
          ? gt`Each run continues this conversation, in its workspace and with its current model.`
          : gt`Each run starts a fresh session in this thread, without earlier runs' context.`;
  return (
    <Field label={gt`Destination`} htmlFor="scheduled-task-destination">
      {onThreadModeChange ? (
        <Select
          value={threadMode}
          onValueChange={(value) => onThreadModeChange(value as ScheduledTaskThreadMode)}
        >
          <SelectTrigger size="sm" id="scheduled-task-destination">
            <SelectValue>{messages(THREAD_MODE_LABELS[threadMode])}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {(Object.keys(THREAD_MODE_LABELS) as ScheduledTaskThreadMode[]).map((mode) => (
              <SelectItem key={mode} value={mode}>
                {messages(THREAD_MODE_LABELS[mode])}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
      {threadMode !== "new_thread" ? (
        <Combobox
          items={items}
          filteredItems={items}
          filter={null}
          autoHighlight
          open={open && !disabled}
          onOpenChange={handleOpenChange}
          value={threadId}
          onValueChange={(value) => {
            if (value !== null && value !== threadId) onSelect(value);
            handleOpenChange(false);
          }}
        >
          <ComboboxTrigger
            id={
              onThreadModeChange
                ? "scheduled-task-destination-thread"
                : "scheduled-task-destination"
            }
            aria-label={onThreadModeChange ? gt`Destination thread` : undefined}
            disabled={disabled}
            render={<Button variant="outline" size="sm" />}
            className="w-full justify-between"
          >
            <MessageSquareIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-left" dir={textDirection(currentLabel)}>
              {currentLabel}
            </span>
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          </ComboboxTrigger>
          <ComboboxPopup align="start" side="bottom" className="w-80">
            <ComboboxSearchInput
              aria-label={gt`Search threads`}
              placeholder={gt`Search all threads...`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <ComboboxEmpty>
              <T>No threads found.</T>
            </ComboboxEmpty>
            <ComboboxList scrollAreaClassName="max-h-72">
              {rows.map((row, index) => (
                <ComboboxItem key={row.id} index={index} value={row.id}>
                  <span className="block truncate" dir={textDirection(row.title)}>
                    {row.title}
                  </span>
                </ComboboxItem>
              ))}
            </ComboboxList>
          </ComboboxPopup>
        </Combobox>
      ) : null}
      <div className="space-y-1 text-sm">
        <p className="text-muted-foreground">{detail}</p>
        {threadMode !== "new_thread" ? (
          <p className="text-muted-foreground">
            <T>Deleting the thread also deletes this task.</T>
          </p>
        ) : null}
      </div>
    </Field>
  );
}

type ScheduledTaskBot = {
  readonly id: string;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly starter?: BotRoutineStarter;
};

function ScheduleGroup({ hidden, children }: { hidden?: boolean; children: ReactNode }) {
  // An internal event uses a webhook schedule, but must never mount its public URL controls.
  if (hidden) return null;
  return (
    <div data-mns-form-block="" data-mns-schedule="" className="space-y-3">
      {children}
    </div>
  );
}

function ScheduledTaskEditorForm({
  initialEnvironmentId,
  task,
  bot,
  template,
  saving,
  onSavingChange: setSaving,
  onClose,
}: {
  readonly initialEnvironmentId: EnvironmentId;
  readonly task: ScheduledTask | null;
  readonly bot?: ScheduledTaskBot | undefined;
  readonly template?: Partial<DraftState> | undefined;
  readonly saving: boolean;
  readonly onSavingChange: (saving: boolean) => void;
  readonly onClose: () => void;
}) {
  const messages = useMessages();
  const locale = useLocale();
  const gt = useGT();
  const { scope, connectedEnvironments } = useSettingsScope();
  const [environmentId, setEnvironmentId] = useState(initialEnvironmentId);
  const environment = useEnvironment(environmentId);
  // Older servers reject one-time schedules, so offer Once only where it can save.
  const offersOnce =
    environment?.serverConfig?.environment.capabilities.oneTimeSchedules === true ||
    task?.schedule.type === "once";
  const offersThreadModes =
    environment?.serverConfig?.environment.capabilities.scheduledTaskThreadModes === true;
  const offersGateScripts =
    environment?.serverConfig?.environment.capabilities.scheduledTaskGateScripts === true;
  const connected =
    environment?.connection.phase === "connected" && environment.serverConfig !== null;
  const tasksQuery = useEnvironmentQuery(
    connected ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} }) : null,
    messages,
  );
  const allProjects = useProjects();
  const projectsOn = (id: EnvironmentId) =>
    allProjects.filter(
      (project) => project.environmentId === id && matchesScheduledTaskScope(scope, id, project.id),
    );
  const scopedProjects = projectsOn(environmentId);
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const canOperate = useAtomValue(
    serverEnvironment.upsertScheduledTask.permissionAtom(environmentId),
  );
  const upsertTask = useAtomCommand(serverEnvironment.upsertScheduledTask, {
    label: "scheduled task upsert",
  });
  const upsertWithInputs = useAtomCommand(serverEnvironment.upsertScheduledTaskWithInputs, {
    label: "scheduled task with saved inputs",
  });
  const managedPolicy = useManagedPolicy(environmentId);
  const webhookDenial = managedCapabilityDenial(managedPolicy, "webhookTasks", messages);
<<<<<<< refs/up/ours
  const starter = task === null ? bot?.starter : undefined;
  const [draft, setDraft] = useState<DraftState>(() =>
    task
||||||| refs/up/base
  const [draft, setDraft] = useState<DraftState>(() =>
    task
=======
  const [session, setSession] = useState(() => {
    const opened: DraftState = task
>>>>>>> refs/up/theirs
      ? taskToDraft(task)
<<<<<<< refs/up/ours
      : bot
        ? {
            ...EMPTY_DRAFT,
            projectId: bot.projectId,
            threadId: bot.threadId,
            threadMode: "continue",
            // A bot continues its own thread. It has no worktree picker or base branch to load.
            workspaceMode: "root",
            title: starter?.title ?? "",
            timeOfDay: starter?.trigger === "crew" ? "16:00" : EMPTY_DRAFT.timeOfDay,
            prompt: starter?.prompt ?? "",
            scheduleMode:
              starter?.trigger === "blockers"
                ? "webhook"
                : starter?.trigger === "gmail"
                  ? "interval"
                  : "fixed",
            intervalMinutes: starter?.trigger === "gmail" ? "60" : EMPTY_DRAFT.intervalMinutes,
          }
        : {
            ...EMPTY_DRAFT,
            ...template,
            projectId: defaultScheduledTaskProjectId(scopedProjects, scope),
          },
  );
  const [matter, setMatter] = useState(() => {
    const trigger = routineTriggerDraft(task);
    if (starter?.trigger === "gmail")
      return { ...trigger, kind: "gmail" as const, gmail: starter.email };
    if (starter?.trigger === "blockers") {
      return {
        ...trigger,
        kind: "event" as const,
        projectOnly: true,
        events: new Set(["thread.failed", "thread.needs_input", "pull_request.changed"] as const),
      };
    }
    return trigger;
  });
||||||| refs/up/base
      : {
          ...EMPTY_DRAFT,
          ...template,
          projectId: defaultScheduledTaskProjectId(scopedProjects, scope),
        },
  );
=======
      : {
          ...EMPTY_DRAFT,
          ...template,
          projectId: defaultScheduledTaskProjectId(scopedProjects, scope),
        };
    return { task, base: opened, draft: opened };
  });
  const { base, draft } = session;
  const setDraft = (update: (current: DraftState) => DraftState) =>
    setSession((current) => ({ ...current, draft: update(current.draft) }));
  // Only a loaded list counts: while disconnected `liveTask` is the task as it was when opened.
  const updatedTask = tasksQuery.data?.tasks.find((entry) => entry.id === draft.editingId);
  if (updatedTask && updatedTask !== session.task) {
    setSession({ ...rebaseTaskDraft(session, updatedTask), task: updatedTask });
  }
>>>>>>> refs/up/theirs
  // Pinned first. The chosen project stays listed after it is archived.
  const projects = scopedProjects
    .filter(
      (project) =>
        project.archivedAt == null ||
        project.id === draft.projectId ||
        project.id === session.task?.projectId,
    )
    .sort((left, right) => Number(right.pinnedAt != null) - Number(left.pinnedAt != null));
  const submissionPending = useRef(false);
  const form = useRef<HTMLFieldSetElement>(null);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const editingTaskMissing =
    draft.editingId !== null &&
    tasksQuery.data !== null &&
    !tasksQuery.data.tasks.some((entry) => entry.id === draft.editingId);
  const runAtZone = scheduleTimeZoneLabel(tasksQuery.data?.timeZone);
  const liveTask = tasksQuery.data
    ? (tasksQuery.data.tasks.find((entry) => entry.id === draft.editingId) ?? null)
    : task;
  const bindingChanged = task && liveTask && routineBindingChanged(task, liveTask);
  const routineStatus = useRoutineStatus(
    liveTask && task?.createdAt === liveTask.createdAt && !bindingChanged ? liveTask : null,
  );
  const supportsGmailQuery =
    environment?.serverConfig?.environment.capabilities.matterGmailWatchQuery === true;
  const isRoutine = !!(bot || task?.botId || task?.matterTrigger);
  const routineError = bindingChanged
    ? gt`This routine changed. Reopen it to edit the latest settings.`
    : task &&
        isRoutine &&
        (!bot ||
          bot.id !== task.botId ||
          bot.threadId !== task.threadId ||
          bot.projectId !== task.projectId)
      ? gt`This routine needs its original bot and chat. Open it from the bot’s Routines page.`
      : task && !routineScheduleMatchesTrigger(task)
        ? gt`This routine’s schedule doesn’t match its trigger. Saving could remove its filters or signature.`
        : connected &&
            matter.kind === "gmail" &&
            !supportsGmailQuery &&
            (matter.gmailQuery ||
              (task?.matterTrigger?.type === "gmail" && task.matterTrigger.query))
          ? gt`Update this environment to save a filtered Gmail watch.`
          : null;
  const eventProject = task?.matterTrigger?.type === "event" ? task.matterTrigger.projectId : null;
  const lockedEventProject = eventProject && eventProject !== bot?.projectId ? eventProject : null;
  const usesWebhook =
    matter.kind === "event" || (matter.kind === "schedule" && draft.scheduleMode === "webhook");
  const webhookBlocked = usesWebhook && draft.enabled && webhookDenial !== undefined;
  const selectedProjectId = draft.projectId || projects[0]?.id || "";
  const selectedProject = projects.find((project) => project.id === selectedProjectId);
  const automaticBaseRef =
    !bot && draft.workspaceMode === "worktree" && !trimAsciiWhitespace(draft.baseRef);
  const automaticBaseRefs = usePaginatedBranches({
    environmentId,
    cwd: automaticBaseRef ? (selectedProject?.workspaceRoot ?? null) : null,
    query: "",
  });
  const worktreeBaseRef = scheduledTaskWorktreeBaseRef(draft.baseRef, automaticBaseRefs.refs);
  // Until the project's refs load, the automatic base would save as `main`. A failed lookup falls back to it.
  const automaticBaseRefLoading =
    automaticBaseRef &&
    selectedProject !== undefined &&
    automaticBaseRefs.data === null &&
    automaticBaseRefs.error === null;
  const instanceEntries = providerInstanceEntriesFor(
    providers,
    settings,
    selectedProject?.id ?? null,
  );

  const firstInstance = instanceEntries[0];
  const draftSelection = draft.modelSelection;
  const activeSelection =
    draftSelection &&
    instanceEntries.some((entry) => entry.instanceId === draftSelection.instanceId && entry.enabled)
      ? draftSelection
      : scheduledTaskDefaultModel({ settings, providers, managedPolicy }, selectedProject ?? null);
  const activeInstanceId =
    activeSelection?.instanceId ?? firstInstance?.instanceId ?? ("" as ProviderInstanceId);
  const activeModel = activeSelection?.model ?? "";
  const boundModelSelection = useThreadModelSelection(
    draft.threadId ? scopeThreadRef(environmentId, draft.threadId as ThreadId) : null,
  );
  const boundThread = useScheduledTaskThread(
    environmentId,
    draft.threadId ? (draft.threadId as ThreadId) : null,
  );
  const timed =
    timedRoutineTarget(task, bot, boundThread, draft, matter.kind) &&
    boundThread !== null &&
    boundThread.handoff?.state !== "departing" &&
    isMatterBotDirectChat(
      "source" in boundThread ? boundThread.source : boundThread,
      boundThread.id,
    );
  const inputs = useMatterRoutineInputs({
    environmentId,
    task,
    botId: timed ? bot?.id : undefined,
    supported: environment?.serverConfig?.environment.capabilities.matterRoutineInputs === true,
    stale: !!task && task.updatedAt !== liveTask?.updatedAt,
    available:
      timed &&
      connected &&
      canOperate &&
      !tasksQuery.error &&
      !editingTaskMissing &&
      !routineError &&
      !unconfirmed,
    saving,
  });
  // Bound runs use the thread's current model, so the locked picker shows that one.
  const shownSelection = draft.threadId
    ? boundModelSelection
    : { instanceId: activeInstanceId, model: activeModel };
  const shownInstanceId = shownSelection?.instanceId ?? activeInstanceId;
  const shownModel = shownSelection?.model ?? "";
  const activeEntry = instanceEntries.find((entry) => entry.instanceId === activeInstanceId);
  const modelOptionsByInstance = getCustomModelOptionsByInstance(
    settings,
    providers,
    shownInstanceId,
    shownModel,
    { keepHiddenSelection: true },
  );

  const reportFailure = (title: string, error: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, messages) ?? error.message)
            : String(error),
      }),
    );
  };

  const canSave =
    canOperate &&
    inputs.canSave &&
    !unconfirmed &&
    !saving &&
    !editingTaskMissing &&
    routineError === null &&
    connected &&
    tasksQuery.data !== null &&
    !automaticBaseRefLoading &&
    !webhookBlocked;
  const canSubmit = useStableCallback(
    () =>
      form.current !== null &&
      canSave &&
      readEnvironmentScope(environmentId, AuthOrchestrationOperateScope) &&
      (!inputs.required || inputs.isCurrent()),
  );
  const submit = async () => {
    if (submissionPending.current || !canSubmit()) return;
    const selection = bot
      ? (task?.modelSelection ?? boundThread?.modelSelection ?? null)
      : activeSelection;
    if (
      !draft.title.trim() ||
      !draft.prompt.trim() ||
      !projects.some((project) => project.id === selectedProjectId) ||
      selection === null
    ) {
      reportFailure(gt`Scheduled task is incomplete`, gt`Add a title, prompt, project, and model.`);
      return;
    }
    const sendWebhookSettings = cannotInheritWebhookSettings(
      base.scheduleMode === "webhook" ? "webhook" : undefined,
      liveTask?.schedule.type,
    );
    if (
      matter.kind === "schedule" &&
      draft.scheduleMode === "webhook" &&
      (sendWebhookSettings || webhookFilterDraftsChanged(draft.savedFilters, draft.filters))
    ) {
      const parsedFilters = parseWebhookFilterDrafts(draft.filters, messages);
      if ("error" in parsedFilters) {
        reportFailure(gt`Invalid filter`, parsedFilters.error);
        return;
      }
    }
    const schedule = bot
      ? routineScheduleFromDraft(draft, matter, task, messages, sendWebhookSettings)
      : scheduleFromDraft(draft, messages, sendWebhookSettings);
    if (schedule === null) {
      for (const error of scheduleDraftErrors(draft, messages))
        reportFailure(error.title, error.description);
      return;
    }
    const matterError =
      bot && (matter.kind !== "schedule" || schedule.type === "webhook")
        ? matterTriggerError(
            matter,
            draft.intervalMinutes,
            liveTask?.matterTrigger?.type === "webhook" && liveTask.matterTrigger.hasBearerSecret,
          )
        : null;
    if (matterError !== null) {
      reportFailure(gt`Routine trigger is incomplete`, messages(matterError));
      return;
    }
    if (
      schedule.type === "webhook" &&
      schedule.signature &&
      (!schedule.signature.header ||
        (!schedule.signature.secret &&
          !(liveTask?.schedule.type === "webhook" && liveTask.webhook?.hasSecret)))
    ) {
      reportFailure(gt`Signing secret is required`, gt`Enter the signature header and secret.`);
      return;
    }
    if (
      schedule.type === "interval" &&
      (!Number.isSafeInteger(schedule.everyMs) || schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS)
    ) {
      reportFailure(gt`Invalid interval`, gt`Enter an interval of at least one minute.`);
      return;
    }
    if (schedule.type === "once" && !offersOnce) {
      reportFailure(
        gt`Once is not available here`,
        gt`This environment runs an older T3 Code. Update it to schedule a one-time task, or pick another schedule.`,
      );
      return;
    }
    if (draft.workspaceMode === "existing_worktree" && !draft.existingWorktreePath.trim()) {
      reportFailure(gt`Checkout path is required`, gt`Enter the path of the checkout to run in.`);
      return;
    }
    const workspaceStrategy: OrchestrationV2ThreadLaunchWorkspaceStrategy =
      draft.workspaceMode === "root"
        ? { type: "root" }
        : draft.workspaceMode === "existing_worktree"
          ? { type: "existing_worktree", worktreePath: draft.existingWorktreePath.trim() }
          : {
              type: "worktree",
              baseRef: worktreeBaseRef,
              startFromOrigin: draft.startFromOrigin,
            };
    const input: ScheduledTaskUpsertInput = {
      ...(draft.editingId ? { id: draft.editingId as ScheduledTaskId, requireExisting: true } : {}),
      title: draft.title.trim(),
      prompt: draft.prompt.trim(),
      enabled: draft.enabled,
      schedule,
      projectId: selectedProjectId as ProjectId,
      threadId: draft.threadId ? (draft.threadId as ThreadId) : null,
      // A thread bound elsewhere during the edit is not the user's to drop.
      ...(draft.threadId === "" && base.threadId !== "" ? { unbindThread: true } : {}),
      ...(offersThreadModes ? { threadMode: draft.threadMode } : {}),
      // Only an edited mode is sent, so a stale form keeps a mode changed elsewhere.
<<<<<<< refs/up/ours
      ...(draft.sendMode === (task?.sendMode ?? "queue") ? {} : { sendMode: draft.sendMode }),
      workspaceStrategy: bot && task ? task.workspaceStrategy : workspaceStrategy,
||||||| refs/up/base
      ...(draft.sendMode === (task?.sendMode ?? "queue") ? {} : { sendMode: draft.sendMode }),
      workspaceStrategy,
=======
      ...(draft.sendMode === (liveTask?.sendMode ?? "queue") ? {} : { sendMode: draft.sendMode }),
      workspaceStrategy,
>>>>>>> refs/up/theirs
      modelSelection: selection,
      // Tasks have no mode picker; a mode above the administrator's ceiling would fail every run.
      runtimeMode:
        clampManagedRuntimeMode(environment?.serverConfig?.managedPolicy, draft.runtimeMode) ??
        draft.runtimeMode,
      interactionMode: draft.interactionMode,
      ...(offersGateScripts ? { gateScript: draft.gateScript.trim() || null } : {}),
      creationSource: "web",
      ...(bot
        ? {
            botId: bot.id,
            inChat: matter.kind === "watch" || matter.kind === "gmail" ? false : draft.inChat,
            matterTrigger: routineTriggerToSave(task, matter, schedule, bot.projectId),
          }
        : {}),
    };
    // Lock before React renders, and keep successful creates locked until the form closes.
    submissionPending.current = true;
    if (replacesRoutineTrigger(task, matter, draft.scheduleMode)) {
      const message = gt`Replace this routine’s trigger? Saving removes the current trigger and its filters or signing requirements.`;
      const confirmed =
        (await requestConfirmDialog(message, {
          variant: "destructive",
          confirmLabel: gt`Replace trigger`,
        })) ?? window.confirm(message);
      if (!confirmed || !canSubmit()) {
        submissionPending.current = false;
        return;
      }
    }
    const request = routineInputRequest(task, input, inputs.files);
    setSaving(true);
    const result = request
      ? await upsertWithInputs({ environmentId, input: request })
      : await upsertTask({ environmentId, input });
    if (!form.current) return;
    setSaving(false);
    if (
      request &&
      (!inputs.isCurrent() ||
        (result._tag === "Success" && !routineInputsConfirmed(request, result.value.task)))
    ) {
      setUnconfirmed(true);
      return;
    }
    if (result._tag === "Failure") {
      submissionPending.current = false;
      if (!isAtomCommandInterrupted(result)) {
        reportFailure(gt`Could not save scheduled task`, squashAtomCommandFailure(result));
      }
      return;
    }
    onClose();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {bot
            ? draft.editingId
              ? gt`Edit routine`
              : gt`New routine`
            : draft.editingId
              ? gt`Edit task`
              : gt`New task`}
        </DialogTitle>
        <DialogDescription>
          {bot ? (
            <T>Choose when the bot runs. Each run continues its chat.</T>
          ) : (
            <T>
              Run a prompt automatically on an interval, at a fixed time, once at a set date, or
              when a webhook is called.
            </T>
          )}
        </DialogDescription>
      </DialogHeader>

      <DialogPanel>
        {/* Fieldsets default to min-width: min-content, which lets one wide control widen the form past the dialog. */}
        <fieldset
          ref={form}
          data-mns-form=""
          disabled={saving || unconfirmed || routineError !== null}
          className="min-w-0 space-y-5"
        >
          {!connected ? (
            <p data-mns-form-note="error" className="text-sm text-destructive">
              <T>Reconnect this environment before saving.</T>
            </p>
          ) : null}
          <Field label={gt`Runs on`} htmlFor="scheduled-task-environment">
            <Select
              value={environmentId}
              disabled={task !== null || bot !== undefined || saving}
              onValueChange={(id) => {
                const next = connectedEnvironments.find((entry) => entry.environmentId === id);
                if (!next) return;
                setEnvironmentId(next.environmentId);
                setDraft((current) => ({
                  ...unbindDraftFromThread(current),
                  projectId: defaultScheduledTaskProjectId(projectsOn(next.environmentId), scope),
                  modelSelection: null,
                  baseRef: "",
                  startFromOrigin: true,
                  existingWorktreePath: "",
                }));
              }}
            >
              <SelectTrigger id="scheduled-task-environment" size="sm">
                <SelectValue>
                  <span className="flex items-center gap-2">
                    <EnvironmentMachineIcon
                      kind={resolveEnvironmentMachineKind(environment?.serverConfig ?? null)}
                      className="size-4"
                    />
                    <span dir={environment ? textDirection(environment.label) : undefined}>
                      {environment?.label ?? gt`Unavailable environment`}
                    </span>
                  </span>
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {connectedEnvironments.map((entry) => {
                  const { secondary } = settingsScopeEnvironmentLabels(
                    entry,
                    connectedEnvironments,
                  );
                  return (
                    <SelectItem
                      key={entry.environmentId}
                      value={entry.environmentId}
                      label={entry.label}
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <EnvironmentMachineIcon
                          kind={resolveEnvironmentMachineKind(entry.serverConfig)}
                          className="size-4"
                        />
                        <span className="min-w-0">
                          <span className="block truncate" dir={textDirection(entry.label)}>
                            {entry.label}
                          </span>
                          {secondary ? (
                            <span
                              dir="ltr"
                              className="block max-w-72 truncate text-xs text-muted-foreground"
                            >
                              {secondary}
                            </span>
                          ) : null}
                        </span>
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectPopup>
            </Select>
          </Field>
          {tasksQuery.error ? (
            <p className="text-sm text-destructive" role="status">
              {tasksQuery.error}
            </p>
          ) : null}
          {editingTaskMissing ? (
            <p className="text-xs text-destructive" role="status">
              <T>This scheduled task no longer exists.</T>
            </p>
          ) : null}
          {routineError ? (
            <p data-mns-form-note="error" className="text-sm text-destructive" role="status">
              {routineError}
            </p>
          ) : null}
          {routineStatus ? (
            <div
              data-mns-form-note=""
              className="flex items-start justify-between gap-3 text-xs text-muted-foreground"
            >
              <div className="min-w-0 flex-1">{routineStatus.evidence}</div>
              <span className="max-w-[45%] text-end">{routineStatus.next}</span>
            </div>
          ) : null}
          <Field label={gt`Name`} htmlFor="scheduled-task-title">
            <Input
              id="scheduled-task-title"
              dir={textDirection(draft.title)}
              placeholder={gt`e.g. Check for Sentry issues`}
              value={draft.title}
              onChange={(event) =>
                setDraft((current) => ({ ...current, title: event.target.value }))
              }
            />
          </Field>

          {/* Matter: a bot routine always continues the bot's own chat. */}
          {isRoutine ? (
            <Field label={gt`Destination`}>
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <LockKeyholeIcon className="size-3.5 shrink-0" />
                <span className="min-w-0 break-words">
                  {selectedProject?.title ?? selectedProjectId} ·{" "}
                  {boundThread?.title.trim() || bot?.id || task?.botId || draft.threadId}
                </span>
              </div>
            </Field>
<<<<<<< refs/up/ours
          ) : (
            <>
              <ScheduledTaskDestination
||||||| refs/up/base
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={gt`Project`} htmlFor="scheduled-task-project">
              <Select
                value={selectedProjectId}
                onValueChange={(projectId) =>
                  setDraft((current) => changeDraftProject(current, projectId ?? "", task))
                }
              >
                <SelectTrigger size="sm" id="scheduled-task-project">
                  <SelectValue
                    placeholder={gt`Select a project`}
                    dir={selectedProject ? textDirection(selectedProject.title) : undefined}
                  >
                    {selectedProject?.title}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id} label={project.title}>
                      <span className="block truncate" dir={textDirection(project.title)}>
                        {project.title}
                      </span>
                      {allProjects.some(
                        (other) =>
                          other.title === project.title &&
                          (other.environmentId !== project.environmentId ||
                            other.id !== project.id),
                      ) ? (
                        <span
                          dir="ltr"
                          className="block max-w-72 truncate text-xs text-muted-foreground"
                        >
                          {project.workspaceRoot}
                        </span>
                      ) : null}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>

            <Field label={gt`Workspace`} htmlFor="scheduled-task-workspace">
              <Select
                value={draft.workspaceMode}
                onValueChange={(value) =>
                  setDraft((current) => ({ ...current, workspaceMode: value as WorkspaceMode }))
                }
              >
                <SelectTrigger size="sm" id="scheduled-task-workspace">
                  <SelectValue>{messages(WORKSPACE_MODE_LABELS[draft.workspaceMode])}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="worktree">
                    <T>Create a new worktree</T>
                  </SelectItem>
                  <SelectItem value="root">
                    <T>Use the project checkout</T>
                  </SelectItem>
                  <SelectItem value="existing_worktree">
                    <T>Use a specific checkout</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            </Field>
          </div>

          {draft.workspaceMode === "worktree" ? (
            <Field label={gt`Base branch`} htmlFor="scheduled-task-base-ref">
              <WorktreeBaseBranchPicker
                key={`${environmentId}:${selectedProjectId}`}
                id="scheduled-task-base-ref"
=======
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={gt`Project`} htmlFor="scheduled-task-project">
              <Select
                value={selectedProjectId}
                onValueChange={(projectId) =>
                  setDraft((current) => changeDraftProject(current, projectId ?? "", session.task))
                }
              >
                <SelectTrigger size="sm" id="scheduled-task-project">
                  <SelectValue
                    placeholder={gt`Select a project`}
                    dir={selectedProject ? textDirection(selectedProject.title) : undefined}
                  >
                    {selectedProject?.title}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {projects.map((project) => (
                    <SelectItem key={project.id} value={project.id} label={project.title}>
                      <span className="block truncate" dir={textDirection(project.title)}>
                        {project.title}
                      </span>
                      {allProjects.some(
                        (other) =>
                          other.title === project.title &&
                          (other.environmentId !== project.environmentId ||
                            other.id !== project.id),
                      ) ? (
                        <span
                          dir="ltr"
                          className="block max-w-72 truncate text-xs text-muted-foreground"
                        >
                          {project.workspaceRoot}
                        </span>
                      ) : null}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </Field>

            <Field label={gt`Workspace`} htmlFor="scheduled-task-workspace">
              <Select
                value={draft.workspaceMode}
                onValueChange={(value) =>
                  setDraft((current) => ({ ...current, workspaceMode: value as WorkspaceMode }))
                }
              >
                <SelectTrigger size="sm" id="scheduled-task-workspace">
                  <SelectValue>{messages(WORKSPACE_MODE_LABELS[draft.workspaceMode])}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value="worktree">
                    <T>Create a new worktree</T>
                  </SelectItem>
                  <SelectItem value="root">
                    <T>Use the project checkout</T>
                  </SelectItem>
                  <SelectItem value="existing_worktree">
                    <T>Use a specific checkout</T>
                  </SelectItem>
                </SelectPopup>
              </Select>
            </Field>
          </div>

          {draft.workspaceMode === "worktree" ? (
            <Field label={gt`Base branch`} htmlFor="scheduled-task-base-ref">
              <WorktreeBaseBranchPicker
                key={`${environmentId}:${selectedProjectId}`}
                id="scheduled-task-base-ref"
>>>>>>> refs/up/theirs
                environmentId={environmentId}
                projectId={selectedProjectId}
                threadId={draft.threadId ? (draft.threadId as ThreadId) : null}
                threadMode={draft.threadMode}
                // Without thread modes there is no way back to a new thread each run, so stay read-only.
                disabled={saving || !connected || !offersThreadModes}
                onSelect={(threadId) => setDraft((current) => ({ ...current, threadId }))}
                onThreadModeChange={
                  offersThreadModes
                    ? (threadMode) =>
                        setDraft((current) => ({
                          ...(threadMode === "new_thread"
                            ? unbindDraftFromThread(current)
                            : current),
                          threadMode,
                        }))
                    : undefined
                }
              />

              {draft.threadMode === "continue" &&
              environment?.serverConfig?.environment.capabilities.scheduledTaskSendMode === true ? (
                <Field
                  label={gt({ context: "how a scheduled task sends its prompt" })`Delivery`}
                  htmlFor="scheduled-task-send-mode"
                >
                  <Select
                    value={draft.sendMode}
                    onValueChange={(value) =>
                      setDraft((current) => ({
                        ...current,
                        sendMode: value as ScheduledTaskSendMode,
                      }))
                    }
                  >
                    <SelectTrigger size="sm" id="scheduled-task-send-mode">
                      <SelectValue>
                        {messages(SCHEDULED_TASK_SEND_MODE_COPY[draft.sendMode].label)}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {SCHEDULED_TASK_SEND_MODES.map((mode) => (
                        <SelectItem
                          key={mode}
                          value={mode}
                          label={messages(SCHEDULED_TASK_SEND_MODE_COPY[mode].label)}
                        >
                          {messages(SCHEDULED_TASK_SEND_MODE_COPY[mode].label)}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {messages(SCHEDULED_TASK_SEND_MODE_COPY[draft.sendMode].description)}
                  </p>
                </Field>
              ) : null}

              <div data-mns-form-rows="" className="grid gap-3 sm:grid-cols-2">
                <Field label={gt`Project`} htmlFor="scheduled-task-project">
                  <Select
                    value={selectedProjectId}
                    onValueChange={(projectId) =>
                      setDraft((current) => changeDraftProject(current, projectId ?? "", task))
                    }
                  >
                    <SelectTrigger size="sm" id="scheduled-task-project">
                      <SelectValue
                        placeholder={gt`Select a project`}
                        dir={selectedProject ? textDirection(selectedProject.title) : undefined}
                      >
                        {selectedProject?.title}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {projects.map((project) => (
                        <SelectItem key={project.id} value={project.id} label={project.title}>
                          <span className="block truncate" dir={textDirection(project.title)}>
                            {project.title}
                          </span>
                          {allProjects.some(
                            (other) =>
                              other.title === project.title &&
                              (other.environmentId !== project.environmentId ||
                                other.id !== project.id),
                          ) ? (
                            <span
                              dir="ltr"
                              className="block max-w-72 truncate text-xs text-muted-foreground"
                            >
                              {project.workspaceRoot}
                            </span>
                          ) : null}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </Field>

                <Field label={gt`Workspace`} htmlFor="scheduled-task-workspace">
                  <Select
                    value={draft.workspaceMode}
                    onValueChange={(value) =>
                      setDraft((current) => ({ ...current, workspaceMode: value as WorkspaceMode }))
                    }
                  >
                    <SelectTrigger size="sm" id="scheduled-task-workspace">
                      <SelectValue>
                        {messages(WORKSPACE_MODE_LABELS[draft.workspaceMode])}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="worktree">
                        <T>Create a new worktree</T>
                      </SelectItem>
                      <SelectItem value="root">
                        <T>Use the project checkout</T>
                      </SelectItem>
                      <SelectItem value="existing_worktree">
                        <T>Use a specific checkout</T>
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                </Field>
              </div>

              {draft.workspaceMode === "worktree" ? (
                <Field label={gt`Base branch`} htmlFor="scheduled-task-base-ref">
                  <WorktreeBaseBranchPicker
                    key={`${environmentId}:${selectedProjectId}`}
                    id="scheduled-task-base-ref"
                    environmentId={environmentId}
                    cwd={selectedProject?.workspaceRoot ?? null}
                    value={automaticBaseRefLoading ? "" : worktreeBaseRef}
                    onValueChange={(baseRef) => setDraft((current) => ({ ...current, baseRef }))}
                    startFromOrigin={draft.startFromOrigin}
                    onStartFromOriginChange={(startFromOrigin) =>
                      setDraft((current) => ({ ...current, startFromOrigin }))
                    }
                    disabled={saving || !connected}
                  />
                </Field>
              ) : null}
              {draft.workspaceMode === "existing_worktree" ? (
                <Field label={gt`Checkout path`} htmlFor="scheduled-task-checkout">
                  <Input
                    id="scheduled-task-checkout"
                    dir="ltr"
                    value={draft.existingWorktreePath}
                    placeholder="/path/to/checkout"
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        existingWorktreePath: resolvePastedPath(
                          current.existingWorktreePath,
                          event.target.value,
                        ),
                      }))
                    }
                  />
                </Field>
              ) : null}
            </>
          )}

          <Field label={gt`Prompt`} htmlFor="scheduled-task-prompt">
            <Textarea
              id="scheduled-task-prompt"
              className={bot ? undefined : "max-h-64 overflow-y-auto"}
              style={bot ? { maxHeight: "calc(22lh + 10px)" } : undefined}
              placeholder={gt`What should the agent do each time this runs?`}
              dir={markdownProseDirection(draft.prompt)}
              value={draft.prompt}
              onChange={(event) =>
                setDraft((current) => ({ ...current, prompt: event.target.value }))
              }
            />
          </Field>

          {inputs.field}
          <Field label={gt`Model`}>
            <div data-mns-pickers="" className="flex flex-wrap items-center gap-1.5">
              <ProviderModelPicker
                environmentId={environmentId}
                // The saved selection only seeds new threads; bound runs ignore it.
                disabled={saving || !connected || draft.threadId !== ""}
                activeInstanceId={shownInstanceId}
                model={shownModel}
                lockedProvider={null}
                instanceEntries={instanceEntries}
                modelOptionsByInstance={modelOptionsByInstance}
                isComposerOwned={false}
                triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                settingLabel={gt`Model`}
                onInstanceModelChange={(instanceId, model) => {
                  if (instanceId === activeSelection?.instanceId && model === activeSelection.model)
                    return;
                  setDraft((current) => ({
                    ...current,
                    modelSelection: createModelSelection(instanceId, model),
                  }));
                }}
              />
              {!draft.threadId && activeSelection && activeEntry ? (
                <TraitsPicker
                  provider={activeEntry.driverKind}
                  models={activeEntry.models}
                  model={activeModel}
                  modelOptions={activeSelection.options ?? []}
                  allowPromptInjectedEffort={false}
                  includePlanAgent={selectsPlanAgent(activeSelection.options)}
                  disabled={saving || !connected}
                  triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
                  onModelOptionsChange={(options) =>
                    setDraft((current) => ({
                      ...current,
                      modelSelection: createModelSelection(activeInstanceId, activeModel, options),
                    }))
                  }
                />
              ) : null}
            </div>
          </Field>

<<<<<<< refs/up/ours
          {matter.kind === "gmail" ? (
            <Field label={gt`Gmail`}>
              <span className="min-w-0 text-sm break-all text-muted-foreground">
                {matter.gmail}
              </span>
            </Field>
          ) : null}

          {isRoutine && !inputs.required ? (
            <ScheduleGroup>
              {matter.kind !== "gmail" && (
                <MatterRoutineTriggerKindPicker
                  value={matter.kind}
                  onChange={(kind) => {
                    setMatter((current) => ({ ...current, kind }));
                    if (kind === "watch") {
                      setDraft((current) => ({
                        ...current,
                        intervalMinutes: watchIntervalMinutes(current.intervalMinutes),
                      }));
                    }
                  }}
                />
              )}
              {matter.kind === "event" && webhookDenial ? (
                <ManagedNotice>{webhookDenial}</ManagedNotice>
              ) : null}
              {matter.kind === "watch" || matter.kind === "gmail" ? (
                <MatterWatchFields
                  draft={matter}
                  onChange={setMatter}
                  intervalMinutes={draft.intervalMinutes}
                  onIntervalChange={(intervalMinutes) =>
                    setDraft((current) => ({ ...current, intervalMinutes }))
                  }
                  supportsGmailQuery={supportsGmailQuery}
                  watch={liveTask?.matterWatch}
                  Relative={ScheduledRelativeLabel}
                />
              ) : matter.kind === "event" ? (
                lockedEventProject ? (
                  <Field label={gt`Event project`}>
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <LockKeyholeIcon className="size-3.5 shrink-0" />
                      <span className="min-w-0 break-words">
                        {allProjects.find(
                          (project) =>
                            project.environmentId === environmentId &&
                            project.id === lockedEventProject,
                        )?.title ?? lockedEventProject}
                      </span>
                    </div>
                    {MATTER_EVENT_LABELS.filter(({ type }) => matter.events.has(type)).map(
                      ({ type, label }) => (
                        <p key={type} className="text-sm">
                          {messages(label)}
                        </p>
                      ),
                    )}
                    {matter.emailFrom && (
                      <p className="text-sm">
                        {gt`From contains`} · {matter.emailFrom}
                      </p>
                    )}
                    {matter.emailSubject && (
                      <p className="text-sm">
                        {gt`Subject contains`} · {matter.emailSubject}
                      </p>
                    )}
                  </Field>
                ) : (
                  <MatterEventFields draft={matter} onChange={setMatter} />
                )
              ) : null}
            </ScheduleGroup>
          ) : null}
          <ScheduleGroup hidden={matter.kind !== "schedule" || (isRoutine && !bot)}>
            {inputs.required ? (
              <p role="status" className="text-xs text-muted-foreground">
                {task?.matterInputs?.files.length || task?.matterInputs?.invalid
                  ? gt`Save without inputs before switching triggers.`
                  : gt`Remove saved inputs to switch to a different trigger.`}
              </p>
            ) : null}
            {task?.schedule.type === "interval" &&
            task.schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS ? (
||||||| refs/up/base
          <div className="space-y-3">
            {task?.schedule.type === "interval" &&
            task.schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS ? (
=======
          <div className="space-y-3">
            {session.task?.schedule.type === "interval" &&
            session.task.schedule.everyMs < MIN_SCHEDULED_TASK_INTERVAL_MS ? (
>>>>>>> refs/up/theirs
              <p className="text-sm text-muted-foreground" role="status">
                <T>
                  This task uses a legacy interval below one minute. Saving updates it to at least
                  one minute.
                </T>
              </p>
            ) : null}
            {/* Wraps the toggle below the label when both don't fit, as on phones. */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label>
                <T>Schedule</T>
              </Label>
              <ToggleGroup
                aria-label={gt`Schedule type`}
                value={[draft.scheduleMode]}
                onValueChange={(values) => {
                  const mode = values[0] as ScheduleMode | undefined;
                  if (
                    mode === "fixed" ||
                    mode === "once" ||
                    mode === "interval" ||
                    mode === "webhook"
                  )
                    setDraft((current) => {
                      const suggested =
                        mode === "once" && !current.runAt ? nextLocalHour(Date.now()) : null;
                      return {
                        ...current,
                        scheduleMode: mode,
                        ...(suggested === null ? {} : scheduledRunAtDraft(suggested.toISOString())),
                        prompt:
                          mode === "webhook" && !current.prompt.trim()
                            ? DEFAULT_WEBHOOK_PROMPT
                            : current.prompt,
                      };
                    });
                }}
              >
                <Toggle value="fixed">
                  <T>At a time</T>
                </Toggle>
                {offersOnce || draft.scheduleMode === "once" ? (
                  <Toggle value="once">
                    <T>Once</T>
                  </Toggle>
                ) : null}
                <Toggle value="interval">
                  <T>Every interval</T>
                </Toggle>
                <Toggle
                  value="webhook"
                  disabled={
                    inputs.required ||
                    (webhookDenial !== undefined && draft.scheduleMode !== "webhook")
                  }
                >
                  <T>On webhook</T>
                </Toggle>
              </ToggleGroup>
            </div>

            {webhookDenial !== undefined ? (
              <ManagedNotice>
                {draft.scheduleMode === "webhook"
                  ? gt`${{ webhookDenial }} Switch this task to a time or an interval, or turn it off, to save it.`
                  : webhookDenial}
              </ManagedNotice>
            ) : null}
            {/* A disabled task still saves, so keep its fields reachable for fixing. */}
            {draft.scheduleMode === "webhook" &&
            webhookDenial !== undefined &&
            draft.enabled ? null : draft.scheduleMode === "webhook" ? (
              <div className="space-y-4">
                {routineError === null && (!isRoutine || canOperate) ? (
                  <WebhookEndpointField
                    environmentId={environmentId}
                    task={liveTask?.matterTrigger?.type === "event" ? null : liveTask}
                  />
                ) : null}
                <p className="text-xs text-muted-foreground">
                  {gt`Each request runs the prompt. Use ${{ bodyPath: "{{body.path}}" }}, ${{ headerName: "{{headers.name}}" }}, ${{ queryName: "{{query.name}}" }}, ${{ body: "{{body}}" }} or ${{ request: "{{request}}" }} in the prompt; only what it names reaches the agent.`}
                </p>
                <Field
                  label={gt`Skip requests older than`}
                  hint={gt`minutes, optional`}
                  htmlFor="scheduled-task-max-age"
                >
                  <Input
                    id="scheduled-task-max-age"
                    type="number"
                    nativeInput
                    min={1}
                    max={MAX_WEBHOOK_DELIVERY_AGE_MINUTES}
                    placeholder={gt`Run every request`}
                    value={draft.maxDeliveryAgeMinutes}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        maxDeliveryAgeMinutes: event.target.value,
                      }))
                    }
                  />
                </Field>
                <WebhookFiltersField
                  filters={draft.filters}
                  onChange={(filters) => setDraft((current) => ({ ...current, filters }))}
                />
                <Field
                  label={gt`Duplicate request key`}
                  hint={gt`template, optional`}
                  htmlFor="scheduled-task-replay-key"
                >
                  <Input
                    id="scheduled-task-replay-key"
                    placeholder="{{headers.delivery-id}}"
                    value={draft.replayKey}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, replayKey: event.target.value }))
                    }
                  />
                </Field>
                <p className="text-xs text-muted-foreground">
                  <T>Requests with the same key run only once within 7 days.</T>
                </p>
                <Field
                  label={gt`Coalesce key`}
                  hint={gt`template, optional`}
                  htmlFor="scheduled-task-coalesce-key"
                >
                  <Input
                    id="scheduled-task-coalesce-key"
                    placeholder="{{body.id}}"
                    value={draft.coalesceKey}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, coalesceKey: event.target.value }))
                    }
                  />
                </Field>
                <Field
                  label={gt`Coalesce window`}
                  hint={gt`seconds, 10–3600`}
                  htmlFor="scheduled-task-coalesce-window"
                >
                  <Input
                    id="scheduled-task-coalesce-window"
                    type="number"
                    nativeInput
                    min={10}
                    max={3600}
                    placeholder="120"
                    value={draft.coalesceWindowSeconds}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        coalesceWindowSeconds: event.target.value,
                      }))
                    }
                  />
                </Field>
                <p className="text-xs text-muted-foreground">
                  <T>
                    Coalescing runs the latest payload once when the window from the first delivery
                    closes. Empty keys run normally.
                  </T>
                </p>
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <Label htmlFor="scheduled-task-signature">
                      <T>Require signature</T>
                    </Label>
                    <p className="text-sm text-muted-foreground">
                      <T>Reject requests without a valid HMAC-SHA256 signature of the body.</T>
                    </p>
                  </div>
                  <Switch
                    id="scheduled-task-signature"
                    checked={draft.signatureEnabled}
                    onCheckedChange={(signatureEnabled) =>
                      setDraft((current) => ({ ...current, signatureEnabled }))
                    }
                  />
                </div>
                {draft.signatureEnabled ? (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={gt`Header`} htmlFor="scheduled-task-signature-header">
                      <Input
                        id="scheduled-task-signature-header"
                        value={draft.signatureHeader}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            signatureHeader: event.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field label={gt`Prefix`} htmlFor="scheduled-task-signature-prefix">
                      <Input
                        id="scheduled-task-signature-prefix"
                        value={draft.signaturePrefix}
                        placeholder={gt`None`}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            signaturePrefix: event.target.value,
                          }))
                        }
                      />
                    </Field>
                    <Field label={gt`Encoding`} htmlFor="scheduled-task-signature-encoding">
                      <Select
                        value={draft.signatureEncoding}
                        onValueChange={(value) =>
                          setDraft((current) => ({
                            ...current,
                            signatureEncoding: value === "base64" ? "base64" : "hex",
                          }))
                        }
                      >
                        <SelectTrigger size="sm" id="scheduled-task-signature-encoding">
                          <SelectValue>{draft.signatureEncoding}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value="hex">hex</SelectItem>
                          <SelectItem value="base64">base64</SelectItem>
                        </SelectPopup>
                      </Select>
                    </Field>
                    <Field label={gt`Secret`} htmlFor="scheduled-task-signature-secret">
                      <Input
                        id="scheduled-task-signature-secret"
                        type="password"
                        autoComplete="off"
                        value={draft.signatureSecret}
                        placeholder={
                          liveTask?.schedule.type === "webhook" && liveTask.webhook?.hasSecret
                            ? gt`Unchanged`
                            : gt`Shared secret`
                        }
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            signatureSecret: event.target.value,
                          }))
                        }
                      />
                    </Field>
                  </div>
                ) : null}
                {bot ? (
                  <MatterWebhookOptions
                    draft={matter}
                    onChange={setMatter}
                    hasStoredBearer={
                      liveTask?.matterTrigger?.type === "webhook" &&
                      liveTask.matterTrigger.hasBearerSecret
                    }
                  />
                ) : null}
              </div>
            ) : draft.scheduleMode === "once" ? (
              <div className="flex items-center gap-2">
                <Label htmlFor="scheduled-task-run-at">
                  <T context="a date and time">Run on</T>
                </Label>
                <Input
                  type="datetime-local"
                  id="scheduled-task-run-at"
                  nativeInput
                  className="w-56"
                  value={draft.runAt}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, runAt: event.target.value }))
                  }
                />
              </div>
            ) : draft.scheduleMode === "fixed" ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Label htmlFor="scheduled-task-time">
                    <T>Run at</T>
                  </Label>
                  <Input
                    type="time"
                    id="scheduled-task-time"
                    aria-describedby={
                      runAtZone === undefined ? undefined : "scheduled-task-time-zone"
                    }
                    nativeInput
                    className="w-32"
                    value={draft.timeOfDay}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, timeOfDay: event.target.value }))
                    }
                  />
                  {runAtZone === undefined ? null : (
                    <span id="scheduled-task-time-zone" className="text-xs text-muted-foreground">
                      {runAtZone}
                    </span>
                  )}
                  <span data-mns-schedule-joiner="" className="text-xs text-muted-foreground">
                    <T context="between the run time and the weekday buttons, as in Run at 9:00 on Mon Wed">
                      on
                    </T>
                  </span>
                </div>
                <ToggleGroup
                  multiple
                  variant="outline"
                  size="sm"
                  aria-label={gt`Days to run`}
                  value={[...draft.weekdays].map(String)}
                  onValueChange={(values) => {
                    if (values.length === 0) return;
                    setDraft((current) => ({
                      ...current,
                      weekdays: new Set(values.map(Number)),
                    }));
                  }}
                >
                  {WEEKDAY_ORDER.map((day) => (
                    <Toggle
                      key={day}
                      value={String(day)}
                      aria-label={weekdayShortLabel(day, locale)}
                    >
                      {messages(WEEKDAY_SHORT[day])}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Label htmlFor="scheduled-task-interval">
                  <T>Run every</T>
                </Label>
                <Input
                  type="number"
                  id="scheduled-task-interval"
                  nativeInput
                  min={1}
                  step="any"
                  className="w-24"
                  value={draft.intervalMinutes}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, intervalMinutes: event.target.value }))
                  }
                />
                <span className="text-xs text-muted-foreground">
                  {gt`${plural(
                    { count: Number(draft.intervalMinutes) },
                    {
                      one: "minute",
                      other: "minutes",
                    },
                  )}`}
                </span>
              </div>
            )}
          </ScheduleGroup>

          {offersGateScripts && !usesWebhook ? (
            <div className="space-y-2">
              <Field label={gt`Gate script`} hint={gt`optional`} htmlFor="scheduled-task-gate">
                <Input
                  dir="ltr"
                  id="scheduled-task-gate"
                  placeholder={scheduledTaskGateScriptExample(
                    environment.serverConfig.environment.platform.os,
                  )}
                  value={draft.gateScript}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, gateScript: event.target.value }))
                  }
                />
              </Field>
              <p className="text-xs text-muted-foreground">
                <T>Runs before each scheduled run. The agent starts only if it exits 0.</T>
              </p>
            </div>
          ) : null}

          {isRoutine && matter.kind !== "watch" && matter.kind !== "gmail" ? (
            <div data-mns-form-check="" className="flex items-center justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor="scheduled-task-in-chat">
                  <T>Run in chat</T>
                </Label>
                <p
                  id="scheduled-task-in-chat-description"
                  className="text-sm text-muted-foreground"
                >
                  {draft.inChat
                    ? gt`Runs directly in the bot’s main chat with full conversation history.`
                    : gt`Runs in an isolated session beside Main so routine work stays out of the conversation until it reports.`}
                </p>
              </div>
              <Switch
                id="scheduled-task-in-chat"
                aria-describedby="scheduled-task-in-chat-description"
                checked={draft.inChat}
                onCheckedChange={(inChat) => setDraft((current) => ({ ...current, inChat }))}
              />
            </div>
          ) : null}

          <div data-mns-form-check="" className="flex items-center justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="scheduled-task-enabled">
                <T>Enabled</T>
              </Label>
              <p id="scheduled-task-enabled-description" className="text-sm text-muted-foreground">
                <T>Disabled tasks stay saved but do not run.</T>
              </p>
            </div>
            <Switch
              id="scheduled-task-enabled"
              aria-describedby="scheduled-task-enabled-description"
              checked={draft.enabled}
              onCheckedChange={(enabled) => setDraft((current) => ({ ...current, enabled }))}
            />
          </div>
        </fieldset>
      </DialogPanel>

      {unconfirmed ? (
        <p role="alert" className="px-5 text-sm text-destructive">
          <T>Couldn’t confirm the saved inputs. Close and check the routine before trying again.</T>
        </p>
      ) : null}
      <DialogFooter>
        <DialogClose render={<Button variant="outline" size="sm" disabled={saving} />}>
          <T>Cancel</T>
        </DialogClose>
        <Button size="sm" disabled={!canSave} onClick={() => void submit()}>
          {bot
            ? draft.editingId
              ? gt`Save routine`
              : gt`Create routine`
            : draft.editingId
              ? gt`Save task`
              : gt`Create task`}
        </Button>
      </DialogFooter>
    </>
  );
}
