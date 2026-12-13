import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MATTER_ROOM_THREAD_PREFIX, isWebhookDedupeTemplate } from "@t3tools/contracts";
import {
  filterSearchableThreads,
  threadTitleMatchesQuery,
} from "@t3tools/client-runtime/state/thread-search";
import {
  EnvironmentId,
  matterBotMainThreadId,
  type MatterRoutineInput,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskWithInputsUpsertInput,
  MAX_WEBHOOK_DELIVERY_AGE_MINUTES,
  type ProjectId,
  ScheduledTaskId,
  type ScheduledTask,
  type ScheduledTaskSchedule,
  type ScheduledTaskThreadMode,
  type ScheduledTaskUpsertSchedule,
  scheduledTaskThreadMode,
  type ModelSelection,
  type RuntimeMode,
  type ProviderInteractionMode,
  type ServerSettings,
  type ThreadId,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  parseMaxDeliveryAge,
  parseWebhookFilterDrafts,
  webhookFilterDrafts,
  webhookFilterDraftsChanged,
  type WebhookFilterDraft,
} from "@t3tools/client-runtime/scheduled-task-webhook";
import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { msg, type Msg } from "gt-react";

import {
  resolveProjectSettings,
  type LegacyProjectSettingsFields,
} from "@t3tools/shared/projectSettings";
import { getActiveLocale, m, type MessageResolver } from "../../i18n/messages";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  formatDateTimeTimestamp,
  formatRelativeTime,
  formatTimeOfDay,
} from "../../timestampFormat";

import {
  matterTriggerDraft,
  matterTriggerFromDraft,
  type MatterTriggerDraft,
} from "../bots/matter/matterRoutineTriggerDraft";
import type { ResolvedSettingsScope } from "./settingsScope";

/** Abbreviated weekday name, 0 = Sunday. */
export function weekdayShortLabel(day: number, locale: string = getActiveLocale()): string {
  // 2024-01-07 was a Sunday.
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(2024, 0, 7 + day)),
  );
}

export function scheduleLabel(
  schedule: ScheduledTaskSchedule,
  timestampFormat: TimestampFormat,
  timeZone?: string,
  runAt?: string | null,
  resolve: MessageResolver = m,
  locale: string = getActiveLocale(),
): string {
  if (schedule.type === "webhook") return resolve(msg("On webhook"));
  if (schedule.type === "once") {
    return resolve(
      msg`Once, ${{ time: formatDateTimeTimestamp(schedule.runAt, timestampFormat) }}`,
    );
  }
  if (schedule.type === "interval") {
    const minutes = schedule.everyMs / 60_000;
    return Number.isInteger(minutes)
      ? resolve(msg`Every ${{ minutes }} min`)
      : resolve(msg`Every ${{ seconds: Math.round(schedule.everyMs / 1000) }} sec`);
  }
  const weekdays = [...new Set(schedule.weekdays ?? [])]
    .filter((day) => day >= 0 && day <= 6)
    .toSorted((a, b) => a - b);
  const time = formatTimeOfDay(schedule.timeOfDay, timestampFormat);
  const zone = scheduleTimeZoneLabel(timeZone, runAt);
  if (weekdays.length === 0 || weekdays.length === 7) {
    return zone === undefined
      ? resolve(msg`Daily at ${{ time }}`)
      : resolve(msg`Daily at ${{ time }} ${{ zone }}`);
  }
  if (weekdays.length === 5 && weekdays.every((day) => day >= 1 && day <= 5)) {
    return zone === undefined
      ? resolve(msg`Weekdays at ${{ time }}`)
      : resolve(msg`Weekdays at ${{ time }} ${{ zone }}`);
  }
  const days = weekdays.map((day) => weekdayShortLabel(day, locale)).join(", ");
  return zone === undefined
    ? resolve(msg`${{ days }} at ${{ time }}`)
    : resolve(msg`${{ days }} at ${{ time }} ${{ zone }}`);
}

