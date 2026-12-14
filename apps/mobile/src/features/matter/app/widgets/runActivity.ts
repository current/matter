import {
  timelineRowState,
  type MatterThreadItem,
  type MatterTimelineRowState,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../../../i18n/messages";
import { parentsWaitingOnChildren } from "../chats/chatsTimeline";
import { projectTile } from "../drawer/projectTile";

export type RunActivityPhase = "running" | "needs" | "done" | "failed";

export interface RunActivityStep {
  /** 1-based: the step under way, or the next one to start. */
  readonly index: number;
  readonly count: number;
}

export interface RunActivityContent {
  readonly id: string;
  readonly title: string;
  readonly project: string | null;
  readonly provider: string;
  readonly tile: { readonly symbol: string; readonly tint: string };
  readonly phase: RunActivityPhase;
  readonly status: string;
  readonly step: RunActivityStep | null;
  readonly startedAt: number;
  readonly url: string;
  readonly text: {
    readonly needsYou: string;
    readonly done: string;
    readonly failed: string;
    readonly stepOf: string;
  };
}

/** How long a finished run stays on the Lock Screen before the activity ends. */
export const RUN_ACTIVITY_FINISHED_MS = 4_000;

export interface RunActivityChat {
  readonly item: MatterThreadItem;
  readonly state: Extract<
    MatterTimelineRowState,
    { readonly tone: "needs" | "running" | "background" }
  >;
}

const ms = (iso: string | null) => {
  const at = iso === null ? NaN : Date.parse(iso);
  return Number.isFinite(at) ? at : 0;
};

/**
 * The run the Live Activity follows: the chat that needs you (newest first, as Needs you lists
 * them), else the running chat that started last. A failed run nobody opened needs you too, but
 * it is no longer a run, so it doesn't take the activity.
 */
export function pickRunActivityChat(
  items: ReadonlyArray<MatterThreadItem>,
  nowMs: number,
): RunActivityChat | null {
  const needsChildParents = parentsWaitingOnChildren(items);
  let needs: RunActivityChat | null = null;
  let running: RunActivityChat | null = null;
  for (const item of items) {
    // A bot's conversations are the bot's, never a chat's run.
    if (item.parentKey !== null || item.settled || item.botId != null) continue;
    const state = timelineRowState(item, {
      childNeedsYou: needsChildParents.has(item.key),
      sort: "updated",
      nowMs,
    });
    if (state.tone === "needs") {
      if (needs === null || ms(item.activityAt) > ms(needs.item.activityAt))
        needs = { item, state };
    } else if (state.tone === "running" || state.tone === "background") {
      const start = ms(item.runningSince ?? item.activityAt);
      if (running === null || start > ms(running.item.runningSince ?? running.item.activityAt)) {
        running = { item, state };
      }
    }
  }
  return needs ?? running;
}

/** The newest plan's progress in a chat's loaded items; null without one. */
export function runPlanStep(
  entries: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): RunActivityStep | null {
  for (let index = entries.length - 1; index >= 0; index--) {
    const item = entries[index]!.item;
    if (item.type !== "todo_list") continue;
    const count = item.steps.length;
    if (count === 0) return null;
    const running = item.steps.findIndex((step) => step.status === "running");
    const pending = item.steps.findIndex((step) => step.status !== "completed");
    const current = running !== -1 ? running : pending !== -1 ? pending : count - 1;
    return { index: current + 1, count };
  }
  return null;
}

function runActivityText(resolve: MessageResolver): RunActivityContent["text"] {
  return {
    needsYou: resolve(msg({ context: "chat state" })`Needs you`),
    done: resolve(msg({ context: "agent work status" })`Done`),
    failed: resolve(msg({ context: "agent work status" })`Failed`),
    // The Live Activity fills in the tokens.
    stepOf: resolve(
      msg({ context: "plan progress" })`Step ${{ index: "{index}" }} of ${{ count: "{count}" }}`,
    ),
  };
}

export function runActivityContent(input: {
  readonly chat: RunActivityChat;
  /** Line two as the sidebar says it: what the chat waits on or is doing. */
  readonly preview: string | null;
  /** The AI status phase's label, when the chat's items are loaded and it is answering. */
  readonly phaseLabel: string | null;
  readonly step: RunActivityStep | null;
  readonly project: Parameters<typeof projectTile>[0];
  /** When the run started; the chat's last activity when that is unknown. */
  readonly startedAt: number | null;
  readonly url: string;
  readonly resolve?: MessageResolver;
}): RunActivityContent {
  const resolve = input.resolve ?? m;
  const { item, state } = input.chat;
  const text = runActivityText(resolve);
  const needs = state.tone === "needs";
  return {
    id: item.key,
    title: item.title,
    project: item.projectName,
    provider: item.providerName ?? "",
    tile: projectTile(input.project),
    phase: needs ? "needs" : "running",
    status: needs
      ? (input.preview ?? text.needsYou)
      : (input.phaseLabel ?? input.preview ?? resolve(msg({ context: "AI status" })`Working`)),
    step: input.step,
    startedAt: input.startedAt ?? ms(item.runningSince ?? item.activityAt),
    url: input.url,
    text,
  };
}

/** The activity a run that just ended shows before it goes. */
export function finishedRunActivity(
  previous: RunActivityContent,
  outcome: "done" | "failed",
  status: string | null,
): RunActivityContent {
  return {
    ...previous,
    phase: outcome,
    status: status ?? (outcome === "failed" ? previous.text.failed : previous.text.done),
  };
}

/**
 * What the activity shows next: the chosen run while there is one; once it ends, the same run
 * marked done or failed, which stays until the feed ends it.
 */
export function nextRunActivity(
  previous: RunActivityContent | null,
  current: RunActivityContent | null,
  finish: (previous: RunActivityContent) => RunActivityContent,
): RunActivityContent | null {
  if (current !== null) return current;
  if (previous === null) return null;
  return previous.phase === "running" || previous.phase === "needs" ? finish(previous) : previous;
}
