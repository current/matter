import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { type ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import {
  type MatterBotArtifact,
  MatterBotArtifactDetail,
} from "@t3tools/contracts/matterBotArtifacts";
import {
  isMatterBotFreshMemoryInventory,
  isMatterBotFreshSeedContent,
  MatterBot,
  MatterBotCreateRequest,
  matterBotMainThreadId,
  MatterBotMemoryWriteRequest,
  MatterBotScratchpadItem,
  type MatterBotMemoryFile,
  type MatterBotWithActivity,
} from "@t3tools/contracts/matterNativeBots";
import { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { MatterApiError, type MatterApiConfig } from "../../../addons/matterApi";
import {
  type BotArchive,
  type BotArchiveRoutine,
  type BotArchiveScratchpadItem,
  type BotArchiveV2,
  validateBotArchive,
} from "./matterBotArchive";
import { matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { matterBotsApi } from "./matterBotsApi";
import {
  canMoveBot,
  checkProtectionSupport,
  hasInitialAccess,
  routineOmission,
  sameArtifactCopies,
  sameArtifactRevision,
  transferInventory,
} from "./matterBotTransfer.logic";

const maxBytes = 32 * 1024 * 1024;
const isBot = Schema.is(MatterBot);
const isBotId = Schema.is(MatterBot.fields.id);
const isMemoryContent = Schema.is(MatterBotMemoryWriteRequest.fields.content);
const isSelection = Schema.is(ModelSelection);
const isCreateRequest = Schema.is(MatterBotCreateRequest);
const isArtifact = Schema.is(MatterBotArtifactDetail);
const isScratchpadList = Schema.is(Schema.Array(MatterBotScratchpadItem));
const artifactMarker = /^Update Matter artifact ([a-zA-Z0-9-]+)\./;

function check(valid: boolean): asserts valid {
  if (!valid) throw new Error("Bot backup verification failed");
}

function verifyFile(file: MatterBotMemoryFile, path: string, content: string) {
  check(isMemoryContent(content));
  const bytes = utf8ToBytes(content);
  check(
    file.path === path && file.bytes === bytes.length && file.sha256 === bytesToHex(sha256(bytes)),
  );
}

async function readFile(
  config: MatterApiConfig,
  id: string,
  expected: MatterBotMemoryFile,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const { file, content } = await matterBotsApi.readMemory(config, id, expected.path);
  signal.throwIfAborted();
  check(Equal.equals(file, expected));
  verifyFile(file, expected.path, content);
  return content;
}

function scratchpadKey(item: BotArchiveScratchpadItem): string {
  return JSON.stringify([item.title, item.notes]);
}

function sameScratchpadSet(
  expected: readonly BotArchiveScratchpadItem[],
  actual: readonly BotArchiveScratchpadItem[],
) {
  if (expected.length !== actual.length) return false;
  const counts = new Map<string, number>();
  for (const item of expected) {
    const key = scratchpadKey(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const item of actual) {
    const key = scratchpadKey(item);
    const next = (counts.get(key) ?? 0) - 1;
    if (next < 0) return false;
    counts.set(key, next);
  }
  return true;
}

export async function captureBotBackup(
  config: MatterApiConfig,
  bot: MatterBotWithActivity,
  signal: AbortSignal,
): Promise<BotArchive> {
  const verifySource = async () => {
    signal.throwIfAborted();
    const current = await matterBotsApi.get(config, bot.id, signal);
    signal.throwIfAborted();
    check(canMoveBot(current) && Equal.equals(current, bot));
  };
  signal.throwIfAborted();
  check(isBot(bot) && canMoveBot(bot));
  await verifySource();
  const [inventory, openScratchpad, sourceRoutines] = await Promise.all([
    transferInventory(config, bot.id, signal),
    matterBotsApi.scratchpadList(config, bot.id, "open", signal),
    matterBotsApi.routines(config, bot.id, signal),
  ]);
  signal.throwIfAborted();
  check(inventory.files.length <= 512 && isScratchpadList(openScratchpad));
  const { name, avatar, rolePrompt, usageCap, description, replyMode, dailyCheckIns } = bot;
  const memory: BotArchiveV2["memory"][number][] = [];
  const artifacts: BotArchiveV2["artifacts"][number][] = [];
  const scratchpad: BotArchiveScratchpadItem[] = openScratchpad.map(({ title, notes }) => ({
    title,
    notes,
  }));
  const artifactIndexById = new Map(inventory.artifacts.map((item, idx) => [item.id, idx]));
  const routines: BotArchiveRoutine[] = [];
  for (const task of sourceRoutines as readonly ScheduledTask[]) {
    if (routineOmission(task, bot, true, inventory.artifacts) !== null) continue;
    if (task.schedule.type !== "fixed_time" && task.schedule.type !== "interval") continue;
    const matchedArtifactId = artifactMarker.exec(task.prompt)?.[1];
    const artifactIndex =
      matchedArtifactId !== undefined ? artifactIndexById.get(matchedArtifactId) : undefined;
    routines.push({
      title: task.title,
      prompt: task.prompt,
      schedule:
        task.schedule.type === "fixed_time"
          ? {
              type: "fixed_time",
              timeOfDay: task.schedule.timeOfDay,
              ...(task.schedule.weekdays !== undefined ? { weekdays: task.schedule.weekdays } : {}),
            }
          : { type: "interval", everyMs: task.schedule.everyMs },
      ...(task.inChat !== undefined ? { inChat: task.inChat } : {}),
      ...(task.threadMode !== undefined ? { threadMode: task.threadMode } : {}),
      ...(task.sendMode !== undefined ? { sendMode: task.sendMode } : {}),
      ...(artifactIndex !== undefined ? { artifactIndex } : {}),
    });
  }
  const archive: BotArchiveV2 = {
    version: 2,
    createdAt: new Date().toISOString(),
    profile: {
      name,
      rolePrompt,
      usageCap,
      avatar:
        avatar.kind === "mascot"
          ? { kind: avatar.kind, shape: avatar.shape, color: avatar.color }
          : { kind: "mascot", shape: 0, color: "blue" },
      ...(description !== undefined ? { description } : {}),
      ...(replyMode !== undefined ? { replyMode } : {}),
      ...(dailyCheckIns !== undefined ? { dailyCheckIns } : {}),
    },
    projectRequired: bot.projectId !== null,
    memory,
    artifacts,
    ...(scratchpad.length ? { scratchpad } : {}),
    ...(routines.length ? { routines } : {}),
  };
  // Inventory sizes exclude JSON escaping and artifacts. Count each encoded entry once as it arrives.
  let size = utf8ToBytes(JSON.stringify(archive)).length;
  let remaining = 0;
  for (const file of inventory.files) {
    check(Number.isSafeInteger(file.bytes) && file.bytes >= 0);
    remaining += file.bytes;
  }
  check(size + remaining <= maxBytes);
  function append<T>(items: T[], item: T) {
    size += utf8ToBytes(JSON.stringify(item)).length + (items.length ? 1 : 0);
    check(size + remaining <= maxBytes);
    items.push(item);
  }
  for (const file of inventory.files) {
    const content = await readFile(config, bot.id, file, signal);
    remaining -= file.bytes;
    append(memory, { path: file.path, content });
  }
  for (const item of inventory.artifacts) {
    signal.throwIfAborted();
    const detail = await matterBotArtifactsApi.read(config, bot.id, item.id, signal, item.version);
    signal.throwIfAborted();
    check(isArtifact(detail) && sameArtifactRevision(detail, item));
    const { title, kind, content } = detail;
    append(artifacts, {
      title,
      kind,
      content,
      ...(detail.botReadOnly ? { botReadOnly: true as const } : {}),
    });
  }
  signal.throwIfAborted();
  check(Equal.equals(inventory, await transferInventory(config, bot.id, signal)));
  await verifySource();
  return validateBotArchive(archive);
}

export async function restoreBotBackup({
  config,
  archive,
  name,
  handle,
  selection,
  projectId,
  scratchId = null,
  saveRoutine,
  signal,
  onCreated,
}: {
  config: MatterApiConfig;
  archive: BotArchive;
  name: string;
  handle: string;
  selection: ModelSelection;
  projectId: ProjectId | null;
  scratchId?: ProjectId | null;
  saveRoutine?: (input: ScheduledTaskUpsertInput) => Promise<void | ScheduledTask>;
  signal: AbortSignal;
  onCreated: (id: string) => void;
}): Promise<string> {
  signal.throwIfAborted();
  const validated = validateBotArchive(archive);
  const { profile, projectRequired, memory, artifacts } = validated;
  const scratchpad = validated.version === 2 ? (validated.scratchpad ?? []) : [];
  const routines = validated.version === 2 ? (validated.routines ?? []) : [];
  const description = validated.version === 2 ? validated.profile.description : undefined;
  const replyMode = validated.version === 2 ? validated.profile.replyMode : undefined;
  const dailyCheckIns = validated.version === 2 ? validated.profile.dailyCheckIns : undefined;
  check(isSelection(selection) && (!projectRequired || !!projectId));
  const scheduleProject = projectId ?? scratchId;
  check(!routines.length || !saveRoutine || !!scheduleProject);
  const input = {
    name: name.trim(),
    handle,
    projectId,
    rolePrompt: profile.rolePrompt,
    avatar: profile.avatar,
    usageCap: profile.usageCap,
    ...(description !== undefined ? { description } : {}),
    ...(replyMode !== undefined ? { replyMode } : {}),
    ...(dailyCheckIns !== undefined ? { dailyCheckIns } : {}),
    providerInstanceId: selection.instanceId,
    model: selection.model,
    options: selection.options ?? [],
    grants: { delegate: false, createBots: false, browser: false, messageBots: false },
    enabled: false,
  };
  check(!!handle && isCreateRequest(input));
  const [active, retired] = await Promise.all([
    matterBotsApi.list(config, signal),
    matterBotsApi.retired(config),
  ]);
  signal.throwIfAborted();
  const existing = [...active, ...retired];
  if (existing.some((bot) => bot.handle === handle)) {
    throw new MatterApiError({
      status: 409,
      code: "conflict",
      detail: undefined,
      message: "Handle in use",
    });
  }

  const needsProtection = artifacts.some((item) => item.botReadOnly);
  if (needsProtection) await checkProtectionSupport(config, signal, active);
  const target = await matterBotsApi.create(config, input);
  const { id } = target;
  check(isBotId(id) && !existing.some((bot) => bot.id === id));
  onCreated(id);
  signal.throwIfAborted();
  const threadId = matterBotMainThreadId(id);
  check(!existing.some((bot) => bot.mainThreadId === threadId));
  function verifyProfile(copy: MatterBot) {
    check(
      isBot(copy) &&
        copy.id === id &&
        copy.mainThreadId === threadId &&
        copy.createdBy === "user" &&
        copy.createdAt === target.createdAt &&
        !copy.lastRestore &&
        copy.archivedAt === null &&
        !copy.enabled &&
        !copy.voice &&
        Object.values(copy.grants).every((grant) => grant === false) &&
        copy.name === input.name &&
        copy.handle === handle &&
        copy.projectId === projectId &&
        copy.rolePrompt === input.rolePrompt &&
        copy.usageCap === input.usageCap &&
        (description === undefined || copy.description === description) &&
        (replyMode === undefined || copy.replyMode === replyMode) &&
        (dailyCheckIns === undefined || copy.dailyCheckIns === dailyCheckIns) &&
        Equal.equals(copy.avatar, input.avatar) &&
        copy.providerInstanceId === input.providerInstanceId &&
        copy.model === input.model &&
        Equal.equals(copy.options, input.options),
    );
  }
  async function verifyTarget() {
    signal.throwIfAborted();
    const current = await matterBotsApi.get(config, id, signal);
    signal.throwIfAborted();
    verifyProfile(current);
    check(canMoveBot(current));
  }
  verifyProfile(target);
  const initial = await transferInventory(config, id, signal);
  check(!needsProtection || initial.canProtect);
  check(
    !initial.artifacts.length &&
      isMatterBotFreshMemoryInventory(initial.files.map((file) => file.path)),
  );
  const verified = new Map<string, MatterBotMemoryFile>();
  const initialContents = new Map<string, string>();
  for (const file of initial.files) {
    const content = await readFile(config, id, file, signal);
    check(
      isMatterBotFreshSeedContent(file.path, content, {
        name: input.name,
        rolePrompt: input.rolePrompt,
      }),
    );
    verified.set(file.path, file);
    initialContents.set(file.path, content);
  }
  await verifyTarget();
  for (const { path, content } of memory) {
    signal.throwIfAborted();
    if (initialContents.get(path) === content) continue;
    const file = await matterBotsApi.writeMemory(config, id, {
      path,
      content,
      expectedSha256: verified.get(path)?.sha256 ?? null,
    });
    signal.throwIfAborted();
    verifyFile(file, path, content);
    check((await readFile(config, id, file, signal)) === content);
    verified.set(path, file);
  }

  if (artifacts.length) await verifyTarget();
  const copies = new Map<string, MatterBotArtifact>();
  const copyIdsByIndex: string[] = [];
  for (const draft of artifacts) {
    signal.throwIfAborted();
    const created = await matterBotArtifactsApi.create(config, id, draft);
    signal.throwIfAborted();
    check(
      isArtifact(created) &&
        created.botId === id &&
        !copies.has(created.id) &&
        created.version === 1 &&
        created.title === draft.title &&
        created.kind === draft.kind &&
        created.content === draft.content &&
        hasInitialAccess(created, draft.botReadOnly === true, initial.canProtect),
    );
    const saved = await matterBotArtifactsApi.read(config, id, created.id, signal, 1);
    check(sameArtifactRevision(created, saved) && saved.content === draft.content);
    copies.set(created.id, created);
    copyIdsByIndex.push(created.id);
  }

  if (scratchpad.length) {
    await verifyTarget();
    // Hosts list newest first, so add oldest first to preserve priority order.
    for (const item of scratchpad.toReversed()) {
      signal.throwIfAborted();
      await matterBotsApi.scratchpadAdd(config, id, {
        title: item.title,
        ...(item.notes ? { notes: item.notes } : {}),
      });
    }
    signal.throwIfAborted();
    const savedScratchpad = await matterBotsApi.scratchpadList(config, id, "open", signal);
    check(isScratchpadList(savedScratchpad) && sameScratchpadSet(scratchpad, savedScratchpad));
  }

  if (routines.length && saveRoutine && scheduleProject) {
    await verifyTarget();
    for (const [index, routine] of routines.entries()) {
      signal.throwIfAborted();
      const targetArtifactId =
        routine.artifactIndex !== undefined ? copyIdsByIndex[routine.artifactIndex] : undefined;
      const prompt =
        targetArtifactId !== undefined
          ? routine.prompt.replace(artifactMarker, `Update Matter artifact ${targetArtifactId}.`)
          : routine.prompt;
      await saveRoutine({
        id: ScheduledTaskId.make(`scheduled-task:restore:${id}:${index}`),
        title: routine.title,
        prompt,
        enabled: false,
        schedule: routine.schedule,
        botId: id,
        threadId,
        projectId: scheduleProject,
        modelSelection: selection,
        workspaceStrategy: { type: "root" },
        runtimeMode: "approval-required",
        interactionMode: "default",
        creationSource: "web",
        ...(routine.inChat !== undefined ? { inChat: routine.inChat } : {}),
        ...(routine.threadMode !== undefined ? { threadMode: routine.threadMode } : {}),
        ...(routine.sendMode !== undefined ? { sendMode: routine.sendMode } : {}),
      });
    }
  }

  signal.throwIfAborted();
  const stored = await transferInventory(config, id, signal);
  check(
    stored.files.length === verified.size &&
      stored.files.every((file) => Equal.equals(verified.get(file.path), file)) &&
      sameArtifactCopies(stored, copies),
  );
  await verifyTarget();
  return id;
}