export function matchesScheduledTaskScope(
  scope: ResolvedSettingsScope,
  environmentId: EnvironmentId,
  projectId: ProjectId,
): boolean {
  if (scope.kind === "unavailable" || !scope.environmentIds.includes(environmentId)) return false;
  if (scope.kind === "project" || scope.kind === "checkout") {
    return scope.members.some(
      (member) => member.environmentId === environmentId && member.id === projectId,
    );
  }
  return true;
}

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeScheduledTaskId = Schema.decodeUnknownOption(ScheduledTaskId);

export function validateScheduledTasksSearch(raw: Record<string, unknown>): {
  environmentId?: EnvironmentId | undefined;
  taskId?: ScheduledTaskId | undefined;
} {
  // A present but invalid key decodes to explicit undefined so the router's search merge cannot
  // keep the raw value; an absent key stays absent so retainSettingsScope still carries the scope.
  return {
    ...(Object.hasOwn(raw, "environmentId")
      ? { environmentId: Option.getOrUndefined(decodeEnvironmentId(raw.environmentId)) }
      : {}),
    ...(Object.hasOwn(raw, "taskId")
      ? { taskId: Option.getOrUndefined(decodeScheduledTaskId(raw.taskId)) }
      : {}),
  };
}

export type ScheduleMode = "fixed" | "once" | "interval" | "webhook";
export type WorkspaceMode = "root" | "worktree" | "existing_worktree";

export interface DraftState {
  readonly editingId: string | null;
  readonly title: string;
  readonly prompt: string;
  readonly enabled: boolean;
  readonly scheduleMode: ScheduleMode;
  readonly intervalMinutes: string;
  readonly timeOfDay: string;
  /** Local date and time as a `datetime-local` input value, such as 2026-11-02T15:00. */
  readonly runAt: string;
  /** The stored ISO run time, sent back unchanged when the field was not edited. */
  readonly savedRunAt: string;
  readonly weekdays: ReadonlySet<number>;
  readonly projectId: string;
  readonly threadId: string;
  /** The thread the form opened with, so a save can tell a cleared destination from an unbound one. */
  readonly savedThreadId: string;
  readonly threadMode: ScheduledTaskThreadMode;
  readonly workspaceMode: WorkspaceMode;
  readonly baseRef: string;
  readonly startFromOrigin: boolean;
  readonly existingWorktreePath: string;
  readonly modelSelection: ModelSelection | null;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly signatureEnabled: boolean;
  readonly signatureHeader: string;
  readonly signatureEncoding: "hex" | "base64";
  readonly signaturePrefix: string;
  /** Write-only: empty keeps the secret already stored on the server. */
  readonly signatureSecret: string;
  readonly maxDeliveryAgeMinutes: string;
  readonly replayKey: string;
  readonly coalesceKey: string;
  readonly coalesceWindowSeconds: string;
  readonly filters: ReadonlyArray<WebhookFilterDraft>;
  /** The filter rows the form opened with. */
  readonly savedFilters: ReadonlyArray<WebhookFilterDraft>;
}

export const WEBHOOK_SIGNATURE_DEFAULTS = {
  signatureHeader: "x-hub-signature-256",
  signatureEncoding: "hex",
  signaturePrefix: "sha256=",
} as const;

