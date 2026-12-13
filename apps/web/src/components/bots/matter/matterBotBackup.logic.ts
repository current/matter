import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  MatterBot,
  type MatterBotArtifact,
  type MatterBotArtifactCreateRequest,
  MatterBotArtifactDetail,
  MatterBotCreateRequest,
  matterBotMainThreadId,
  type MatterBotMemoryFile,
  MatterBotMemoryWriteRequest,
  type MatterBotWithActivity,
  ModelSelection,
  type ProjectId,
} from "@t3tools/contracts";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { MatterApiError, type MatterApiConfig } from "../../../addons/matterApi";
import { type BotArchive, validateBotArchive } from "./matterBotArchive";
import { matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { matterBotsApi } from "./matterBotsApi";
import { canMoveBot, transferInventory } from "./matterBotTransfer.logic";

const maxBytes = 32 * 1024 * 1024;
const isBot = Schema.is(MatterBot);
const isBotId = Schema.is(MatterBot.fields.id);
const isMemoryContent = Schema.is(MatterBotMemoryWriteRequest.fields.content);
const isSelection = Schema.is(ModelSelection);
const isCreateRequest = Schema.is(MatterBotCreateRequest);
const isArtifact = Schema.is(MatterBotArtifactDetail);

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

function sameRevision(a: MatterBotArtifact, b: MatterBotArtifact) {
  return (
    a.id === b.id &&
    a.botId === b.botId &&
    a.version === b.version &&
    a.kind === b.kind &&
    a.title === b.title &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt
  );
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
  const inventory = await transferInventory(config, bot.id, signal);
  signal.throwIfAborted();
  check(inventory.files.length <= 512);
  const { name, avatar, rolePrompt, usageCap } = bot;
  const memory: BotArchive["memory"][number][] = [];
  const artifacts: MatterBotArtifactCreateRequest[] = [];
  const archive = {
    version: 1,
    createdAt: new Date().toISOString(),
    profile: {
      name,
      rolePrompt,
      usageCap,
      avatar:
        avatar.kind === "mascot"
          ? { kind: avatar.kind, shape: avatar.shape, color: avatar.color }
          : { kind: "mascot", shape: 0, color: "blue" },
    },
    projectRequired: bot.projectId !== null,
    memory,
    artifacts,
  } satisfies BotArchive;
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
    check(isArtifact(detail) && sameRevision(detail, item));
    const { title, kind, content } = detail;
    append(artifacts, { title, kind, content });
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
  signal,
  onCreated,
}: {
  config: MatterApiConfig;
  archive: BotArchive;
  name: string;
  handle: string;
  selection: ModelSelection;
  projectId: ProjectId | null;
  signal: AbortSignal;
  onCreated: (id: string) => void;
}): Promise<string> {
  signal.throwIfAborted();
  const { profile, projectRequired, memory, artifacts } = validateBotArchive(archive);
  check(isSelection(selection) && (!projectRequired || !!projectId));
  const input = {
    name: name.trim(),
    handle,
    projectId,
    rolePrompt: profile.rolePrompt,
    avatar: profile.avatar,
    usageCap: profile.usageCap,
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
  const seeds = new Map([
    ["IDENTITY.md", `# ${input.name}\n\n${input.rolePrompt}\n`],
    ["MEMORY.md", "# Memory\n"],
  ]);
  check(!initial.artifacts.length && initial.files.length === seeds.size);
  const verified = new Map<string, MatterBotMemoryFile>();
  for (const file of initial.files) {
    check(
      seeds.has(file.path) && (await readFile(config, id, file, signal)) === seeds.get(file.path),
    );
    verified.set(file.path, file);
  }
  await verifyTarget();
  for (const { path, content } of memory) {
    signal.throwIfAborted();
    if (seeds.get(path) === content) continue;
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
  for (const { title, kind, content } of artifacts) {
    signal.throwIfAborted();
    const created = await matterBotArtifactsApi.create(config, id, { title, kind, content });
    signal.throwIfAborted();
    check(
      isArtifact(created) &&
        created.botId === id &&
        !copies.has(created.id) &&
        created.version === 1 &&
        created.title === title &&
        created.kind === kind &&
        created.content === content,
    );
    const saved = await matterBotArtifactsApi.read(config, id, created.id, signal, 1);
    check(sameRevision(created, saved) && saved.content === content);
    copies.set(created.id, created);
  }
  signal.throwIfAborted();
  const stored = await transferInventory(config, id, signal);
  check(
    stored.files.length === memory.length &&
      stored.files.every((file) => Equal.equals(verified.get(file.path), file)) &&
      stored.artifacts.length === copies.size &&
      stored.artifacts.every((item) => {
        const copy = copies.get(item.id);
        return !!copy && sameRevision(copy, item);
      }),
  );
  await verifyTarget();
  return id;
}
