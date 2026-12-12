import type {
  EnvironmentId,
  MatterBot,
  MatterBotMemoryFile,
  MatterBotWithActivity,
  ModelSelection,
  ProjectId,
  ScheduledTask,
  ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { artifactErrorCode, matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { matterBotsApi } from "./matterBotsApi";

export const portableRoutines = (tasks: readonly ScheduledTask[], bot: MatterBot) =>
  tasks.filter(
    (task) =>
      task.botId === bot.id &&
      task.threadId === bot.mainThreadId &&
      (bot.projectId === null || bot.projectId === task.projectId) &&
      !task.matterTrigger &&
      !task.blockedByPolicy &&
      (task.schedule.type === "fixed_time" ||
        (task.schedule.type === "interval" && task.schedule.everyMs >= 60000)),
  );

export function canMoveBot(bot: MatterBotWithActivity) {
  return (
    !bot.archivedAt &&
    !bot.signInSite &&
    (bot.enabled ? bot.activity === "idle" : bot.activity === "offline")
  );
}

type Computer = { id: EnvironmentId; config: MatterApiConfig };

function sameFiles(a: readonly MatterBotMemoryFile[], b: readonly MatterBotMemoryFile[]) {
  const expected = new Map(a.map((file) => [file.path, file.sha256]));
  return expected.size === b.length && b.every((file) => expected.get(file.path) === file.sha256);
}

async function library(config: MatterApiConfig, id: string, signal: AbortSignal) {
  try {
    return await matterBotArtifactsApi.list(config, id, signal);
  } catch (error) {
    // Only a missing route on a pre-artifact host means there is no library.
    if (artifactErrorCode(error) === "http_404") return null;
    throw error;
  }
}

// Never resume either side automatically. After an interrupted write the two hosts may
// disagree about what committed, and credentials and grants must be reviewed on arrival.
export async function moveMatterBot({
  source,
  destination,
  bot,
  projectId,
  handle,
  selection,
  routines,
  scratchId,
  saveRoutine,
  onStaged,
}: {
  source: Computer;
  destination: Computer;
  bot: MatterBotWithActivity;
  projectId: ProjectId | null;
  handle: string;
  selection: ModelSelection;
  routines: readonly ScheduledTask[];
  scratchId: ProjectId | null;
  saveRoutine: (input: ScheduledTaskUpsertInput) => Promise<void>;
  onStaged: (id: string) => void;
}) {
  const from = source.config;
  const to = destination.config;
  const check = (valid: boolean) => {
    if (!valid) throw new Error("Transfer verification failed");
  };
  const verifySource = async () => {
    const current = await matterBotsApi.get(from, bot.id);
    check(canMoveBot(current) && Equal.equals(current, bot));
  };
  check(
    source.id !== destination.id &&
      from !== to &&
      (bot.projectId === null) === (projectId === null),
  );
  await verifySource();
  const signal = new AbortController().signal;
  const [files, artifacts] = await Promise.all([
    matterBotsApi.memoryFiles(from, bot.id),
    library(from, bot.id, signal),
  ]);
  const scheduled = portableRoutines(routines, bot);
  const scheduleProject = projectId ?? scratchId;
  check(!scheduled.length || scheduleProject !== null);
  const target = await matterBotsApi.create(to, {
    name: bot.name,
    handle,
    rolePrompt: bot.rolePrompt,
    avatar: bot.avatar.kind === "mascot" ? bot.avatar : { kind: "mascot", shape: 0, color: "blue" },
    usageCap: bot.usageCap,
    projectId,
    enabled: false,
    providerInstanceId: selection.instanceId,
    model: selection.model,
    options: selection.options ?? [],
    grants: { delegate: false, createBots: false, browser: false, messageBots: false },
  });
  onStaged(target.id);
  check(!target.enabled && !!target.mainThreadId && target.projectId === projectId);
  if (bot.voice) await matterBotsApi.update(to, target.id, { voice: bot.voice });
  const initial = await matterBotsApi.memoryFiles(to, target.id);
  for (const file of files) {
    const { file: read, content } = await matterBotsApi.readMemory(from, bot.id, file.path);
    check(read.path === file.path && read.sha256 === file.sha256);
    const previous = initial.find((item) => item.path === file.path)?.sha256 ?? null;
    if (previous === file.sha256) continue;
    const result = await matterBotsApi.writeMemory(to, target.id, {
      path: file.path,
      content,
      expectedSha256: previous,
    });
    check(result.sha256 === file.sha256);
  }
  const copiedArtifacts = new Set<string>();
  const artifactIds = new Map<string, string>();
  for (const item of artifacts ?? []) {
    const original = await matterBotArtifactsApi.read(from, bot.id, item.id, signal, item.version);
    check(
      original.botId === bot.id && original.id === item.id && original.version === item.version,
    );
    const created = await matterBotArtifactsApi.create(to, target.id, {
      title: original.title,
      kind: original.kind,
      content: original.content,
    });
    const saved = await matterBotArtifactsApi.read(to, target.id, created.id, signal);
    check(
      saved.botId === target.id &&
        saved.id === created.id &&
        saved.version === 1 &&
        !copiedArtifacts.has(saved.id) &&
        saved.content === original.content &&
        saved.title === original.title &&
        saved.kind === original.kind,
    );
    copiedArtifacts.add(saved.id);
    artifactIds.set(item.id, saved.id);
  }
  for (const task of scheduled) {
    if (!scheduleProject || task.schedule.type === "webhook") continue;
    await saveRoutine({
      title: task.title,
      prompt: task.prompt.replace(
        /^(Update Matter artifact )([a-zA-Z0-9-]+)\./,
        (original: string, prefix: string, id: string) => {
          const copyId = artifactIds.get(id);
          return copyId ? prefix + copyId + "." : original;
        },
      ),
      enabled: false,
      schedule: task.schedule,
      botId: target.id,
      threadId: target.mainThreadId,
      projectId: scheduleProject,
      modelSelection: selection,
      workspaceStrategy: { type: "root" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      creationSource: "web",
    });
  }
  const [copy, stored, latest, latestLibrary, copiedLibrary] = await Promise.all([
    matterBotsApi.get(to, target.id),
    matterBotsApi.memoryFiles(to, target.id),
    matterBotsApi.memoryFiles(from, bot.id),
    library(from, bot.id, signal),
    copiedArtifacts.size ? library(to, target.id, signal) : [],
  ]);
  check(
    copiedLibrary !== null &&
      copiedLibrary.length === copiedArtifacts.size &&
      copiedLibrary.every(
        (item) => item.botId === target.id && item.version === 1 && copiedArtifacts.has(item.id),
      ) &&
      !copy.enabled &&
      copy.id === target.id &&
      copy.mainThreadId === target.mainThreadId &&
      !copy.archivedAt &&
      copy.rolePrompt === bot.rolePrompt &&
      copy.name === bot.name &&
      copy.handle === handle &&
      Equal.equals(copy.options, selection.options ?? []) &&
      copy.model === selection.model &&
      copy.providerInstanceId === selection.instanceId &&
      copy.projectId === projectId &&
      !Object.values(copy.grants).some(Boolean) &&
      (copy.voice ?? null) === (bot.voice ?? null) &&
      copy.usageCap === bot.usageCap &&
      sameFiles(files, stored) &&
      sameFiles(files, latest) &&
      Equal.equals(artifacts, latestLibrary),
  );
  await verifySource();
  if (bot.enabled) {
    await matterBotsApi.update(from, bot.id, { enabled: false });
    check(!(await matterBotsApi.get(from, bot.id)).enabled);
  }
  return target.id;
}