/** Formats a date as a `datetime-local` input value in the browser's time zone. */
export function toDateTimeLocalValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function scheduleDraftErrors(draft: DraftState, resolve: MessageResolver = m) {
  const invalidRunTime = (description: string) => [
    { title: resolve(msg("Invalid run time")), description },
  ];
  if (draft.scheduleMode === "once") {
    const runAt = new Date(draft.runAt);
    if (Number.isNaN(runAt.getTime())) return invalidRunTime(resolve(msg("Pick a date and time.")));
    // A time skipped by a daylight saving change parses to a different clock time.
    if (toDateTimeLocalValue(runAt) !== draft.runAt)
      return invalidRunTime(resolve(msg("That time does not exist in your time zone.")));
    return [];
  }
  if (draft.scheduleMode === "fixed" && !draft.timeOfDay)
    return invalidRunTime(resolve(msg("Pick a time.")));
  if (draft.scheduleMode !== "webhook") return [];
  if (parseMaxDeliveryAge(draft.maxDeliveryAgeMinutes) === undefined)
    return [
      {
        title: resolve(msg("Invalid age limit")),
        description: resolve(
          msg`Enter whole minutes from 1 to ${{ max: MAX_WEBHOOK_DELIVERY_AGE_MINUTES }}, or leave it blank.`,
        ),
      },
    ];
  const errors: Array<{ title: string; description: string }> = [];
  for (const [description, value] of [
    [msg("Duplicate request key must contain a valid request placeholder."), draft.replayKey],
    [msg("Coalesce key must contain a valid request placeholder."), draft.coalesceKey],
  ] as const) {
    if (value.trim() && !isWebhookDedupeTemplate(value.trim()))
      errors.push({
        title: resolve(msg("Invalid webhook settings")),
        description: resolve(description),
      });
  }
  const window = draft.coalesceWindowSeconds.trim();
  if (window && (!Number.isInteger(Number(window)) || Number(window) < 10 || Number(window) > 3600))
    errors.push({
      title: resolve(msg("Invalid webhook settings")),
      description: resolve(msg("Coalesce window must be whole seconds from 10 to 3600.")),
    });
  return errors;
}

const WEBHOOK_DELIVERY_LABELS: Record<string, string | Msg> = {
  dispatch_failed: msg("Run failed"),
  duplicate: msg({ context: "webhook delivery outcome" })`Duplicate`,
  coalesced: msg("Coalesced"),
  filtered: msg({ context: "webhook delivery outcome" })`Filtered`,
  rejected_signature: msg("Bad signature"),
  disabled: msg("Task paused"),
  rate_limited: msg("Rate limited"),
  expired: msg("Too old"),
};

export function webhookDeliveryLabel(
  delivery: {
    readonly outcome: string;
    readonly pendingWindow?: boolean | undefined;
  },
  resolve: MessageResolver = m,
) {
  if (delivery.outcome === "accepted") {
    return delivery.pendingWindow
      ? resolve(msg("Opened window"))
      : resolve(msg({ context: "webhook delivery outcome" })`Ran`);
  }
  const label = WEBHOOK_DELIVERY_LABELS[delivery.outcome];
  return label ? resolve(label) : delivery.outcome.replaceAll("_", " ");
}

