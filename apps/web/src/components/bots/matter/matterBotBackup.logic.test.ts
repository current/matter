import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { ProjectId, ScheduledTaskId } from "@t3tools/contracts/baseSchemas";
import type { MatterBotArtifactDetail } from "@t3tools/contracts/matterBotArtifacts";
import {
  matterBotMainThreadId,
  type MatterBotScratchpadItem,
  type MatterBotWithActivity,
} from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { expect, it, vi } from "vite-plus/test";

import type { BotArchive } from "./matterBotArchive";
import { matterBotArtifactsApi } from "./matterBotArtifactsApi";
import { captureBotBackup, restoreBotBackup } from "./matterBotBackup.logic";
import { matterBotsApi } from "./matterBotsApi";

const config = { baseUrl: "https://host.test", headers: { authorization: "private" } };
const sourceId = "a2abe684-7451-494d-bb00-6d764fa325b1";
const targetId = "e99b0722-5991-46b3-a155-9cd9c93f9e00";
const createdAt = "2026-01-01T00:00:00.000Z";
const archive: BotArchive = {
  version: 1,
  createdAt,
  profile: {
    name: "Scout",
    avatar: { kind: "mascot", shape: 2, color: "green" },
    rolePrompt: "Check reports",
    usageCap: 5,
  },
  projectRequired: true,
  memory: [
    { path: "IDENTITY.md", content: "Edited identity" },
    { path: "MEMORY.md", content: "Notes" },
    { path: "journal/2026-01-01.md", content: "Café" },
  ],
  artifacts: [{ title: "Report", kind: "doc", content: "Latest" }],
};
const source: MatterBotWithActivity = {
  ...archive.profile,
  id: sourceId,
  mainThreadId: matterBotMainThreadId(sourceId),
  createdAt,
  createdBy: "user",
  archivedAt: null,
  activity: "idle",
  enabled: true,
  handle: "scout",
  model: "old",
  providerInstanceId: ProviderInstanceId.make("old"),
  options: [{ id: "effort", value: "low" }],
  projectId: ProjectId.make("original"),
  voice: "private",
  grants: { email: true, delegate: true, createBots: true, browser: true, messageBots: true },
};
const target: MatterBotWithActivity = {
  ...archive.profile,
  id: targetId,
  mainThreadId: matterBotMainThreadId(targetId),
  createdAt,
  createdBy: "user",
  archivedAt: null,
  activity: "offline",
  enabled: false,
  name: "Copy",
  handle: "copy",
  model: "chosen",
  providerInstanceId: ProviderInstanceId.make("local"),
  options: [],
  projectId: ProjectId.make("chosen"),
  grants: { delegate: false, createBots: false, browser: false, messageBots: false },
};
const original: MatterBotArtifactDetail = {
  ...archive.artifacts[0]!,
  id: "65f72281-e984-40d3-be8a-15bc025c30dc",
  botId: source.id,
  version: 4,
  createdAt,
  updatedAt: createdAt,
  turns: [{ runId: "private", version: 2, title: "Old", excerpt: "Prior text" }],
};
const copy: MatterBotArtifactDetail = {
  ...archive.artifacts[0]!,
  id: "17be091d-d20a-4492-a5c3-f90116ad3810",
  botId: target.id,
  version: 1,
  createdAt,
  updatedAt: createdAt,
};
function metadata(path: string, content: string) {
  return {
    path,
    bytes: Buffer.byteLength(content),
    sha256: bytesToHex(sha256(utf8ToBytes(content))),
    updatedAt: createdAt,
  };
}

