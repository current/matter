import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { resolveWorktreeCleanup } from "@t3tools/shared/projectSettings";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { resolveMobileSettingsTargets, type ScopedSettingsEnvironment } from "./scopedSettings.ts";
import { createSettingsWriteQueue, settingsWithWrites } from "./settingsWriteQueue.ts";

const first = "first" as EnvironmentId;
const second = "second" as EnvironmentId;
const project = "project" as ProjectId;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const machine = (environmentId: EnvironmentId, settings: Partial<ServerSettings> = {}) =>
  ({
    environmentId,
    label: environmentId,
    connection: { phase: "connected" },
    serverConfig: { settings: { ...DEFAULT_SERVER_SETTINGS, ...settings } },
  }) as unknown as ScopedSettingsEnvironment;

function setup() {
  const queue = createSettingsWriteQueue();
  type Change = Parameters<typeof queue.add>[0];
  const sent: Array<{ writes: Parameters<Change["send"]>[1]; answer: (ok: boolean) => void }> = [];
  return {
    queue,
    sent,
    writes: () => sent.map(({ writes }) => writes),
    shown: (targets: Change["targets"], index = 0) =>
      settingsWithWrites(targets, queue.view())[index]?.settings,
    answer: async (index: number, ok = true) => {
      sent[index]!.answer(ok);
      await vi.advanceTimersByTimeAsync(0);
    },
    add: (targets: Change["targets"], change: Change["change"]) =>
      queue.add({
        targets,
        change,
        send: (_, writes) => new Promise((answer) => sent.push({ writes, answer })),
      }),
  };
}

it("sends each machine its own changes, whichever machine the page shows by then", async () => {
  const { queue, shown, writes, answer, add } = setup();
  const a = resolveMobileSettingsTargets([machine(first)], null);
  const b = resolveMobileSettingsTargets([machine(second)], null);
  add(a, { patch: { claudeSideAnswersEnabled: false } });
  add(a, { patch: { enableProviderUpdateChecks: false } });
  add(b, { patch: { claudeSideAnswersEnabled: false } });
  add(a, { patch: { mattrDelegationBalanceByPace: false } });

  // The other machine never waits for the first one's answer.
  expect(writes()).toEqual([
    [{ environmentId: first, patch: { claudeSideAnswersEnabled: false } }],
    [{ environmentId: second, patch: { claudeSideAnswersEnabled: false } }],
  ]);
  await answer(1);
  await answer(0);
  expect(writes()[2]).toEqual([
    {
      environmentId: first,
      patch: { enableProviderUpdateChecks: false, mattrDelegationBalanceByPace: false },
    },
  ]);
  expect(queue.view().pending).toBe(true);
  expect(shown(a)).toMatchObject({
    claudeSideAnswersEnabled: false,
    enableProviderUpdateChecks: false,
    mattrDelegationBalanceByPace: false,
  });
  await answer(2);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(queue.view()).toEqual({ changes: [], pending: false });
});

it("keeps a slow machine from holding up the other one a change was made for", async () => {
  const { queue, shown, writes, answer, add } = setup();
  const both = resolveMobileSettingsTargets([machine(first), machine(second)], null);
  const one = resolveMobileSettingsTargets([machine(first)], null);
  add(both, { patch: { claudeSideAnswersEnabled: false } });
  await answer(0);
  add(both, { patch: { enableProviderUpdateChecks: false } });
  expect(writes()).toEqual([
    [{ environmentId: first, patch: { claudeSideAnswersEnabled: false } }],
    [{ environmentId: second, patch: { claudeSideAnswersEnabled: false } }],
    [{ environmentId: first, patch: { enableProviderUpdateChecks: false } }],
  ]);
  // The slow machine leaves the page's scope: the other still shows what was tapped.
  expect(shown(one)).toMatchObject({
    claudeSideAnswersEnabled: false,
    enableProviderUpdateChecks: false,
  });
  // It then refuses: only its own switch goes back, and its waiting change is still sent.
  await answer(1, false);
  expect(shown(both, 0)?.claudeSideAnswersEnabled).toBe(false);
  expect(shown(both, 1)).toMatchObject({
    claudeSideAnswersEnabled: DEFAULT_SERVER_SETTINGS.claudeSideAnswersEnabled,
    enableProviderUpdateChecks: false,
  });
  expect(writes()[3]).toEqual([
    { environmentId: second, patch: { enableProviderUpdateChecks: false } },
  ]);
  await answer(3, false);
  expect(shown(both, 1)).toEqual(both[1]?.settings);
  expect(queue.view().pending).toBe(true);
});