export function scheduleFromDraft(draft: DraftState): ScheduledTaskUpsertSchedule | null {
  if (scheduleDraftErrors(draft).length > 0) return null;
  if (draft.scheduleMode === "once") {
    const saved = draft.savedRunAt ? new Date(draft.savedRunAt) : null;
    if (saved !== null && toDateTimeLocalValue(saved) === draft.runAt)
      return { type: "once", runAt: draft.savedRunAt };
    // A `datetime-local` value has no offset. In an hour that repeats when clocks go
    // back, keep the saved time's offset; otherwise Date reads it as local time.
    const withSavedOffset =
      saved === null
        ? null
        : new Date(Date.parse(`${draft.runAt}Z`) + saved.getTimezoneOffset() * 60_000);
    return {
      type: "once",
      runAt:
        withSavedOffset !== null && toDateTimeLocalValue(withSavedOffset) === draft.runAt
          ? withSavedOffset.toISOString()
          : new Date(draft.runAt).toISOString(),
    };
  }
  if (draft.scheduleMode === "webhook") {
    const maxDeliveryAgeMinutes = parseMaxDeliveryAge(draft.maxDeliveryAgeMinutes);
    const replayKey = draft.replayKey.trim();
    const coalesceKey = draft.coalesceKey.trim();
    const coalesceWindowSeconds = draft.coalesceWindowSeconds.trim()
      ? Number(draft.coalesceWindowSeconds)
      : undefined;
    if (maxDeliveryAgeMinutes === undefined) return null;
    const parsedFilters = parseWebhookFilterDrafts(draft.filters);
    if (!("filters" in parsedFilters)) return null;
    const secret = draft.signatureSecret.trim();
    return {
      type: "webhook",
      signature: draft.signatureEnabled
        ? {
            header: draft.signatureHeader.trim(),
            encoding: draft.signatureEncoding,
            prefix: draft.signaturePrefix,
            ...(secret ? { secret } : {}),
          }
        : null,
      maxDeliveryAgeMinutes,
      ...(replayKey || coalesceKey || coalesceWindowSeconds !== undefined
        ? {
            dedupe: {
              ...(replayKey ? { replayKey } : {}),
              ...(coalesceKey ? { coalesceKey } : {}),
              ...(coalesceWindowSeconds === undefined ? {} : { coalesceWindowSeconds }),
            },
          }
        : { dedupe: {} }),
      // Only edited filters are sent; the server keeps the stored ones otherwise.
      ...(webhookFilterDraftsChanged(draft.savedFilters, draft.filters)
        ? { filters: parsedFilters.filters }
        : {}),
    };
  }
  if (draft.scheduleMode === "interval") {
    const everyMs = Math.round(Number(draft.intervalMinutes) * 60_000);
    return { type: "interval", everyMs };
  }
  const selectedEveryDay = draft.weekdays.size === 0 || draft.weekdays.size === 7;
  return {
    type: "fixed_time",
    timeOfDay: draft.timeOfDay,
    ...(selectedEveryDay ? {} : { weekdays: [...draft.weekdays].toSorted() }),
  };
}

export function scheduledTaskBot(task: ScheduledTask | null) {
  return task?.botId && task.threadId
    ? { id: task.botId, threadId: task.threadId, projectId: task.projectId }
    : undefined;
}

export function routineBindingChanged(opened: ScheduledTask, live: ScheduledTask) {
  if (!opened.botId && !live.botId && !opened.matterTrigger && !live.matterTrigger) return false;
  return (
    opened.createdAt !== live.createdAt ||
    scheduledTaskThreadMode(opened) !== scheduledTaskThreadMode(live) ||
    !Equal.equals(opened.matterInputs, live.matterInputs) ||
    opened.botId !== live.botId ||
    opened.projectId !== live.projectId ||
    opened.threadId !== live.threadId ||
    !Equal.equals(opened.matterTrigger, live.matterTrigger) ||
    !Equal.equals(opened.schedule, live.schedule)
  );
}

export function timedRoutineTarget(
  task: ScheduledTask | null,
  bot: ReturnType<typeof scheduledTaskBot>,
  thread: Pick<EnvironmentThreadShell, "id" | "projectId"> | null,
  draft: Pick<DraftState, "threadId" | "projectId" | "threadMode" | "scheduleMode">,
  kind: MatterTriggerDraft["kind"],
) {
  return !!(
    bot &&
    bot.threadId === matterBotMainThreadId(bot.id) &&
    thread?.id === bot.threadId &&
    thread.projectId === bot.projectId &&
    draft.threadId === bot.threadId &&
    draft.threadMode === "continue" &&
    draft.projectId === bot.projectId &&
    kind === "schedule" &&
    draft.scheduleMode !== "webhook" &&
    (!task ||
      (task.botId === bot.id &&
        task.threadId === bot.threadId &&
        task.projectId === bot.projectId &&
        !task.matterTrigger &&
        task.schedule.type !== "webhook"))
  );
}

