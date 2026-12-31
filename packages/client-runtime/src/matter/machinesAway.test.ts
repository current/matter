import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import type { EnvironmentPresentation } from "../connection/presentation.ts";
import type { EnvironmentCatalogState } from "../state/connections.ts";
import { createMachinesAwayAtom } from "./machinesAway.ts";

const studio = EnvironmentId.make("studio");
const machine = (phase: string, enabled = true) =>
  ({ entry: { enabled }, connection: { phase } }) as unknown as EnvironmentPresentation;

it("counts a machine as away once it is out of reach, and a dropped one only when it stays so", () => {
  vi.useFakeTimers();
  try {
    const presentation = Atom.make<EnvironmentPresentation | null>(machine("connecting"));
    const registry = AtomRegistry.make();
    const away = createMachinesAwayAtom({
      catalogValueAtom: Atom.make({
        entries: new Map([[studio, {}]]),
      } as unknown as EnvironmentCatalogState),
      presentationAtom: () => presentation,
    });
    registry.mount(away);
    const isAway = () => registry.get(away).has(studio);

    expect(isAway()).toBe(false);
    registry.set(presentation, machine("connected"));
    registry.set(presentation, machine("reconnecting"));
    vi.advanceTimersByTime(1_500);
    // A retry that fails anew doesn't start the wait over.
    registry.set(presentation, machine("reconnecting"));
    expect(isAway()).toBe(false);
    vi.advanceTimersByTime(600);
    expect(isAway()).toBe(true);
    registry.set(presentation, machine("connected"));
    expect(isAway()).toBe(false);
    registry.set(presentation, machine("offline"));
    expect(isAway()).toBe(true);
    registry.set(presentation, machine("connected", false));
    expect(isAway()).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});
