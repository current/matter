import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { whenConnectedTo } from "./linkedThreadView";

const registry = vi.hoisted(() => {
  const phases = new Map<string, string>();
  const listeners = new Map<string, Set<() => void>>();
  return {
    set(id: string, phase: string) {
      phases.set(id, phase);
      for (const listener of listeners.get(id) ?? []) listener();
    },
    get: (id: string) => {
      const phase = phases.get(id);
      return phase === undefined ? undefined : { connection: { phase } };
    },
    subscribe: (id: string, listener: () => void) => {
      const set = listeners.get(id) ?? new Set();
      set.add(listener);
      listeners.set(id, set);
      return () => set.delete(listener);
    },
    listening: (id: string) => listeners.get(id)?.size ?? 0,
  };
});
vi.mock("../rpc/atomRegistry", () => ({ appAtomRegistry: registry }));
vi.mock("./presentation", () => ({
  environmentPresentations: { presentationAtom: (id: string) => id },
}));

it("says once when this client connects to a machine just paired, and not after a stop", () => {
  const machine = EnvironmentId.make("env-far");
  const connected = vi.fn();
  whenConnectedTo(machine, connected);
  registry.set(machine, "connecting");
  expect(connected).not.toHaveBeenCalled();
  registry.set(machine, "connected");
  registry.set(machine, "connected");
  expect(connected).toHaveBeenCalledTimes(1);
  expect(registry.listening(machine)).toBe(0);

  // Dismissed before pairing finished: nothing is said later.
  const other = EnvironmentId.make("env-other");
  const late = vi.fn();
  whenConnectedTo(other, late)();
  registry.set(other, "connected");
  expect(late).not.toHaveBeenCalled();
});