function host(access?: Pick<MatterBotArtifactDetail, "botReadOnly" | "botAccessVersion">) {
  const sourceItem = { ...original, ...access };
  const targetItem = access ? { ...copy, ...access, botAccessVersion: 0 } : copy;
  const mocks = new DisposableStack();
  mocks.use(vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected request")));
  const controller = new AbortController();
  const input = {
    config,
    archive,
    name: target.name,
    handle: target.handle,
    projectId: target.projectId,
    selection: { instanceId: target.providerInstanceId, model: target.model },
    signal: controller.signal,
    onCreated: vi.fn<(id: string) => void>(),
  };
  const originals = new Map(archive.memory.map(({ path, content }) => [path, content]));
  const files = new Map([
    ["IDENTITY.md", "# Copy\n\nCheck reports\n"],
    ["MEMORY.md", "# Memory\n"],
  ]);
  const memory = (id: string) => (id === sourceId ? originals : files);
  const artifacts: MatterBotArtifactDetail[] = [];
  const get = mocks.use(
    vi
      .spyOn(matterBotsApi, "get")
      .mockImplementation(async (_, id) => structuredClone(id === sourceId ? source : target)),
  );
  mocks.use(vi.spyOn(matterBotsApi, "list").mockResolvedValue([source]));
  mocks.use(
    vi
      .spyOn(matterBotsApi, "retired")
      .mockResolvedValue([{ ...source, handle: "retired", archivedAt: createdAt }]),
  );
  const create = mocks.use(vi.spyOn(matterBotsApi, "create").mockResolvedValue(target));
  const list = mocks.use(
    vi
      .spyOn(matterBotsApi, "memoryFiles")
      .mockImplementation(async (_, id) =>
        Array.from(memory(id), ([path, content]) => metadata(path, content)),
      ),
  );
  const read = mocks.use(
    vi.spyOn(matterBotsApi, "readMemory").mockImplementation(async (_, id, path) => {
      const content = memory(id).get(path)!;
      return { file: metadata(path, content), content };
    }),
  );
  const write = mocks.use(
    vi
      .spyOn(matterBotsApi, "writeMemory")
      .mockImplementation(async (_, id, { path, expectedSha256, content }) => {
        expect(id).toBe(targetId);
        expect(expectedSha256).toBe(
          files.has(path) ? metadata(path, files.get(path)!).sha256 : null,
        );
        files.set(path, content);
        return metadata(path, content);
      }),
  );
  const library = mocks.use(
    vi.spyOn(matterBotArtifactsApi, "library").mockImplementation(async (_, id) => ({
      canTrash: true,
      canProtect: !!access,
      artifacts: id === sourceId ? [sourceItem] : artifacts.slice(),
    })),
  );
  const add = mocks.use(
    vi.spyOn(matterBotArtifactsApi, "create").mockImplementation(async () => {
      artifacts.push(targetItem);
      return targetItem;
    }),
  );
  const revision = mocks.use(
    vi
      .spyOn(matterBotArtifactsApi, "read")
      .mockImplementation(async (_, id) => (id === sourceId ? sourceItem : targetItem)),
  );
  const sourceScratchpad: MatterBotScratchpadItem[] = [];
  const targetScratchpad: MatterBotScratchpadItem[] = [];
  const sourceRoutines: ScheduledTask[] = [];
  const scratchpadList = mocks.use(
    vi
      .spyOn(matterBotsApi, "scratchpadList")
      .mockImplementation(async (_, id) =>
        id === sourceId ? sourceScratchpad.slice() : targetScratchpad.slice(),
      ),
  );
  const scratchpadAdd = mocks.use(
    vi.spyOn(matterBotsApi, "scratchpadAdd").mockImplementation(async (_, id, item) => {
      const created: MatterBotScratchpadItem = {
        id: `sp-${targetScratchpad.length + 1}`,
        botId: id,
        title: item.title,
        notes: item.notes ?? "",
        status: "open",
        createdAt,
        updatedAt: createdAt,
      };
      targetScratchpad.unshift(created);
      return created;
    }),
  );
  const routines = mocks.use(
    vi.spyOn(matterBotsApi, "routines").mockImplementation(async () => sourceRoutines.slice()),
  );
  return {
    input,
    controller,
    get,
    create,
    list,
    read,
    write,
    files,
    originals,
    artifacts,
    sourceScratchpad,
    targetScratchpad,
    sourceRoutines,
    scratchpadList,
    scratchpadAdd,
    routines,
    library,
    add,
    revision,
    capture: () => captureBotBackup(config, source, input.signal),
    [Symbol.dispose]: () => mocks.dispose(),
  };
}

it("copies only portable fields and the current revision into a fresh paused bot", async () => {
  using h = host();
  const snapshot = await h.capture();
  expect(snapshot).toEqual({ ...archive, version: 2, createdAt: expect.any(String) });
  expect(h.revision).toHaveBeenCalledWith(config, sourceId, original.id, h.input.signal, 4);
  expect(await restoreBotBackup({ ...h.input, archive: snapshot })).toBe(targetId);
  expect(h.create).toHaveBeenCalledWith(config, {
    ...archive.profile,
    name: target.name,
    handle: target.handle,
    projectId: target.projectId,
    enabled: false,
    grants: target.grants,
    model: target.model,
    providerInstanceId: target.providerInstanceId,
    options: [],
  });
  expect(Array.from(h.files, ([path, content]) => ({ path, content }))).toEqual(archive.memory);
  expect(h.add).toHaveBeenCalledWith(config, targetId, archive.artifacts[0]);
  expect(h.revision).toHaveBeenLastCalledWith(config, targetId, copy.id, h.input.signal, 1);
});

it("restores old 2-file v1 backups onto fresh 3-file SQLite hosts while rejecting edited destination USER.md", async () => {
  using h = host();
  // Destination SQLite host seeds IDENTITY.md, MEMORY.md, and empty USER.md.
  h.files.set("USER.md", "");
  const legacyV1: BotArchive = {
    ...archive,
    version: 1,
    memory: [
      { path: "IDENTITY.md", content: "Old identity" },
      { path: "MEMORY.md", content: "Old notes" },
    ],
  };
  await expect(restoreBotBackup({ ...h.input, archive: legacyV1 })).resolves.toBe(targetId);
  expect(h.files.get("IDENTITY.md")).toBe("Old identity");
  expect(h.files.get("MEMORY.md")).toBe("Old notes");
  expect(h.files.get("USER.md")).toBe("");

  // Non-empty edited USER.md on destination must still be rejected.
  h.files.set("IDENTITY.md", "# Copy\n\nCheck reports\n");
  h.files.set("MEMORY.md", "# Memory\n");
  h.files.set("USER.md", "Operator edited user note");
  h.write.mockClear();
  await expect(restoreBotBackup({ ...h.input, archive: legacyV1 })).rejects.toThrow();
  expect(h.write).not.toHaveBeenCalled();
});

it("round-trips fresh 3-file SQLite v2 backups with populated USER.md, ARCHIVE.md, behavior settings, scratchpad, and routines", async () => {
  using h = host();
  const extendedSource: MatterBotWithActivity = {
    ...source,
    description: "Monitors daily releases",
    replyMode: "messages",
    dailyCheckIns: true,
  };
  const extendedTarget: MatterBotWithActivity = {
    ...target,
    description: "Monitors daily releases",
    replyMode: "messages",
    dailyCheckIns: true,
  };
  h.get.mockImplementation(async (_, id) =>
    structuredClone(id === sourceId ? extendedSource : extendedTarget),
  );
  h.create.mockResolvedValue(extendedTarget);
  h.originals.set("USER.md", "Owner prefers bullet lists\n");
  h.originals.set("ARCHIVE.md", "Archived sprint (saved 2026-01-01, ends 2026-01-05)\n");
  h.files.set("USER.md", "");
  h.sourceScratchpad.push(
    {
      id: "sp-src-1",
      botId: sourceId,
      title: "Check canary metrics",
      notes: "Review p95 after 14:00",
      status: "open",
      createdAt,
      updatedAt: createdAt,
    },
    {
      id: "sp-src-2",
      botId: sourceId,
      title: "Audit nightly logs",
      notes: "Confirm zero retries",
      status: "open",
      createdAt,
      updatedAt: createdAt,
    },
  );
  h.sourceRoutines.push({
    id: ScheduledTaskId.make("routine-1"),
    title: "Morning brief",
    prompt: `Update Matter artifact ${original.id}. Summarize status`,
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "08:30", weekdays: [1, 2, 3, 4, 5] },
    projectId: source.projectId!,
    threadId: source.mainThreadId!,
    botId: sourceId,
    inChat: true,
    threadMode: "continue",
    sendMode: "queue",
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: source.providerInstanceId, model: source.model },
    runtimeMode: "approval-required",
    interactionMode: "default",
    createdBy: "user",
    creationSource: "web",
    createdAt,
    updatedAt: createdAt,
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: "never",
    lastRunError: null,
    runCount: 0,
  });

  const snapshot = await captureBotBackup(config, extendedSource, h.input.signal);
  expect(snapshot.version).toBe(2);
  if (snapshot.version !== 2) throw new Error("Expected v2 archive");
  expect(snapshot.profile).toMatchObject({
    description: "Monitors daily releases",
    replyMode: "messages",
    dailyCheckIns: true,
  });
  expect(snapshot.memory).toEqual(
    expect.arrayContaining([
      { path: "USER.md", content: "Owner prefers bullet lists\n" },
      { path: "ARCHIVE.md", content: "Archived sprint (saved 2026-01-01, ends 2026-01-05)\n" },
    ]),
  );
  expect(snapshot.scratchpad).toEqual([
    { title: "Check canary metrics", notes: "Review p95 after 14:00" },
    { title: "Audit nightly logs", notes: "Confirm zero retries" },
  ]);
  expect(snapshot.routines).toEqual([
    {
      title: "Morning brief",
      prompt: `Update Matter artifact ${original.id}. Summarize status`,
      schedule: { type: "fixed_time", timeOfDay: "08:30", weekdays: [1, 2, 3, 4, 5] },
      inChat: true,
      threadMode: "continue",
      sendMode: "queue",
      artifactIndex: 0,
    },
  ]);

  // With nowhere to save the routines the restore stops before it makes a bot without them.
  await expect(
    restoreBotBackup({
      ...h.input,
      projectId: null,
      scratchId: null,
      archive: { ...snapshot, projectRequired: false },
      saveRoutine: async () => undefined,
    }),
  ).rejects.toThrow();
  expect(h.create).not.toHaveBeenCalled();

  const savedRoutines: ScheduledTaskUpsertInput[] = [];
  await expect(
    restoreBotBackup({
      ...h.input,
      archive: snapshot,
      saveRoutine: async (routineInput) => {
        savedRoutines.push(routineInput);
      },
    }),
  ).resolves.toBe(targetId);

  expect(h.files.get("USER.md")).toBe("Owner prefers bullet lists\n");
  expect(h.files.get("ARCHIVE.md")).toBe("Archived sprint (saved 2026-01-01, ends 2026-01-05)\n");
  // Hosts list newest first, so restore adds oldest first to preserve priority order.
  expect(h.scratchpadAdd.mock.calls.map(([, , item]) => item.title)).toEqual([
    "Audit nightly logs",
    "Check canary metrics",
  ]);
  expect(h.targetScratchpad).toEqual([
    expect.objectContaining({
      title: "Check canary metrics",
      notes: "Review p95 after 14:00",
      status: "open",
    }),
    expect.objectContaining({
      title: "Audit nightly logs",
      notes: "Confirm zero retries",
      status: "open",
    }),
  ]);
  expect(savedRoutines).toEqual([
    expect.objectContaining({
      botId: targetId,
      enabled: false,
      inChat: true,
      threadMode: "continue",
      sendMode: "queue",
      prompt: `Update Matter artifact ${copy.id}. Summarize status`,
    }),
  ]);
});

