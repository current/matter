import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Schema from "effect/Schema";
import { useLayoutEffect, useState } from "react";

import { useLocalStorage } from "../../../../hooks/useLocalStorage";
import {
  RESIZABLE_WIDTH_PROPERTY,
  type ResizableWidthHandlers,
} from "../../../../hooks/useResizableWidth";
import { useResizeDrag } from "../../../../hooks/useResizeDrag";
import { useStableCallback } from "../../../../hooks/useStableCallback";

const BOT_STAGE_SEGMENTS = ["computer", "activity", "library"] as const;
export type BotStageSegment = (typeof BOT_STAGE_SEGMENTS)[number];

const BotStageSchema = Schema.Struct({
  open: Schema.Boolean,
  segment: Schema.Literals(BOT_STAGE_SEGMENTS),
  width: Schema.NullOr(Schema.Finite),
});
type BotStage = typeof BotStageSchema.Type;

const BotStagesSchema = Schema.Record(Schema.String, BotStageSchema);

const STORAGE_KEY = "mattr:bot-stage:v1";
const CLOSED: BotStage = { open: false, segment: "activity", width: null };
const NONE: Record<string, BotStage> = {};
/** One entry per bot ever opened would grow without bound. */
const KEPT_BOTS = 48;

/** Each bot's stage: whether it is open, on which segment and how wide. Kept per device. */
export function useBotStageState(environmentId: EnvironmentId | null, botId: string) {
  const [stages, setStages] = useLocalStorage(STORAGE_KEY, NONE, BotStagesSchema);
  const key = `${environmentId ?? ""}:${botId}`;
  const stage = stages[key] ?? CLOSED;
  const update = (patch: Partial<BotStage>) =>
    setStages((current) => {
      const next = { ...(current[key] ?? CLOSED), ...patch };
      const kept = Object.entries(current)
        .filter(([id]) => id !== key)
        .slice(1 - KEPT_BOTS);
      return Object.fromEntries([...kept, [key, next]]);
    });
  return [stage, update] as const;
}

/** `useResizableWidth` with the width kept by the caller, so the stage stores one per bot. */
export function useControlledPanelWidth(options: {
  readonly stored: number | null;
  readonly onCommit: (width: number) => void;
  readonly defaultWidth: number;
  readonly minWidth: number;
  readonly maxWidth: number;
}): {
  readonly width: number;
  readonly setWidth: (width: number) => void;
  readonly handlers: ResizableWidthHandlers;
} {
  const { stored, onCommit, defaultWidth, minWidth, maxWidth } = options;
  // Resizing stays usable for this session when browser storage is unavailable.
  const [chosen, setChosen] = useState<number | null>(null);
  const clamp = (value: number) =>
    Number.isFinite(value) ? Math.max(minWidth, Math.min(maxWidth, value)) : defaultWidth;
  const width = clamp(chosen ?? stored ?? defaultWidth);
  const commit = useStableCallback((next: number) => {
    setChosen(next);
    onCommit(next);
  });
  const restore = useStableCallback((host: HTMLElement | null) => {
    host?.style.setProperty(RESIZABLE_WIDTH_PROPERTY, `${width}px`);
  });

  const drag = useResizeDrag<HTMLElement>((event) => {
    const host = event.currentTarget.parentElement;
    host?.style.setProperty("transition-property", "none");
    const startWidth = width;
    return {
      width: startWidth,
      edge: "left",
      bounds: { min: minWidth, max: maxWidth },
      resize(nextWidth) {
        host?.style.setProperty(RESIZABLE_WIDTH_PROPERTY, `${nextWidth}px`);
        return nextWidth;
      },
      finish(finalWidth, moved) {
        if (moved) commit(finalWidth);
        else restore(host);
      },
      cleanup(committed) {
        host?.style.removeProperty("transition-property");
        if (!committed) host?.style.setProperty(RESIZABLE_WIDTH_PROPERTY, `${startWidth}px`);
      },
    };
  });

  const { refresh } = drag;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reapplies the live drag pointer position to the DOM before paint when the bounds change
  useLayoutEffect(() => refresh({ min: minWidth, max: maxWidth }), [refresh, minWidth, maxWidth]);

  return {
    width,
    setWidth: (value) => commit(clamp(value)),
    handlers: {
      ref: drag.ref,
      onPointerDown: drag.onPointerDown,
      onPointerMove: drag.onPointerMove,
      onPointerUp: drag.onPointerUp,
      onPointerCancel: drag.onPointerCancel,
      onLostPointerCapture: drag.onLostPointerCapture,
    },
  };
}
