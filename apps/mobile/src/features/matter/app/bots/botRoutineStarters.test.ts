import { defaultBotInstructions } from "@t3tools/client-runtime/matter/bot-presets";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { matterBotMainThreadId } from "@t3tools/contracts/matterNativeBots";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { mSource } from "gt-react-native";
import { expect, it, vi } from "vite-plus/test";

import { requestBotReminders } from "../api/matterBotReminders";
import { matterBotsRequest } from "../api/matterBots";
import {
  matterTriggerDraft,
  matterTriggerFromDraft,
  routineScheduleToSave,
} from "../settings/scheduled/matterRoutineTriggerDraft";
import {
  routineAlreadyExists,
  routineChat,
  routineDraft,
  routineStarters,
} from "./botRoutineStarters";

vi.mock("../api/matterBots", () => ({ matterBotsRequest: vi.fn() }));

const chat = {
  id: ThreadId.make("main"),
  projectId: ProjectId.make("scratch"),
  archivedAt: null,
  deletedAt: null,
  runtimeMode: "approval-required",
  modelSelection: { instanceId: ProviderInstanceId.make("replay"), model: "fixture" },
} as const;
const bot = {
  id: "coach",
  enabled: true,
  archivedAt: null,
  projectId: null,
  mainThreadId: chat.id,
  rolePrompt: defaultBotInstructions.study,
};
const projectBot = {
  ...bot,
  projectId: ProjectId.make("project"),
  rolePrompt: defaultBotInstructions.lead,
};

it("binds a reminder to this computer and Main, and allows only cancellation while paused", async () => {
  const send = vi.mocked(matterBotsRequest).mockReset();
  const environmentId = EnvironmentId.make("office");
  const botId = "fba741b7-29d7-4829-9248-c87b132369c6";
  const mainThreadId = matterBotMainThreadId(botId);
  const owner = { environmentId, bot: { ...bot, id: botId, mainThreadId, enabled: false } };
  const active = { ...owner, bot: { ...owner.bot, enabled: true } };
  const item = {
    id: "fbda071f-247e-4dc9-a87b-4565e2e1ea48",
    revision: 3,
    text: "@crew {plain} **text**",
    dueAt: "2099-03-01T00:00:00.000Z",
  };
  const list = { environmentId, botId, mainThreadId, pending: [item] };
  const { signal } = new AbortController();
  send
    .mockResolvedValueOnce({ ...list, environmentId: EnvironmentId.make("home") })
    .mockResolvedValueOnce({ ...list, mainThreadId: chat.id })
    .mockResolvedValueOnce(list);
  await expect(requestBotReminders(owner, signal)).rejects.toThrow();
  await expect(requestBotReminders(owner, signal)).rejects.toThrow();
  await expect(requestBotReminders(owner, signal)).resolves.toEqual([item]);
  const change = { environmentId, id: item.id, expectedRevision: item.revision };
  const edit = { ...change, action: "save", text: "Changed", dueAt: item.dueAt } as const;
  await expect(requestBotReminders(owner, signal, edit)).rejects.toThrow();
  await expect(
    requestBotReminders(active, signal, {
      ...edit,
      dueAt: "2099-02-29T00:00:00.000Z",
    }),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(3);
  send.mockResolvedValueOnce(list);
  await expect(requestBotReminders(active, signal, edit)).rejects.toThrow();
  send.mockResolvedValueOnce({ ...list, pending: [] });
  await expect(
    requestBotReminders(owner, signal, { ...change, action: "cancel" }),
  ).resolves.toEqual([]);
});

it("keeps personal briefs paused in the bot's own chat and refuses moved or unavailable destinations", () => {
  const starters = routineStarters(bot, true, [], mSource);
  expect(starters.some((starter) => starter.kind === "blockers")).toBe(false);
  expect(routineChat(projectBot, chat)).toBeNull();
  expect(routineChat(bot, { ...chat, id: ThreadId.make("other") })).toBeNull();
  expect(routineChat(bot, { ...chat, archivedAt: "2026-12-01" })).toBeNull();
  expect(routineChat({ ...bot, enabled: false }, chat)).toBeNull();
  const { draft, routine } = routineDraft(
    bot,
    routineChat(bot, chat)!,
    starters.find((s) => s.kind === "morning")!,
  );
  expect(routine.botId).toBe(bot.id);
  expect(draft).toMatchObject({
    task: null,
    enabled: false,
    threadId: chat.id,
    projectId: chat.projectId,
    threadMode: "continue",
    runtimeMode: chat.runtimeMode,
    modelSelection: chat.modelSelection,
    workspace: "root",
  });
  expect(
    routineScheduleToSave(matterTriggerDraft(routine).kind, draft.schedule, undefined),
  ).toEqual({
    type: "fixed_time",
    weekdays: [1, 2, 3, 4, 5],
    timeOfDay: "09:00",
  });
  expect(routineAlreadyExists(routine, bot.id, [{ ...routine, title: "Renamed" }])).toBe(true);
  expect(routineAlreadyExists(routine, bot.id, [{ ...routine, botId: "another" }])).toBe(false);
});

it("limits blocker events to the bound project and respects the host's webhook policy", () => {
  const target = { ...chat, projectId: projectBot.projectId };
  expect(routineStarters(projectBot, false, [], mSource).some((s) => s.kind === "blockers")).toBe(
    false,
  );
  const starter = routineStarters(projectBot, true, [], mSource).find(
    (s) => s.kind === "blockers",
  )!;
  const { routine, draft } = routineDraft(projectBot, target, starter);
  const trigger = matterTriggerDraft(routine);
  expect(matterTriggerFromDraft(trigger, draft.schedule.mode, target.projectId)).toEqual({
    type: "event",
    projectId: target.projectId,
    events: ["thread.failed", "thread.needs_input", "pull_request.changed"],
  });
  expect(routineScheduleToSave(trigger.kind, draft.schedule, undefined)).toMatchObject({
    type: "webhook",
    signature: null,
    filters: [],
  });
});

it("only suggests granted host inboxes and keeps a renamed watch from duplicating the same account", () => {
  const email = "school@example.com";
  const watches = routineStarters(
    bot,
    true,
    [
      { email: "off@example.com", mode: "off", sessionOnly: false },
      { email: "session@example.com", mode: "send", sessionOnly: true },
      { email, mode: "read", sessionOnly: false },
    ],
    mSource,
  ).filter((s) => s.kind === "gmail");
  expect(watches).toHaveLength(1);
  const { routine, draft } = routineDraft(bot, chat, watches[0]!);
  const trigger = matterTriggerDraft(routine);
  expect(matterTriggerFromDraft(trigger, draft.schedule.mode, chat.projectId)).toEqual({
    type: "gmail",
    email,
  });
  expect(routineScheduleToSave(trigger.kind, draft.schedule, undefined)).toEqual({
    type: "interval",
    everyMs: 3_600_000,
  });
  const existing = { ...routine, title: "My mail", prompt: "Check deadlines" };
  expect(routineAlreadyExists(routine, bot.id, [existing])).toBe(true);
  expect(
    routineAlreadyExists(routine, bot.id, [
      { ...existing, matterTrigger: { type: "gmail", email: "different@example.com" } },
    ]),
  ).toBe(false);
});