it("carries only the current lock into a backup and starts a new protected copy at revision zero", async () => {
  using h = host({ botReadOnly: true, botAccessVersion: 3 });
  h.library.mockResolvedValueOnce({ artifacts: [original], canTrash: true, canProtect: true });
  await expect(h.capture()).rejects.toThrow();
  expect(h.read).not.toHaveBeenCalled();
  h.revision.mockResolvedValueOnce({ ...original, botReadOnly: true, botAccessVersion: 5 });
  await expect(h.capture()).rejects.toThrow();
  const snapshot = await h.capture();
  const locked = { ...archive.artifacts[0]!, botReadOnly: true };
  expect(snapshot.artifacts).toEqual([locked]);
  await expect(restoreBotBackup({ ...h.input, archive: snapshot })).resolves.toBe(targetId);
  expect(h.add).toHaveBeenCalledWith(config, targetId, locked);
});

it("omits access metadata for an unlocked artifact so a legacy host can restore it", async () => {
  using h = host({ botReadOnly: false, botAccessVersion: 2 });
  expect((await h.capture()).artifacts).toStrictEqual(archive.artifacts);
});

it("refuses a known legacy host before creating a protected copy and stops on an unprotected reply", async () => {
  using h = host({ botReadOnly: true, botAccessVersion: 1 });
  const input = { ...h.input, archive: await h.capture() };
  h.library.mockResolvedValueOnce({ artifacts: [], canTrash: true, canProtect: false });
  await expect(restoreBotBackup(input)).rejects.toThrow();
  expect(h.create).not.toHaveBeenCalled();
  h.add.mockResolvedValueOnce(copy);
  await expect(restoreBotBackup(input)).rejects.toThrow();
  expect(h.add).toHaveBeenCalledTimes(1);
  expect(h.input.onCreated).toHaveBeenCalledWith(targetId);
});

