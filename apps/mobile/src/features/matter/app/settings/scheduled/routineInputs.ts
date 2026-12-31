import { matterBotMainThreadId, type MatterBot } from "@t3tools/contracts/matterNativeBots";
import {
  MATTER_ROUTINE_INPUT_LIMIT,
  type MatterRoutineInput,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
  type ScheduledTaskWithInputsUpsertInput,
} from "@t3tools/contracts/scheduledTask";
import * as Equal from "effect/Equal";

import type { useScheduledTaskThread } from "../../../../settings/scheduled-task-editor";
import { gmailBindingChanged } from "./matterRoutineTriggerDraft";

export type InputFiles = readonly MatterRoutineInput[];

export function hasRoutineInputs(task: Pick<ScheduledTask, "matterInputs"> | null) {
  return !!(task?.matterInputs?.invalid || task?.matterInputs?.files.length);
}

export function sameFiles(a: InputFiles, b: InputFiles) {
  return (
    a.length === b.length &&
    a.every((file, i) => file.artifactId === b[i]?.artifactId && file.version === b[i]?.version)
  );
}

export function routineChanged(opened: ScheduledTask, live: ScheduledTask) {
  if (gmailBindingChanged(opened, live)) return true;
  if (!opened.botId && !live.botId && !opened.matterInputs && !live.matterInputs) return false;
  return (
    opened.id !== live.id ||
    opened.createdAt !== live.createdAt ||
    opened.botId !== live.botId ||
    opened.projectId !== live.projectId ||
    opened.threadId !== live.threadId ||
    opened.threadMode !== live.threadMode ||
    !Equal.equals(opened.matterInputs, live.matterInputs) ||
    (!opened.matterTrigger &&
      opened.schedule.type !== "webhook" &&
      (opened.updatedAt !== live.updatedAt ||
        !!live.matterTrigger ||
        live.schedule.type === "webhook"))
  );
}

export function isMainDestination(
  bot: Pick<MatterBot, "id" | "archivedAt" | "mainThreadId" | "projectId"> | undefined | null,
  chat: Pick<
    NonNullable<ReturnType<typeof useScheduledTaskThread>>,
    "id" | "projectId" | "archivedAt" | "deletedAt"
  > | null,
  binding: { botId?: string | null; projectId: string | null; threadId: string | null } | null,
) {
  return !!(
    bot &&
    chat &&
    binding &&
    bot.id === binding.botId &&
    bot.archivedAt === null &&
    chat.archivedAt === null &&
    chat.deletedAt === null &&
    bot.mainThreadId === matterBotMainThreadId(bot.id) &&
    bot.mainThreadId === chat.id &&
    binding.threadId === chat.id &&
    binding.projectId === chat.projectId &&
    (bot.projectId === null || bot.projectId === chat.projectId)
  );
}

export function chooseInput(
  files: InputFiles,
  replace: string | null,
  file: MatterRoutineInput,
): InputFiles {
  if (files.some((item) => item.artifactId !== replace && item.artifactId === file.artifactId))
    return files;
  if (replace === null) return files.length < MATTER_ROUTINE_INPUT_LIMIT ? [...files, file] : files;
  return files.map((item) => (item.artifactId === replace ? file : item));
}

export function inputSaveRequest(
  task: ScheduledTaskUpsertInput,
  botId: string,
  opened: ScheduledTask | null,
  files: InputFiles,
): ScheduledTaskWithInputsUpsertInput | null {
  if (
    !task.threadId ||
    (task.botId !== undefined && task.botId !== botId) ||
    task.unbindThread ||
    (task.threadMode && task.threadMode !== "continue") ||
    (!opened && (task.id || task.requireExisting || !files.length)) ||
    task.matterTrigger ||
    task.schedule.type === "webhook" ||
    (opened &&
      (opened.id !== task.id ||
        opened.botId !== botId ||
        opened.projectId !== task.projectId ||
        opened.threadId !== task.threadId ||
        opened.matterTrigger ||
        opened.schedule.type === "webhook" ||
        (opened.matterInputs?.invalid && files.length > 0)))
  )
    return null;
  return {
    task: { ...task, botId, ...(opened ? { id: opened.id, requireExisting: true } : {}) },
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

export function savedInputsMatch(input: ScheduledTaskWithInputsUpsertInput, saved: ScheduledTask) {
  const { task, files, expected } = input;
  const stored = saved.matterInputs;
  return (
    !!stored &&
    !stored.invalid &&
    stored.revision === (expected?.revision ?? 0) + 1 &&
    (!expected || (task.id === saved.id && expected.createdAt === saved.createdAt)) &&
    saved.botId === task.botId &&
    saved.threadId === task.threadId &&
    saved.projectId === task.projectId &&
    !saved.matterTrigger &&
    saved.schedule.type !== "webhook" &&
    sameFiles(files, stored.files)
  );
}