it("shows what the machine has once a change is refused with another behind it", async () => {
  const { shown, answer, add } = setup();
  const before = resolveMobileSettingsTargets([machine(first)], null);
  const after = resolveMobileSettingsTargets(
    [machine(first, { claudeSideAnswersEnabled: false })],
    null,
  );
  add(before, { patch: { claudeSideAnswersEnabled: false } });
  add(before, { patch: { enableProviderUpdateChecks: false } });
  await answer(0);
  add(after, { patch: { mattrDelegationBalanceByPace: false } });
  await vi.advanceTimersByTimeAsync(5_000);
  await answer(1, false);
  expect(shown(after)).toMatchObject({
    claudeSideAnswersEnabled: false,
    enableProviderUpdateChecks: DEFAULT_SERVER_SETTINGS.enableProviderUpdateChecks,
    mattrDelegationBalanceByPace: false,
  });
});

it("keeps a project's earlier change, which its machine replaces whole", async () => {
  const { writes, answer, add } = setup();
  const targets = resolveMobileSettingsTargets(
    [machine(first)],
    [{ environmentId: first, id: project }],
  );
  const overrides = (index: number) =>
    writes()[index]?.[0]?.patch.projectSettingsOverrides?.[project];
  add(targets, { patch: { defaultRuntimeMode: "approval-required" } });
  add(targets, { patch: { defaultAutoPull: true } });
  await answer(0);
  expect(overrides(1)).toEqual({
    defaultRuntimeMode: "approval-required",
    defaultAutoPull: true,
  });
  add(targets, { clear: ["defaultRuntimeMode", "defaultAutoPull"] });
  add(targets, { patch: { defaultAutoPull: false } });
  await answer(1);
  expect(overrides(2)).toBeNull();
  await answer(2);
  expect(overrides(3)).toEqual({ defaultAutoPull: false });
  // The first save still counts behind a slow write that is then refused.
  add(targets, { patch: { defaultRuntimeMode: "auto-accept-edits" } });
  await answer(3);
  add(targets, { patch: { defaultRuntimeMode: "full-access" } });
  await vi.advanceTimersByTimeAsync(5_000);
  await answer(4, false);
  expect(overrides(5)).toEqual({ defaultAutoPull: false, defaultRuntimeMode: "full-access" });
});

it("keeps the other cleanup rules while a few of them are saved", async () => {
  const { shown, writes, answer, add } = setup();
  const defaults = DEFAULT_SERVER_SETTINGS.storageCleanup;
  const environment = resolveMobileSettingsTargets([machine(first)], null);
  add(environment, { patch: { storageCleanup: { worktreeOnMerge: true } } });
  expect(shown(environment)?.storageCleanup).toEqual({ ...defaults, worktreeOnMerge: true });
  // Both wait for the first answer, and neither drops the other's rule.
  add(environment, { patch: { storageCleanup: { worktreeOnDelete: true } } });
  add(environment, { patch: { storageCleanup: { worktreeAfterDays: 9 } } });
  const saved = { worktreeOnDelete: true, worktreeAfterDays: 9 };
  expect(shown(environment)?.storageCleanup).toEqual({
    ...defaults,
    ...saved,
    worktreeOnMerge: true,
  });
  await answer(0);
  expect(writes()[1]?.[0]?.patch.storageCleanup).toEqual(saved);
});

it("keeps a project's other cleanup rules while a few of them are saved", async () => {
  const { shown, writes, answer, add } = setup();
  const checkout = resolveMobileSettingsTargets(
    [machine(second)],
    [{ environmentId: second, id: project }],
  );
  const before = resolveWorktreeCleanup(checkout[0]!.settings, null);
  const edit = (rules: Partial<typeof before>) =>
    add(checkout, { patch: { worktreeCleanup: { mode: "custom", rules } } });
  edit({ worktreeUnchanged: true });
  edit({ worktreeOnMerge: true });
  edit({ worktreeOnDelete: true });
  const rules = {
    ...before,
    worktreeUnchanged: true,
    worktreeOnMerge: true,
    worktreeOnDelete: true,
  };
  expect(shown(checkout)?.worktreeCleanup).toEqual({ mode: "custom", rules });
  await answer(0);
  expect(writes()[1]?.[0]?.patch.projectSettingsOverrides?.[project]?.worktreeCleanup).toEqual({
    mode: "custom",
    rules,
  });
});
