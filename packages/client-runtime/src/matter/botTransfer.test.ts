import {
  EnvironmentId,
  ProjectId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type {
  MatterBotWithActivity,
  MatterBotScratchpadItem,
} from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";
import { expect, it } from "vite-plus/test";

import { createBotTransfer, type TransferCheckpoint, type TransferStep } from "./botTransfer.ts";

function transfer(titles: string[], routines: readonly ScheduledTask[] = []) {
  const from = { baseUrl: "https://source.test" };
  const to = { baseUrl: "https://copy.test" };
  const bot: MatterBotWithActivity = {
    id: "original",
    mainThreadId: ThreadId.make("original"),
    name: "Scout",
    handle: "scout",
    rolePrompt: "Watch builds",
    enabled: true,
    activity: "idle",
    providerInstanceId: ProviderInstanceId.make("local"),
    model: "local",
    options: [],
    projectId: null,
    avatar: { kind: "mascot", shape: 2, color: "blue" },
    createdAt: "2026-01-01",
    createdBy: "user",
    archivedAt: null,
    usageCap: null,
    grants: { delegate: false, createBots: false, browser: false, messageBots: false },
  };
  const copy: MatterBotWithActivity = {
    ...bot,
    id: "copy",
    mainThreadId: ThreadId.make("copy"),
    enabled: false,
    activity: "offline",
  };
  let original = bot;
  const item = (title: string, id: number): MatterBotScratchpadItem => ({
    title,
    id: String(id),
    botId: bot.id,
    notes: "",
    status: "open",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const source = titles.map(item);
  const destination: MatterBotScratchpadItem[] = [];
  let checkpoint: TransferCheckpoint | undefined;
  let loseReply = false;
  const unexpected = async (): Promise<never> => {
    throw new Error("Unexpected request");
  };
  const { moveMatterBot } = createBotTransfer<typeof from>({
    bots: {
      get: async (host) => (host === from ? original : copy),
      update: async () => {
        original = { ...bot, enabled: false, activity: "offline" };
        return original;
      },
      create: async () => copy,
      list: unexpected,
      memoryFiles: async () => [
        { path: "MEMORY.md", sha256: "same", bytes: 1, updatedAt: "2026-01-01" },
      ],
      readMemory: unexpected,
      writeMemory: unexpected,
    },
    scratchpad: {
      list: async (host) => [...(host === from ? source : destination)],
      add: async (_, botId, input) => {
        const saved = { ...item(input.title, destination.length), botId };
        destination.unshift(saved);
        if (loseReply) {
          loseReply = false;
          throw new Error("Lost reply");
        }
        return saved;
      },
    },
    artifacts: {
      library: async () => ({ artifacts: [], canProtect: true }),
      read: unexpected,
      create: unexpected,
      update: unexpected,
    },
    documents: { checkMoveDocuments: unexpected, transferDocuments: unexpected },
    computer: unexpected,
  });
  return {
    source,
    destination,
    enabled: () => original.enabled,
    interrupt: () => {
      loseReply = true;
    },
    run: (onStep?: (step: TransferStep) => void) =>
      moveMatterBot({
        source: { id: EnvironmentId.make("source"), config: from },
        destination: { id: EnvironmentId.make("copy"), config: to },
        bot,
        projectId: null,
        scratchId: null,
        handle: bot.handle,
        selection: { instanceId: bot.providerInstanceId, model: bot.model },
        routines,
        saveRoutine: unexpected,
        onStaged: () => undefined,
        onCheckpoint: (value) => {
          checkpoint = value;
        },
        ...(checkpoint ? { resume: checkpoint } : {}),
        ...(onStep ? { onStep } : {}),
      }),
  };
}

it("refuses to pause after a lost add reply if the source no longer has open work", async () => {
  const move = transfer(["old"]);
  move.interrupt();
  await expect(move.run()).rejects.toThrow("Lost reply");
  move.source.length = 0;
  await expect(move.run()).rejects.toThrow("Transfer verification failed");
  expect(move.enabled()).toBe(true);
  expect(move.destination.map((item) => item.title)).toEqual(["old"]);
});

it("resumes oldest-first writes without skipping duplicates or reversing priority", async () => {
  const titles = [...Array.from({ length: 40 }, (_, i) => String(i)), "2"];
  const move = transfer(titles);
  move.interrupt();
  await expect(move.run()).rejects.toThrow("Lost reply");
  await expect(move.run()).resolves.toBe("copy");
  expect(move.destination.map((item) => item.title)).toEqual(titles);
  expect(move.enabled()).toBe(false);
});

it("rechecks both lists before and after pause, even for an initially empty scratchpad", async () => {
  const early = transfer(["task"]);
  await expect(
    early.run((step) => {
      if (step === "verify") early.source.length = 0;
    }),
  ).rejects.toThrow("Transfer verification failed");
  expect(early.enabled()).toBe(true);
  const late = transfer([]);
  await expect(
    late.run((step) => {
      if (step === "pause") late.destination.push(...transfer(["added"]).source);
    }),
  ).rejects.toThrow("Transfer verification failed");
  expect(late.enabled()).toBe(false);
});

it("stops before pausing the original when its routines have no project to go to", async () => {
  const move = transfer(
    [],
    [
      {
        id: ScheduledTaskId.make("brief"),
        title: "Morning brief",
        prompt: "Summarize the builds",
        enabled: true,
        schedule: { type: "fixed_time", timeOfDay: "08:30" },
        projectId: ProjectId.make("scratch"),
        threadId: ThreadId.make("original"),
        botId: "original",
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: ProviderInstanceId.make("local"), model: "local" },
        runtimeMode: "approval-required",
        interactionMode: "default",
        sendMode: "queue",
        createdBy: "user",
        creationSource: "web",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
        nextRunAt: null,
        lastRunAt: null,
        lastRunStatus: "never",
        lastRunError: null,
        runCount: 0,
      },
    ],
  );
  await expect(move.run()).rejects.toThrow("Transfer verification failed");
  expect(move.enabled()).toBe(true);
});
