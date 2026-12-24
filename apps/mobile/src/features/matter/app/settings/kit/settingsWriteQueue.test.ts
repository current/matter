import {
  DEFAULT_SERVER_SETTINGS,
  type EnvironmentId,
  type ProjectId,
  type ServerSettings,
} from "@t3tools/contracts";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { SettingsTarget } from "../../../../settings/settings-environment-filter";
import { resolveMobileSettingsTargets } from "../../../../settings/settings-scoped-server";
import { createSettingsWriteQueue, settingsTargetsKey } from "./settingsWriteQueue";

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
  }) as unknown as SettingsTarget;

function setup() {
  const queue = createSettingsWriteQueue();
  type Change = Parameters<typeof queue.add>[0];
  const sent: Array<{ writes: Parameters<Change["send"]>[1]; answer: (ok: boolean) => void }> = [];
  return {
    queue,
    sent,
    writes: () => sent.map(({ writes }) => writes),
    answer: async (index: number, ok = true) => {
      sent[index]!.answer(ok);
      await vi.advanceTimersByTimeAsync(0);
    },
    add: (targets: Change["targets"], change: Change["change"]) =>
      queue.add({
        key: settingsTargetsKey(targets),
        targets,
        change,
        send: (_, writes) => new Promise((answer) => sent.push({ writes, answer })),
      }),
  };
}

it("sends each machine its own changes, whichever machine the page shows by then", async () => {
  const { queue, writes, answer, add } = setup();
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
  expect(queue.view().shown.get(settingsTargetsKey(a))?.[0]?.settings).toMatchObject({
    claudeSideAnswersEnabled: false,
    enableProviderUpdateChecks: false,
    mattrDelegationBalanceByPace: false,
  });
  await answer(2);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(queue.view()).toEqual({ shown: new Map(), pending: false });
});

it("waits for a change that shares a machine, and drops only what was refused", async () => {
  const { queue, writes, answer, add } = setup();
  const one = resolveMobileSettingsTargets([machine(first)], null);
  const both = resolveMobileSettingsTargets([machine(first), machine(second)], null);
  add(one, { patch: { claudeSideAnswersEnabled: false } });
  add(both, { patch: { claudeSideAnswersEnabled: true } });
  add(one, { patch: { enableProviderUpdateChecks: false } });
  expect(writes()).toHaveLength(1);
  await answer(0, false);
  expect(queue.view().shown.get(settingsTargetsKey(one))?.[0]?.settings).toMatchObject({
    claudeSideAnswersEnabled: DEFAULT_SERVER_SETTINGS.claudeSideAnswersEnabled,
    enableProviderUpdateChecks: false,
  });
  expect(writes()[1]?.map((write) => write.environmentId)).toEqual([first, second]);
  expect(writes()).toHaveLength(2);
  await answer(1);
  expect(writes()[2]).toEqual([
    { environmentId: first, patch: { enableProviderUpdateChecks: false } },
  ]);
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
