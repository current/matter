import {
  EnvironmentId,
  type MatterBot,
  type MatterBotArtifact,
  type MatterBotMemoryFile,
  type MatterBotWithActivity,
  ModelSelection,
  ProjectId,
  type ScheduledTask,
  ScheduledTaskId,
  type ScheduledTaskUpsertInput,
  ThreadId,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import type { MatterApiConfig } from "../../../addons/matterApi";
import { matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { matterBotsApi } from "./matterBotsApi";

const artifactMarker = /^Update Matter artifact ([a-zA-Z0-9-]+)\./;

export function routineOmission(
  task: ScheduledTask,
  bot: MatterBot,
  hasProject: boolean,
  artifacts: readonly MatterBotArtifact[] | undefined,
) {
  if (task.botId !== bot.id || !bot.mainThreadId || task.threadId !== bot.mainThreadId)
    return "chat";
  if (bot.projectId !== null && bot.projectId !== task.projectId) return "project";
  if (task.blockedByPolicy) return "policy";
  if (task.matterTrigger) return task.matterTrigger.type;
  if (task.schedule.type === "webhook" || task.schedule.type === "once") return task.schedule.type;
  if (task.schedule.type === "interval" && task.schedule.everyMs < 60000) return "interval";
  const artifact = artifactMarker.exec(task.prompt)?.[1];
  if (artifact && artifacts && !artifacts.some((item) => item.id === artifact)) return "artifact";
  return hasProject ? null : "workspace";
}

export function portableRoutines(
  tasks: readonly ScheduledTask[],
  bot: MatterBot,
  artifacts?: readonly MatterBotArtifact[],
) {
  return tasks.filter((task) => routineOmission(task, bot, true, artifacts) === null);
}

export function canMoveBot(bot: MatterBotWithActivity) {
  return (
    !bot.archivedAt &&
    !bot.signInSite &&
    (bot.enabled ? bot.activity === "idle" : bot.activity === "offline")
  );
}

type Computer = { id: EnvironmentId; config: MatterApiConfig };

// Only bindings and revision checks belong in local recovery storage. Re-read all private
// content from the original computer, even when the last write may have succeeded.
export const TransferCheckpoint = Schema.Struct({
  destinationId: EnvironmentId,
  targetId: Schema.String,
  threadId: ThreadId,
  handle: Schema.String,
  projectId: Schema.NullOr(ProjectId),
  selection: ModelSelection,
  memory: Schema.Array(Schema.Struct({ path: Schema.String, sha256: Schema.String })),
  artifacts: Schema.Array(Schema.Struct({ sourceId: Schema.String, copyId: Schema.String })),
});
export type TransferCheckpoint = typeof TransferCheckpoint.Type;

function check(valid: boolean): asserts valid {
  if (!valid) throw new Error("Transfer verification failed");
}

function sameFiles(a: readonly MatterBotMemoryFile[], b: readonly MatterBotMemoryFile[]) {
  const expected = new Map(a.map((file) => [file.path, file.sha256]));
  return a.length === b.length && b.every((file) => expected.get(file.path) === file.sha256);
}

async function library(config: MatterApiConfig, id: string, signal: AbortSignal) {
  const items = await matterBotArtifactsApi.list(config, id, signal);
  // A missing route or an older host returning the bot itself cannot prove an empty library.
  check(
    items !== null &&
      new Set(items.map((item) => item.id)).size === items.length &&
      items.every(
        (item) =>
          item.botId === id && !!item.id && Number.isSafeInteger(item.version) && item.version > 0,
      ),
  );
  return items;
}

export async function transferInventory(config: MatterApiConfig, id: string, signal: AbortSignal) {
  const [files, artifacts] = await Promise.all([
    matterBotsApi.memoryFiles(config, id),
    library(config, id, signal),
  ]);
  check(
    files.length > 0 &&
      files.every((file) => !!file.path && !!file.sha256) &&
      new Set(files.map((file) => file.path)).size === files.length,
  );
  return { files, artifacts };
}

type Inventory = Awaited<ReturnType<typeof transferInventory>>;

function sameInventory(a: Inventory, b: Inventory) {
  return sameFiles(a.files, b.files) && Equal.equals(a.artifacts, b.artifacts);
}

function verifyRoutine(saved: ScheduledTask, input: ScheduledTaskUpsertInput) {
  check(
    saved.id === input.id &&
      saved.enabled === false &&
      !saved.matterTrigger &&
      saved.lastRunStatus === "never" &&
      saved.botId === input.botId &&
      saved.threadId === input.threadId &&
      saved.projectId === input.projectId &&
      saved.title === input.title &&
      saved.prompt === input.prompt &&
      Equal.equals(saved.schedule, input.schedule) &&
      saved.runtimeMode === "approval-required" &&
      saved.interactionMode === "default" &&
      Equal.equals(saved.modelSelection, input.modelSelection),
  );
}

async function copyMemory(
  from: MatterApiConfig,
  to: MatterApiConfig,
  bot: MatterBot,
  target: MatterBot,
  files: Inventory["files"],
  initial: Inventory["files"],
  resume?: TransferCheckpoint,
) {
  const previous = new Map(initial.map((file) => [file.path, file.sha256]));
  const attempted = new Map(resume?.memory.map((file) => [file.path, file.sha256]));
  const paths = new Set(files.map((file) => file.path));
  check(
    initial.every((file) => paths.has(file.path)) &&
      (!resume || resume.memory.every((file) => paths.has(file.path))),
  );
  for (const { path, sha256 } of files) {
    const expectedSha256 = previous.get(path) ?? null;
    if (expectedSha256 === sha256) continue;
    if (expectedSha256 !== null && attempted.get(path) !== expectedSha256) {
      // A new bot starts with these two files. Never overwrite a user's edits to a staged copy.
      const seed =
        path === "MEMORY.md"
          ? "# Memory\n"
          : path === "IDENTITY.md"
            ? `# ${bot.name}\n\n${bot.rolePrompt}\n`
            : null;
      check(
        seed !== null && (await matterBotsApi.readMemory(to, target.id, path)).content === seed,
      );
    }
    const { file, content } = await matterBotsApi.readMemory(from, bot.id, path);
    check(file.path === path && file.sha256 === sha256);
    const result = await matterBotsApi.writeMemory(to, target.id, {
      path,
      content,
      expectedSha256,
    });
    check(result.path === path && result.sha256 === sha256);
  }
}

export type TransferStep = "profile" | "memory" | "artifacts" | "routines" | "verify" | "pause";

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
  onCheckpoint,
  resume,
  reviewed,
  readRoutines,
  readDestinationRoutines,
  onStep,
}: {
  source: Computer;
  destination: Computer;
  bot: MatterBotWithActivity;
  projectId: ProjectId | null;
  handle: string;
  selection: ModelSelection;
  routines: readonly ScheduledTask[];
  scratchId: ProjectId | null;
  saveRoutine: (input: ScheduledTaskUpsertInput) => Promise<void | ScheduledTask>;
  onStaged: (id: string) => void;
  onCheckpoint?: (checkpoint: TransferCheckpoint) => void;
  resume?: TransferCheckpoint;
  reviewed?: Inventory;
  readRoutines?: () => readonly ScheduledTask[];
  readDestinationRoutines?: () => readonly ScheduledTask[];
  onStep?: (step: TransferStep) => void;
}) {
  const from = source.config;
  const to = destination.config;
  const verifySource = async (expected = bot) => {
    const current = await matterBotsApi.get(from, bot.id);
    check(canMoveBot(current) && Equal.equals(current, expected));
    check(
      !routines.some((task) => task.lastRunStatus === "running") &&
        (!readRoutines || Equal.equals(readRoutines(), routines)),
    );
  };
  check(
    source.id !== destination.id &&
      from.baseUrl !== to.baseUrl &&
      (bot.projectId === null) === (projectId === null),
  );
  if (resume)
    check(
      resume.destinationId === destination.id &&
        resume.projectId === projectId &&
        resume.handle === handle &&
        Equal.equals(resume.selection, selection),
    );
  await verifySource();
  const signal = new AbortController().signal;
  const inventory = await transferInventory(from, bot.id, signal);
  check(!reviewed || sameInventory(reviewed, inventory));
  const { files, artifacts } = inventory;
  const scheduleProject = projectId ?? scratchId;
  const scheduled = scheduleProject ? portableRoutines(routines, bot, artifacts) : [];
  const profile = {
    name: bot.name,
    handle,
    rolePrompt: bot.rolePrompt,
    avatar:
      bot.avatar.kind === "mascot"
        ? bot.avatar
        : ({ kind: "mascot", shape: 0, color: "blue" } as const),
    usageCap: bot.usageCap,
    projectId,
    enabled: false,
    providerInstanceId: selection.instanceId,
    model: selection.model,
    options: selection.options ?? [],
    grants: { delegate: false, createBots: false, browser: false, messageBots: false },
  };
  onStep?.("profile");
  const staged = resume && (await matterBotsApi.get(to, resume.targetId));
  if (resume) check(!!staged && !staged.enabled && canMoveBot(staged));
  const target = staged ?? (await matterBotsApi.create(to, profile));
  check(
    !!target.id &&
      !!target.mainThreadId &&
      (!resume || (resume.targetId === target.id && resume.threadId === target.mainThreadId)),
  );
  const threadId = target.mainThreadId;
  const artifactIds = new Map(resume?.artifacts.map((item) => [item.sourceId, item.copyId]));
  const memory = files.map(({ path, sha256 }) => ({ path, sha256 }));
  const remember = () =>
    onCheckpoint?.({
      targetId: target.id,
      threadId,
      destinationId: destination.id,
      projectId,
      handle,
      selection,
      memory,
      artifacts: Array.from(artifactIds, ([sourceId, copyId]) => ({ sourceId, copyId })),
    });
  if (!resume) {
    onStaged(target.id);
    remember();
  }
  const verifyProfile = (copy: MatterBot) => {
    check(
      copy.enabled === false &&
        copy.id === target.id &&
        copy.mainThreadId === target.mainThreadId &&
        !copy.archivedAt &&
        copy.rolePrompt === bot.rolePrompt &&
        copy.name === bot.name &&
        copy.handle === handle &&
        Equal.equals(copy.avatar, profile.avatar) &&
        Equal.equals(copy.options, selection.options ?? []) &&
        copy.model === selection.model &&
        copy.providerInstanceId === selection.instanceId &&
        copy.projectId === projectId &&
        !Object.values(copy.grants).some(Boolean) &&
        copy.usageCap === bot.usageCap,
    );
  };
  verifyProfile(target);
  onStep?.("artifacts");
  const initial = await transferInventory(to, target.id, signal);
  check(initial.artifacts.every((item) => item.version === 1));
  const known = new Set(artifactIds.values());
  const unmatched = initial.artifacts.filter((item) => !known.has(item.id));
  // Writes are sequential, so only one artifact can have committed without its ID reaching us.
  check(
    unmatched.length <= (resume ? 1 : 0) &&
      initial.artifacts.length === artifactIds.size + unmatched.length,
  );
  if (bot.voice && !target.voice) await matterBotsApi.update(to, target.id, { voice: bot.voice });
  else check((target.voice ?? null) === (bot.voice ?? null));
  onStep?.("memory");
  await copyMemory(from, to, bot, target, files, initial.files, resume);
  if (resume) remember();
  onStep?.("artifacts");
  for (const item of artifacts) {
    const original = await matterBotArtifactsApi.read(from, bot.id, item.id, signal, item.version);
    check(
      original.botId === bot.id &&
        original.id === item.id &&
        original.version === item.version &&
        original.kind === item.kind &&
        original.title === item.title &&
        typeof original.content === "string",
    );
    const existing = artifactIds.get(item.id);
    const copyId =
      existing ??
      unmatched.pop()?.id ??
      (
        await matterBotArtifactsApi.create(to, target.id, {
          title: original.title,
          kind: original.kind,
          content: original.content,
        })
      ).id;
    const saved = await matterBotArtifactsApi.read(to, target.id, copyId, signal);
    check(
      saved.botId === target.id &&
        saved.id === copyId &&
        saved.version === 1 &&
        saved.content === original.content &&
        saved.title === original.title &&
        saved.kind === original.kind,
    );
    if (!existing) {
      artifactIds.set(item.id, copyId);
      remember();
    }
  }
  const copied = new Set(artifactIds.values());
  check(
    !unmatched.length && copied.size === artifacts.length && artifactIds.size === artifacts.length,
  );
  onStep?.("routines");
  const planned = scheduled.map((task) => {
    check(
      !!scheduleProject &&
        (task.schedule.type === "fixed_time" || task.schedule.type === "interval"),
    );
    return {
      id: ScheduledTaskId.make(`scheduled-task:move:${target.id}:${task.id}`),
      title: task.title,
      prompt: task.prompt.replace(
        artifactMarker,
        (_, id: string) => `Update Matter artifact ${artifactIds.get(id)}.`,
      ),
      enabled: false,
      schedule: task.schedule,
      botId: target.id,
      threadId,
      projectId: scheduleProject,
      modelSelection: selection,
      workspaceStrategy: { type: "root" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      creationSource: "web",
    } satisfies ScheduledTaskUpsertInput;
  });
  const checkRoutines = (complete: boolean) => {
    const existing = new Map(readDestinationRoutines?.().map((task) => [task.id, task]));
    const bound = [...existing.values()].filter((task) => task.botId === target.id);
    check(!complete || !readDestinationRoutines || bound.length === planned.length);
    check(bound.every((saved) => planned.some((task) => task.id === saved.id)));
    for (const input of planned) {
      const saved = existing.get(input.id);
      if (saved) verifyRoutine(saved, input);
    }
    return existing;
  };
  const existing = checkRoutines(false);
  for (const input of planned) {
    if (existing.has(input.id)) continue;
    const saved = await saveRoutine(input);
    if (saved) verifyRoutine(saved, input);
  }
  onStep?.("verify");
  const verifyTransfer = async () => {
    const [copy, stored, latest] = await Promise.all([
      matterBotsApi.get(to, target.id),
      transferInventory(to, target.id, signal),
      transferInventory(from, bot.id, signal),
    ]);
    verifyProfile(copy);
    checkRoutines(true);
    check(
      canMoveBot(copy) &&
        (copy.voice ?? null) === (bot.voice ?? null) &&
        sameFiles(files, stored.files) &&
        sameInventory(inventory, latest) &&
        stored.artifacts.length === copied.size &&
        stored.artifacts.every((item) => item.version === 1 && copied.has(item.id)),
    );
  };
  await verifyTransfer();
  await verifySource();
  if (bot.enabled) {
    onStep?.("pause");
    await matterBotsApi.update(from, bot.id, { enabled: false });
    await verifyTransfer();
    await verifySource({ ...bot, enabled: false, activity: "offline" });
  }
  return target.id;
}