export function routineInputRequest(
  opened: ScheduledTask | null,
  task: ScheduledTaskUpsertInput,
  files: readonly MatterRoutineInput[],
): ScheduledTaskWithInputsUpsertInput | null {
  if (!files.length && !opened?.matterInputs?.files.length && !opened?.matterInputs?.invalid)
    return null;
  return {
    task,
    files,
    expected: opened
      ? {
          createdAt: opened.createdAt,
          updatedAt: opened.updatedAt,
          revision: opened.matterInputs?.revision ?? 0,
        }
      : null,
  };
}

export function routineInputsConfirmed(
  { task, files, expected }: ScheduledTaskWithInputsUpsertInput,
  saved: ScheduledTask,
) {
  return (
    (!expected || (saved.id === task.id && saved.createdAt === expected.createdAt)) &&
    saved.botId === task.botId &&
    saved.projectId === task.projectId &&
    saved.threadId === task.threadId &&
    !saved.matterTrigger &&
    saved.schedule.type !== "webhook" &&
    !!saved.matterInputs &&
    !saved.matterInputs.invalid &&
    saved.matterInputs.revision > 0 &&
    saved.matterInputs.revision >= (expected?.revision ?? 0) &&
    Equal.equals(saved.matterInputs.files, files)
  );
}

export function routineScheduleMatchesTrigger({ matterTrigger, schedule }: ScheduledTask) {
  if (!matterTrigger) return true;
  if (matterTrigger.type === "watch" || matterTrigger.type === "gmail")
    return schedule.type === "interval";
  return schedule.type === "webhook" && (matterTrigger.type === "webhook" || !schedule.signature);
}

export function replacesRoutineTrigger(
  task: ScheduledTask | null,
  draft: MatterTriggerDraft,
  scheduleMode: ScheduleMode,
) {
  if (!task?.botId) return false;
  const original =
    task.matterTrigger?.type ?? (task.schedule.type === "webhook" ? "webhook" : null);
  const next = draft.kind === "schedule" ? scheduleMode : draft.kind;
  return original !== null && original !== next;
}

export function routineTriggerDraft(task: ScheduledTask | null) {
  const draft = matterTriggerDraft(task);
  // Legacy webhooks without options don't forward payloads or reject replays.
  return task?.schedule.type === "webhook" && !task.matterTrigger
    ? { ...draft, passPayload: false, replayProtection: false }
    : draft;
}

export function routineTriggerToSave(
  task: ScheduledTask | null,
  matter: MatterTriggerDraft,
  schedule: ScheduledTaskUpsertSchedule,
  projectId: ProjectId,
) {
  const original = task?.matterTrigger;
  const trigger = matterTriggerFromDraft(matter, schedule.type, projectId);
  if (trigger?.type === "event" && original?.type === "event") {
    // Older definitions can have mail filters even when the mail event is off.
    const keepMailFilters =
      !original.events.includes("email.received") && !matter.events.has("email.received");
    return {
      ...trigger,
      ...(original.projectId && matter.projectOnly ? { projectId: original.projectId } : {}),
      ...(keepMailFilters && original.fromContains ? { fromContains: original.fromContains } : {}),
      ...(keepMailFilters && original.subjectContains
        ? { subjectContains: original.subjectContains }
        : {}),
    };
  }
  if (
    trigger?.type === "webhook" &&
    task?.schedule.type === "webhook" &&
    !original &&
    !trigger.bearer &&
    !trigger.replayProtection &&
    !trigger.passPayload
  )
    return null;
  return trigger;
}

export function routineScheduleFromDraft(
  draft: DraftState,
  matter: MatterTriggerDraft,
  task: ScheduledTask | null,
): ScheduledTaskUpsertSchedule | null {
  if (matter.kind === "event") {
    // An event never inherits a public webhook's filters or signing requirements.
    return task?.matterTrigger?.type === "event" && task.schedule.type === "webhook"
      ? { ...task.schedule, signature: null }
      : { type: "webhook", signature: null, filters: [], dedupe: {} };
  }
  return scheduleFromDraft(
    matter.kind === "schedule" ? draft : { ...draft, scheduleMode: "interval" },
  );
}