it("withholds restore success if access changed after the saved revision was verified", async () => {
  using h = host({ botReadOnly: true, botAccessVersion: 1 });
  const input = { ...h.input, archive: await h.capture() };
  h.revision.mockImplementationOnce(async () => {
    const saved = h.artifacts[0]!;
    h.artifacts[0] = { ...saved, botAccessVersion: 2 };
    return saved;
  });
  await expect(restoreBotBackup(input)).rejects.toThrow();
  expect(h.add).toHaveBeenCalledTimes(1);
});

it("refuses an oversized inventory before fetching any file bodies", async () => {
  using h = host();
  h.list.mockResolvedValueOnce([{ ...metadata("MEMORY.md", ""), bytes: 32 * 1024 * 1024 }]);
  await expect(h.capture()).rejects.toThrow();
  h.list.mockResolvedValueOnce(
    Array.from({ length: 513 }, (_, i) => metadata(`topics/${i}.md`, "")),
  );
  await expect(h.capture()).rejects.toThrow();
  expect(h.read).not.toHaveBeenCalled();
});

it("rejects a mismatched digest or a journal entry added while capturing", async () => {
  using h = host();
  h.read.mockResolvedValueOnce({
    file: metadata("IDENTITY.md", "Edited identity"),
    content: "Modified value!",
  });
  await expect(h.capture()).rejects.toThrow();
  h.list
    .mockResolvedValueOnce(archive.memory.map(({ path, content }) => metadata(path, content)))
    .mockResolvedValueOnce([metadata("journal/2026-01-02.md", "Later")]);
  await expect(h.capture()).rejects.toThrow();
});

