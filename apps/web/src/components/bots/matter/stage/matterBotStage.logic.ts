import {
  isMatterBotControlStep,
  type MatterBotComputerSleepReason,
  type MatterBotComputerStep,
} from "@t3tools/contracts";

export type StageTrailFilter = "all" | "browser" | "control";

export function filterTrailSteps(
  steps: readonly MatterBotComputerStep[],
  filter: StageTrailFilter,
): MatterBotComputerStep[] {
  if (filter === "all") return [...steps];
  return steps.filter((step) => isMatterBotControlStep(step.kind) === (filter === "control"));
}

/** Give-backs are the receipts a chat shows where control returned to the bot. */
export function computerReceipts(steps: readonly MatterBotComputerStep[]) {
  return steps.filter((step) => step.kind === "give-back");
}

/** Whole minutes, rounded up so "held for 0 minutes" never shows. Hours past 90 minutes. */
export function heldDuration(ms: number): { unit: "minute" | "hour"; value: number } {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 90) return { unit: "minute", value: minutes };
  return { unit: "hour", value: Math.round((minutes / 60) * 10) / 10 };
}

export type StageSleepReason = MatterBotComputerSleepReason | "bot-paused" | "turn-cap";

/** What the sleep splash explains. The bot's own state wins over the host's last reason. */
export function stageSleepReason(input: {
  readonly botEnabled: boolean;
  readonly capped: boolean;
  readonly reason: MatterBotComputerSleepReason | undefined;
}): StageSleepReason | undefined {
  if (!input.botEnabled) return "bot-paused";
  if (input.capped) return "turn-cap";
  return input.reason;
}

/** Index of the step to show when a trail loads or grows: keep the reader's pick, else the newest. */
export function nextTrailSelection(
  steps: readonly MatterBotComputerStep[],
  selectedId: string | null,
): number {
  if (selectedId !== null) {
    const index = steps.findIndex((step) => step.id === selectedId);
    if (index >= 0) return index;
  }
  return steps.length - 1;
}

/** The ghost cursor's place in percent of the thumbnail, or null when it is off the page. */
export function pointerPercent(
  pointer: { readonly x: number; readonly y: number } | null,
  viewport: { readonly width: number; readonly height: number },
) {
  if (!pointer || viewport.width <= 0 || viewport.height <= 0) return null;
  const left = (pointer.x / viewport.width) * 100;
  const top = (pointer.y / viewport.height) * 100;
  if (!(left >= 0 && left <= 100 && top >= 0 && top <= 100)) return null;
  return { left, top };
}