export function taskToDraft(task: ScheduledTask): DraftState {
  const schedule = task.schedule;
  const filters = webhookFilterDrafts(schedule.type === "webhook" ? schedule.filters : undefined);
  const weekdays =
    schedule.type === "fixed_time" && schedule.weekdays && schedule.weekdays.length > 0
      ? new Set(schedule.weekdays)
      : new Set([0, 1, 2, 3, 4, 5, 6]);
  return {
    editingId: task.id,
    title: task.title,
    prompt: task.prompt,
    enabled: task.enabled,
    scheduleMode: schedule.type === "fixed_time" ? "fixed" : schedule.type,
    intervalMinutes:
      schedule.type === "interval" ? String(Math.max(1, schedule.everyMs / 60_000)) : "15",
    // A time input shows nothing for an unpadded hour such as 9:05, which agents may save.
    timeOfDay: schedule.type === "fixed_time" ? schedule.timeOfDay.padStart(5, "0") : "09:00",
    runAt: schedule.type === "once" ? toDateTimeLocalValue(new Date(schedule.runAt)) : "",
    savedRunAt: schedule.type === "once" ? schedule.runAt : "",
    weekdays,
    projectId: task.projectId,
    threadId: task.threadId ?? "",
    savedThreadId: task.threadId ?? "",
    threadMode: scheduledTaskThreadMode(task),
    workspaceMode: task.workspaceStrategy.type,
    baseRef: task.workspaceStrategy.type === "worktree" ? task.workspaceStrategy.baseRef : "",
    startFromOrigin:
      task.workspaceStrategy.type === "worktree"
        ? (task.workspaceStrategy.startFromOrigin ?? false)
        : true,
    existingWorktreePath:
      task.workspaceStrategy.type === "existing_worktree"
        ? task.workspaceStrategy.worktreePath
        : "",
    modelSelection: task.modelSelection,
    runtimeMode: task.runtimeMode,
    interactionMode: task.interactionMode,
    ...(schedule.type === "webhook" && schedule.signature !== null
      ? {
          signatureEnabled: true,
          signatureHeader: schedule.signature.header,
          signatureEncoding: schedule.signature.encoding,
          signaturePrefix: schedule.signature.prefix,
        }
      : { signatureEnabled: false, ...WEBHOOK_SIGNATURE_DEFAULTS }),
    signatureSecret: "",
    replayKey: schedule.type === "webhook" ? (schedule.dedupe?.replayKey ?? "") : "",
    coalesceKey: schedule.type === "webhook" ? (schedule.dedupe?.coalesceKey ?? "") : "",
    coalesceWindowSeconds:
      schedule.type === "webhook" && schedule.dedupe?.coalesceWindowSeconds !== undefined
        ? String(schedule.dedupe.coalesceWindowSeconds)
        : "",
    maxDeliveryAgeMinutes:
      schedule.type === "webhook" && schedule.maxDeliveryAgeMinutes != null
        ? String(schedule.maxDeliveryAgeMinutes)
        : "",
    filters,
    savedFilters: filters,
  };
}

export function moveDraftToThread(
  draft: DraftState,
  thread: { readonly id: ThreadId; readonly projectId: ProjectId },
): DraftState {
  return {
    ...draft,
    threadId: thread.id,
    projectId: thread.projectId,
    threadMode: draft.threadMode === "new_thread" ? "continue" : draft.threadMode,
  };
}

/** Leaves the thread but keeps the mode. Matches MCP: new threads stay out of the shared checkout. */
export function unbindDraftFromThread(draft: DraftState): DraftState {
  if (!draft.threadId) return draft;
  return {
    ...draft,
    threadId: "",
    ...(draft.workspaceMode === "root"
      ? { workspaceMode: "worktree" as const, startFromOrigin: true }
      : {}),
  };
}

