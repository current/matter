import type { MatterBotComputerStep } from "@t3tools/contracts/matterBotComputerSteps";
import { describe, expect, it } from "vite-plus/test";

import {
  filterTrailSteps,
  heldDuration,
  nextTrailSelection,
  pointerPercent,
  stageSleepReason,
} from "./matterBotStage.logic";

const step = (id: string, kind: MatterBotComputerStep["kind"]): MatterBotComputerStep => ({
  id,
  at: "2026-12-13T10:00:00.000Z",
  kind,
  ok: true,
  host: "example.com",
  threadId: null,
  frame: "saved",
});

describe("bot stage", () => {
  it("never shows a hold shorter than a minute and switches to hours late", () => {
    expect(heldDuration(5_000)).toEqual({ unit: "minute", value: 1 });
    expect(heldDuration(61_000)).toEqual({ unit: "minute", value: 2 });
    expect(heldDuration(120 * 60_000)).toEqual({ unit: "hour", value: 2 });
  });

  it("explains a paused bot before the host's last reason", () => {
    expect(stageSleepReason({ botEnabled: false, capped: true, reason: "idle" })).toBe(
      "bot-paused",
    );
    expect(stageSleepReason({ botEnabled: true, capped: true, reason: "idle" })).toBe("turn-cap");
    expect(
      stageSleepReason({ botEnabled: true, capped: false, reason: undefined }),
    ).toBeUndefined();
  });

  it("keeps the reader's step while the trail grows, else follows the newest", () => {
    const steps = [step("a", "navigate"), step("b", "take"), step("c", "click")];
    expect(nextTrailSelection(steps, "b")).toBe(1);
    expect(nextTrailSelection(steps, "gone")).toBe(2);
    expect(filterTrailSteps(steps, "control").map(({ id }) => id)).toEqual(["b"]);
    expect(filterTrailSteps(steps, "browser").map(({ id }) => id)).toEqual(["a", "c"]);
  });

  it("drops a ghost cursor that is off the page", () => {
    const viewport = { width: 1280, height: 800 };
    expect(pointerPercent({ x: 640, y: 200 }, viewport)).toEqual({ left: 50, top: 25 });
    expect(pointerPercent({ x: 1400, y: 10 }, viewport)).toBeNull();
    expect(pointerPercent(null, viewport)).toBeNull();
  });
});
