import { MATTER_ADDON_MANIFESTS, type AddonListResponse } from "@t3tools/contracts/matterAddons";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { createAddonBoard } from "./addonBoard";

const [design, bots] = MATTER_ADDON_MANIFESTS.map((manifest) => manifest.id) as [string, string];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup() {
  const on = new Set<string>();
  let status: "connecting" | "connected" = "connecting";
  const list = (): AddonListResponse => ({
    addons: MATTER_ADDON_MANIFESTS.slice(0, 2).map((manifest) => ({
      manifest,
      state: {
        id: manifest.id,
        enabled: on.has(manifest.id),
        enablementSource: "user",
        updatedAt: null,
        status: { kind: on.has(manifest.id) ? status : "disabled" },
      },
    })),
  });
  const calls: Array<{ readonly name: string; readonly answer: (error?: Error) => void }> = [];
  const call = (name: string, work: () => void = () => {}) =>
    new Promise<AddonListResponse>((resolve, reject) => {
      // The list is as it was when the machine was asked, however late the answer comes.
      const answer = list();
      calls.push({
        name,
        answer: (error) => {
          if (error) return reject(error);
          work();
          resolve(name === "read" ? answer : list());
        },
      });
    });
  const board = createAddonBoard({
    load: () => call("read"),
    save: (id, enabled) =>
      call(`${id}:${enabled}`, () => void (enabled ? on.add(id) : on.delete(id))),
  });
  const answer = async (name: string, error?: Error) => {
    const index = calls.findIndex((entry) => entry.name === name);
    calls.splice(index, 1)[0]!.answer(error);
    await vi.advanceTimersByTimeAsync(0);
  };
  const state = (id: string) =>
    board.view().addons?.find((entry) => entry.manifest.id === id)?.state;
  return {
    board,
    answer,
    state,
    waiting: () => calls.map((entry) => entry.name),
    connect: () => void (status = "connected"),
  };
}

it("follows the machine's status after a switch, and drops a list read before it", async () => {
  const { board, answer, state, connect } = setup();
  void board.read();
  await answer("read");
  const set = board.set(design, true);
  void board.read();
  await answer(`${design}:true`);
  await set;
  await answer("read");
  expect(state(design)).toMatchObject({ enabled: true, status: { kind: "connecting" } });
  await answer("read");
  connect();
  void board.read();
  await answer("read");
  expect(state(design)?.status.kind).toBe("connected");
});

it("moves two switches at once, and one twice", async () => {
  const { board, answer, state, waiting } = setup();
  void board.read();
  await answer("read");
  const first = board.set(design, true);
  const second = board.set(bots, true);
  expect(waiting()).toEqual([`${design}:true`, `${bots}:true`]);
  void board.set(design, false);
  await answer(`${bots}:true`);
  await second;
  expect([...board.view().moving]).toEqual([[design, false]]);
  await answer(`${design}:true`);
  await answer(`${design}:false`);
  await first;
  expect([state(design)?.enabled, state(bots)?.enabled]).toEqual([false, true]);
  expect(board.view().moving.size).toBe(0);
});

it("puts a refused switch back", async () => {
  const { board, answer, state } = setup();
  void board.read();
  await answer("read");
  const set = board.set(design, true);
  const refused = expect(set).rejects.toThrow("Not on this machine");
  await answer(`${design}:true`, new Error("Not on this machine"));
  await refused;
  expect(board.view().moving.size).toBe(0);
  expect(state(design)?.enabled).toBe(false);
});
