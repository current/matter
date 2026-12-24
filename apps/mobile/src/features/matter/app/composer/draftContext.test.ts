import { describe, expect, it } from "vite-plus/test";

import {
  draftContextMachine,
  draftContextTextWidth,
  fitDraftContext,
  machineWithoutOwner,
} from "./draftContext";

/** The closed Duo's page less its margins. */
const CLOSED_DUO = 362;
const LARGE_TEXT = 1.6;

const line = (overrides: Partial<Parameters<typeof fitDraftContext>[0]> = {}) => {
  const input = {
    room: CLOSED_DUO,
    textScale: 1,
    project: "matter",
    machine: "MacBook Pro",
    access: "Full access",
    model: "Opus 5.6",
    ...overrides,
  };
  const fit = fitDraftContext(input);
  const whole = (piece: { text: string; width: number } | null) =>
    piece === null
      ? null
      : piece.width >= draftContextTextWidth(`· ${piece.text}`, input.textScale)
        ? "whole"
        : "short";
  return { machine: whole(fit.machine), model: whole(fit.model), stacked: fit.stacked };
};

describe("New Chat's line", () => {
  it("names the machine only when another could be meant, and without its owner", () => {
    const machine = "Alexandra’s MacBook Pro";
    const studio = { name: "Studio", hasProject: true };
    expect(draftContextMachine({ machine, others: [] })).toBeNull();
    expect(draftContextMachine({ machine, others: [{ ...studio, hasProject: false }] })).toBeNull();
    expect(draftContextMachine({ machine, others: [studio] })).toBe("MacBook Pro");
    const twin = { name: "Sam's MacBook Pro", hasProject: true };
    expect(draftContextMachine({ machine, others: [twin] })).toBe(machine);
  });

  it("knows the ways macOS writes the owner", () => {
    for (const name of [
      "Alexandra's MacBook Pro",
      "Mary Ann’s MacBook Pro",
      "Chris’ MacBook Pro",
      "MacBook Pro de Alexandra",
      "MacBook Pro von Alexandra",
      "Alexandras-MacBook-Pro",
    ])
      expect(machineWithoutOwner(name)).toBe("MacBook Pro");
    expect(machineWithoutOwner("Studio")).toBe("Studio");
    expect(machineWithoutOwner("Build de prod")).toBe("Build de prod");
  });

  it("says everything whole on the closed Duo with ordinary names", () => {
    expect(line()).toEqual({ machine: "whole", model: "whole", stacked: false });
  });

  it("shortens the machine first, then the model, then leaves out the model, then the machine", () => {
    const machine = "Render farm in the back office";
    expect(line({ machine })).toEqual({ machine: "short", model: "whole", stacked: false });
    expect(line({ machine, project: "payments-app", model: "Opus 5.6 Long Context" })).toEqual({
      machine: "short",
      model: "short",
      stacked: false,
    });
    expect(line({ machine, project: "payments-dashboard" })).toEqual({
      machine: "short",
      model: null,
      stacked: false,
    });
    expect(line({ machine, project: "payments-dashboard-rebuild" })).toEqual({
      machine: null,
      model: null,
      stacked: false,
    });
  });

  it("keeps the project and the permission whole at large text, on two rows if need be", () => {
    expect(line({ textScale: LARGE_TEXT })).toEqual({
      machine: "short",
      model: null,
      stacked: false,
    });
    expect(line({ textScale: LARGE_TEXT, project: "payments-dashboard" }).stacked).toBe(true);
  });
});