export function changeDraftProject(draft: DraftState, projectId: string): DraftState {
  if (projectId === draft.projectId) return draft;
  return { ...unbindDraftFromThread(draft), projectId, baseRef: "", existingWorktreePath: "" };
}

/** Threads a task can move to. The current one is left out; the picker always shows it. */
export function scheduledTaskDestinationThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  target: {
    readonly environmentId: EnvironmentId;
    readonly projectId: string;
    readonly currentThreadId: ThreadId | null;
    readonly query: string;
  },
): ReadonlyArray<EnvironmentThreadShell> {
  return filterSearchableThreads(threads)
    .filter(
      (thread) =>
        thread.environmentId === target.environmentId &&
        thread.projectId === target.projectId &&
        !thread.id.startsWith(MATTER_ROOM_THREAD_PREFIX) &&
        thread.id !== target.currentThreadId &&
        threadTitleMatchesQuery(thread.title, target.query),
    )
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function scheduledTaskDefaultModel(
  settings: ServerSettings,
  project: (LegacyProjectSettingsFields & { readonly id: ProjectId }) | null,
  entries: readonly ProviderInstanceEntry[],
): ModelSelection | null {
  const available = entries.filter(
    (entry) =>
      entry.enabled &&
      entry.installed &&
      entry.isAvailable &&
      entry.snapshot.auth.status !== "unauthenticated",
  );
  const configured = resolveProjectSettings(settings, project?.id ?? null, project).settings
    .defaultModelSelection;
  for (const selection of [configured, settings.defaultModelSelection]) {
    if (
      selection &&
      available.some(
        (entry) =>
          entry.instanceId === selection.instanceId &&
          entry.models.find((model) => model.slug === selection.model)?.isLegacy !== true,
      )
    )
      return selection;
  }
  const models = available.flatMap((entry) =>
    entry.models
      .filter((model) => !model.isLegacy)
      .map((model) => ({ instanceId: entry.instanceId, model })),
  );
  const fallback = models.find(({ model }) => model.isDefault) ?? models[0];
  return fallback ? { instanceId: fallback.instanceId, model: fallback.model.slug } : null;
}

/**
 * A new task's project: a pinned open project, then any open one. An archived
 * project only when Settings is scoped to it, so that scope can still save.
 */
export function defaultScheduledTaskProjectId<
  TProject extends {
    readonly id: ProjectId;
    readonly pinnedAt?: string | null | undefined;
    readonly archivedAt?: string | null | undefined;
  },
>(scopedProjects: ReadonlyArray<TProject>, scope: ResolvedSettingsScope): ProjectId | "" {
  const open = scopedProjects.filter((project) => project.archivedAt == null);
  const scopedToProject = scope.kind === "project" || scope.kind === "checkout";
  return (
    (
      open.find((project) => project.pinnedAt != null) ??
      open[0] ??
      (scopedToProject ? scopedProjects[0] : undefined)
    )?.id ?? ""
  );
}

/** formatRelativeTime handles only the past; upcoming runs need future labels. */
export function scheduledRelativeLabel(
  value: string | null,
  nowMs: number,
  resolve: MessageResolver = m,
): string {
  if (!value) return resolve(msg("Not scheduled"));
  const diffMs = new Date(value).getTime() - nowMs;
  if (diffMs <= 0) {
    const relative = formatRelativeTime(value, nowMs, resolve);
    if (!relative) return resolve(msg("Not scheduled"));
    return relative.label;
  }
  const minutes = Math.ceil(diffMs / 60_000);
  if (minutes < 2) return resolve(msg("in under a minute"));
  if (minutes < 60) return resolve(msg`in ${{ minutes }}m`);
  const hours = Math.round(minutes / 60);
  if (hours < 24) return resolve(msg`in ${{ hours }}h`);
  return resolve(msg`in ${{ days: Math.round(hours / 24) }}d`);
}