it("excludes image asset IDs and detects a source profile change during capture", async () => {
  using h = host();
  const bot: MatterBotWithActivity = { ...source, avatar: { kind: "image", assetId: "private" } };
  h.get.mockResolvedValue(bot);
  const snapshot = await captureBotBackup(config, bot, h.input.signal);
  expect(snapshot.profile.avatar).toEqual({ kind: "mascot", shape: 0, color: "blue" });
  h.get.mockResolvedValueOnce(source);
  await expect(h.capture()).rejects.toThrow();
});

it("validates the archive, destination choices and reserved handles before creating", async () => {
  using h = host();
  const invalid = { ...archive, grants: source.grants };
  for (const override of [
    { archive: invalid },
    { projectId: null },
    { selection: { ...h.input.selection, model: "" } },
    { handle: source.handle },
    { handle: "retired" },
  ]) {
    await expect(restoreBotBackup({ ...h.input, ...override })).rejects.toThrow();
  }
  expect(h.create).not.toHaveBeenCalled();
});

it("refuses a reused identity, a changed grant or edited seed before writing", async () => {
  using h = host();
  h.create.mockResolvedValueOnce(source);
  await expect(restoreBotBackup(h.input)).rejects.toThrow();
  expect(h.input.onCreated).not.toHaveBeenCalled();
  h.get.mockResolvedValueOnce({ ...target, mainThreadId: source.mainThreadId });
  await expect(restoreBotBackup(h.input)).rejects.toThrow();
  h.get.mockResolvedValueOnce({ ...target, grants: source.grants });
  await expect(restoreBotBackup(h.input)).rejects.toThrow();
  expect(h.input.onCreated).toHaveBeenCalledWith(targetId);
  h.files.set("MEMORY.md", "Operator's edit");
  await expect(restoreBotBackup(h.input)).rejects.toThrow();
  expect(h.write).not.toHaveBeenCalled();
  expect(h.add).not.toHaveBeenCalled();
});

it("reports a created bot on cancellation and stops before issuing further requests", async () => {
  using h = host();
  h.create.mockImplementationOnce(async () => {
    h.controller.abort();
    return target;
  });
  await expect(restoreBotBackup(h.input)).rejects.toMatchObject({ name: "AbortError" });
  expect(h.input.onCreated).toHaveBeenCalledWith(targetId);
  expect(h.list).not.toHaveBeenCalled();
});

it("stops at the first memory write whose saved hash differs", async () => {
  using h = host();
  h.write.mockResolvedValueOnce(metadata("IDENTITY.md", "Different"));
  await expect(restoreBotBackup(h.input)).rejects.toThrow();
  expect(h.write).toHaveBeenCalledTimes(1);
  expect(h.add).not.toHaveBeenCalled();
});

it("stops on an unverified artifact without replaying writes", async () => {
  using h = host();
  h.revision.mockResolvedValueOnce({ ...copy, content: "Different" });
  await expect(restoreBotBackup(h.input)).rejects.toThrow();
  expect(h.input.onCreated).toHaveBeenCalledWith(targetId);
  expect(h.add).toHaveBeenCalledTimes(1);
  expect(h.create).toHaveBeenCalledTimes(1);
});

it("rejects an artifact that advanced after its first revision was verified", async () => {
  using h = host();
  h.revision.mockImplementationOnce(async () => {
    h.artifacts[0] = { ...copy, version: 2 };
    return copy;
  });
  await expect(restoreBotBackup(h.input)).rejects.toThrow();
  expect(h.add).toHaveBeenCalledTimes(1);
});
