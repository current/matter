import { deriveLiveActivitySummary } from "@t3tools/client-runtime/matter/live-activity-summary";
import {
  timelineRowState,
  type MatterThreadItem,
  type MatterTimelineRowState,
} from "@t3tools/client-runtime/matter/timeline-feed";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { MATTER_ROOM_THREAD_PREFIX } from "@t3tools/contracts/matterBotRooms";
import { isMatterBotTopicThreadId } from "@t3tools/contracts/matterNativeBots";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg } from "gt-react-native";

import { mSource as m } from "gt-react-native";
import { type MessageResolver } from "../../../../i18n/messages";
import { chatEntries, parentsWaitingOnChildren } from "../chats/chatsTimeline";
import { chatPreview, type ChatPreviewShell, type LatestReply } from "../drawer/chatPreview";
import { chatPreviewText } from "../drawer/chatPreviewText";
import { projectTile } from "../drawer/projectTile";
import { matterStateWord } from "../ui/stateWords";

const MATTER_BOT_MAIN_PREFIX = "matter-bot-";

/** Non-identifying ActivityKit id prefix for foreground bot runs. */
export const BOT_RUN_ACTIVITY_ID = "matter-bot-run";

export type LiveActivityPreferenceState = "loading" | "enabled" | "disabled";

export interface NavigationRouteLike {
  readonly name: string;
  readonly params?: unknown;
  readonly state?: NavigationStateLike | undefined;
}

export interface NavigationStateLike {
  readonly index?: number | undefined;
  readonly routes: ReadonlyArray<NavigationRouteLike>;
}

/** Whether a timeline item belongs to a Matter Bot's family. */
export function isBotRunItem(item: Pick<MatterThreadItem, "botId" | "ref">): boolean {
  const threadId = item.ref.threadId;
  return (
    item.botId != null ||
    isMatterBotTopicThreadId(threadId) ||
    threadId.startsWith(MATTER_BOT_MAIN_PREFIX) ||
    threadId.startsWith(MATTER_ROOM_THREAD_PREFIX)
  );
}

function isBotRoomDeliveryItem(item: Pick<MatterThreadItem, "ref">): boolean {
  return item.ref.threadId.startsWith(MATTER_ROOM_THREAD_PREFIX);
}

/** Reads the device's Live Activity opt-out from the preferences atom without flashing before load. */
export function liveActivityPreferenceState(
  result: AsyncResult.AsyncResult<{ readonly liveActivitiesEnabled?: boolean }, unknown>,
): LiveActivityPreferenceState {
  if (AsyncResult.isFailure(result)) return "enabled";
  if (!AsyncResult.isSuccess(result)) return "loading";
  return result.value.liveActivitiesEnabled === false ? "disabled" : "enabled";
}

/**
 * The scoped chat key (`environmentId:threadId`) focused on screen: a pushed `Chat` route or the
 * chat open in `HomeTab`'s place. Mirrors `matterLinking`'s `focusedChat`.
 */
export function focusedChatKeyFromState(state: NavigationStateLike | undefined): string | null {
  if (!state || state.routes.length === 0) return null;
  const index = state.index ?? state.routes.length - 1;
  const route = state.routes[index];
  if (!route) return null;
  const params =
    route.params !== null && typeof route.params === "object"
      ? (route.params as {
          readonly selected?: { readonly environmentId?: unknown; readonly threadId?: unknown };
          readonly environmentId?: unknown;
          readonly threadId?: unknown;
        })
      : undefined;
  const chat =
    route.name === "Chat" ? params : route.name === "HomeTab" ? params?.selected : undefined;
  if (chat) {
    return typeof chat.environmentId === "string" &&
      chat.environmentId !== "" &&
      typeof chat.threadId === "string" &&
      chat.threadId !== ""
      ? `${chat.environmentId}:${chat.threadId}`
      : null;
  }
  return focusedChatKeyFromState(route.state);
}

/**
 * The bot chat key eligible for a Live Activity: only the focused chat while the app is active in
 * the foreground, or that same focused bot chat while its foreground-started Live Activity is still
 * running (so locking the phone or switching apps keeps it alive).
 */
export function eligibleBotRunChatKey(input: {
  readonly selectedChatKey: string | null;
  readonly appActive: boolean;
  readonly activeBotChatKey: string | null;
}): string | null {
  if (input.selectedChatKey === null) return null;
  if (input.appActive) return input.selectedChatKey;
  return input.activeBotChatKey === input.selectedChatKey ? input.selectedChatKey : null;
}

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
  readonly bot: boolean;
}

export interface PickRunActivityOptions {
  /**
   * Scoped chat key (`environmentId:threadId`) eligible for a generic bot Live Activity (direct
   * bot chats only, while running in foreground-selected chat context).
   */
  readonly eligibleBotChatKey?: string | null;
}

const ms = (iso: string | null) => {
  const at = iso === null ? NaN : Date.parse(iso);
  return Number.isFinite(at) ? at : 0;
};

/**
 * The run the Live Activity follows: the chat that needs you (newest first, as Needs you lists
 * them), else the running chat that started last. A failed run nobody opened needs you too, but
 * it is no longer a run, so it doesn't take the activity. A bot chat is eligible only while running
 * as `eligibleBotChatKey` (never room deliveries, never needs-you).
 */
export function pickRunActivityChat(
  items: ReadonlyArray<MatterThreadItem>,
  nowMs: number,
  options?: PickRunActivityOptions,
): RunActivityChat | null {
  const eligibleBotChatKey = options?.eligibleBotChatKey ?? null;
  const needsChildParents = parentsWaitingOnChildren(items);
  let needs: RunActivityChat | null = null;
  let running: RunActivityChat | null = null;
  for (const item of items) {
    if (item.parentKey !== null || item.settled) continue;
    const bot = isBotRunItem(item);
    if (bot && (isBotRoomDeliveryItem(item) || item.key !== eligibleBotChatKey)) continue;
    const state = timelineRowState(item, {
      childNeedsYou: needsChildParents.has(item.key),
      sort: "updated",
      nowMs,
    });
    if (state.tone === "needs") {
      if (bot) continue;
      if (needs === null || ms(item.activityAt) > ms(needs.item.activityAt))
        needs = { item, state, bot: false };
    } else if (state.tone === "running" || state.tone === "background") {
      const start = ms(item.runningSince ?? item.activityAt);
      if (running === null || start > ms(running.item.runningSince ?? running.item.activityAt)) {
        running = { item, state, bot };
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
  /** Non-identifying ActivityKit id for bot runs; defaults to `BOT_RUN_ACTIVITY_ID`. */
  readonly activityId?: string;
  /** Line two as the sidebar says it: what the chat waits on or is doing. */
  readonly preview: string | null;
  /** The agent has sent nothing for a while: the rows' No activity, a bot's run included. */
  readonly quiet?: boolean;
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
  const startedAt = input.startedAt ?? ms(item.runningSince ?? item.activityAt);
  if (input.chat.bot || isBotRunItem(item)) {
    return {
      id: input.activityId ?? BOT_RUN_ACTIVITY_ID,
      title: "Matter",
      project: null,
      provider: "",
      tile: projectTile(undefined),
      phase: "running",
      status: input.quiet
        ? matterStateWord("quiet", resolve)
        : resolve(msg({ context: "AI status" })`Working`),
      step: null,
      startedAt,
      url: "",
      text,
    };
  }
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
    startedAt,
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
 * marked done or failed (or null when it should dismiss immediately), which stays until the feed
 * ends it.
 */
export function nextRunActivity(
  previous: RunActivityContent | null,
  current: RunActivityContent | null,
  finish: (previous: RunActivityContent) => RunActivityContent | null,
): RunActivityContent | null {
  if (current !== null) return current;
  if (previous === null) return null;
  return previous.phase === "running" || previous.phase === "needs" ? finish(previous) : previous;
}

export interface RunActivityFeedState {
  readonly hasThreads: boolean;
  readonly items: ReadonlyArray<MatterThreadItem>;
  readonly shells: ReadonlyMap<string, ChatPreviewShell>;
  readonly projects: ReadonlyMap<string, Parameters<typeof projectTile>[0]>;
  readonly latestReplies: ReadonlyMap<string, LatestReply>;
  /** Since when each running chat's agent has sent nothing, as the rows read it. */
  readonly quietSince: ReadonlyMap<string, string>;
  readonly nowMs: number;
}

export interface RunActivityFeedDeps {
  readonly readPreference: () => AsyncResult.AsyncResult<
    { readonly liveActivitiesEnabled?: boolean },
    unknown
  >;
  readonly readState: () => RunActivityFeedState;
  readonly readSelectedChatKey: () => string | null;
  readonly readInitialAppActive: () => boolean;
  readonly watchEntries: (
    ref: ScopedThreadRef | null,
    key: string | null,
    onChange: () => void,
  ) => void;
  readonly readEntries: () => ReadonlyArray<OrchestrationV2ProjectedTurnItem>;
  readonly phaseLabel: (
    entries: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
    nowMs: number,
  ) => string;
  readonly chatUrl: (ref: ScopedThreadRef) => string;
  readonly present: (content: RunActivityContent) => void;
  readonly end: () => void;
  readonly resolve?: MessageResolver;
  readonly everyMs?: number;
}

export interface RunActivityFeedController {
  readonly request: () => void;
  readonly onPreferenceChange: () => void;
  readonly onAppStateChange: (state: string) => void;
  readonly dispose: () => void;
}

interface ShownActivity {
  readonly chatKey: string;
  readonly bot: boolean;
  readonly content: RunActivityContent;
}

const DEFAULT_ACTIVITY_EVERY_MS = 1_000;

function finishedFeedActivity(
  previous: ShownActivity,
  state: RunActivityFeedState,
  selectedChatKey: string | null,
  resolve: MessageResolver,
): RunActivityContent | null {
  const item = state.items.find((candidate) => candidate.key === previous.chatKey);
  if (previous.bot) {
    if (selectedChatKey !== previous.chatKey) return null;
    if (!item) return finishedRunActivity(previous.content, "done", null);
    const entry = chatEntries(state.items, state.nowMs, {
      shells: state.shells,
      replies: state.latestReplies,
    }).entryFor(item, true);
    if (
      entry.state.tone === "running" ||
      entry.state.tone === "background" ||
      entry.state.tone === "needs"
    ) {
      return null;
    }
    const shell = state.shells.get(item.key);
    const failed =
      entry.state.tone === "failed" ||
      shell?.latestRun?.status === "failed" ||
      shell?.runtime?.status === "failed";
    return finishedRunActivity(previous.content, failed ? "failed" : "done", null);
  }
  if (!item) return finishedRunActivity(previous.content, "done", null);
  const entry = chatEntries(state.items, state.nowMs, {
    shells: state.shells,
    replies: state.latestReplies,
  }).entryFor(item, true);
  const { preview } = entry;
  const shell = state.shells.get(item.key);
  const failed =
    preview.kind === "failed" ||
    (preview.kind === "needs" && preview.needs === "limited") ||
    // A failure already opened rests like any other chat.
    shell?.latestRun?.status === "failed" ||
    shell?.runtime?.status === "failed";
  return finishedRunActivity(
    previous.content,
    failed ? "failed" : "done",
    chatPreviewText(preview, resolve),
  );
}

/**
 * Pure lifecycle controller for the run Live Activity: gates on preferences, scopes bot runs to
 * foreground-selected chat context with generic status only, throttles updates, and cleans up.
 */
export function createRunActivityFeed(deps: RunActivityFeedDeps): RunActivityFeedController {
  const resolve = deps.resolve ?? m;
  const everyMs = deps.everyMs ?? DEFAULT_ACTIVITY_EVERY_MS;
  let sentActivity: string | null = null;
  let shown: ShownActivity | null = null;
  let botActivitySeq = 0;
  let appActive = deps.readInitialAppActive();
  let endTimer: ReturnType<typeof setTimeout> | null = null;
  let staleChecked = false;
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;
  let lastPublishedAt = -Infinity;

  const cancelThrottle = () => {
    if (throttleTimer !== null) clearTimeout(throttleTimer);
    throttleTimer = null;
  };

  const end = () => {
    if (endTimer !== null) clearTimeout(endTimer);
    endTimer = null;
    shown = null;
    sentActivity = null;
    deps.end();
  };

  const request = () => {
    if (throttleTimer !== null) return;
    throttleTimer = setTimeout(
      () => {
        throttleTimer = null;
        lastPublishedAt = Date.now();
        publish();
      },
      Math.max(0, lastPublishedAt + everyMs - Date.now()),
    );
  };

  const publish = () => {
    const preference = liveActivityPreferenceState(deps.readPreference());
    if (preference === "loading") {
      deps.watchEntries(null, null, request);
      return;
    }
    if (preference === "disabled") {
      deps.watchEntries(null, null, request);
      if (shown !== null || !staleChecked) {
        staleChecked = true;
        end();
      }
      return;
    }
    const state = deps.readState();
    const selectedChatKey = deps.readSelectedChatKey();
    const activeBotChatKey =
      shown !== null && shown.bot && shown.content.phase === "running" ? shown.chatKey : null;
    const chosen = pickRunActivityChat(state.items, state.nowMs, {
      eligibleBotChatKey: eligibleBotRunChatKey({
        selectedChatKey,
        appActive,
        activeBotChatKey,
      }),
    });
    // Bot runs only show generic working status; never subscribe to turn items for them.
    deps.watchEntries(
      chosen === null || chosen.bot ? null : chosen.item.ref,
      chosen === null || chosen.bot ? null : chosen.item.key,
      request,
    );
    let current: ShownActivity | null = null;
    if (chosen !== null) {
      const { item } = chosen;
      const shell = state.shells.get(item.key);
      const quietFor = state.quietSince.get(item.key) ?? null;
      const startedAt = Date.parse(shell?.latestRun?.startedAt ?? "");
      if (chosen.bot) {
        const activityId =
          shown !== null &&
          shown.bot &&
          shown.chatKey === item.key &&
          shown.content.phase === "running"
            ? shown.content.id
            : `${BOT_RUN_ACTIVITY_ID}:${++botActivitySeq}`;
        current = {
          chatKey: item.key,
          bot: true,
          content: runActivityContent({
            chat: chosen,
            activityId,
            preview: null,
            quiet: chosen.state.tone === "running" && quietFor !== null,
            phaseLabel: null,
            step: null,
            project: undefined,
            startedAt: Number.isFinite(startedAt) ? startedAt : null,
            url: "",
            resolve,
          }),
        };
      } else {
        const preview = chatPreview({
          state: chosen.state,
          item,
          shell,
          reply: null,
          quietFor,
        });
        const entries = deps.readEntries();
        // The phase replaces only the plain "Working": setting up or waiting say more.
        let phaseLabel = null;
        if (preview.kind === "working" && entries.length > 0) {
          const runId = shell?.runtime?.activeRunId ?? shell?.latestRun?.runId;
          const summary = runId
            ? deriveLiveActivitySummary(
                { runs: [{ id: runId }], visibleTurnItems: entries },
                item.title,
                resolve,
              )
            : null;
          phaseLabel =
            summary && summary.quality !== "generic"
              ? summary.phrase
              : deps.phaseLabel(entries, state.nowMs);
        }
        current = {
          chatKey: item.key,
          bot: false,
          content: runActivityContent({
            chat: chosen,
            preview: chatPreviewText(preview, resolve),
            phaseLabel,
            step: runPlanStep(entries),
            project: item.projectKey === null ? undefined : state.projects.get(item.projectKey),
            startedAt: Number.isFinite(startedAt) ? startedAt : null,
            url: deps.chatUrl(item.ref),
            resolve,
          }),
        };
      }
    }
    const activePrevious =
      shown !== null && shown.bot && selectedChatKey !== shown.chatKey ? null : shown;
    const nextContent = nextRunActivity(
      activePrevious?.content ?? null,
      current?.content ?? null,
      () =>
        activePrevious === null
          ? null
          : finishedFeedActivity(activePrevious, state, selectedChatKey, resolve),
    );
    if (nextContent === null) {
      if (shown !== null) {
        staleChecked = true;
        end();
        return;
      }
      // A Live Activity can outlive the app; once the chats are in, one nobody shows goes.
      if (!staleChecked && state.hasThreads) {
        staleChecked = true;
        deps.end();
      }
      return;
    }
    staleChecked = true;
    const live = nextContent.phase === "running" || nextContent.phase === "needs";
    if (live && endTimer !== null) {
      clearTimeout(endTimer);
      endTimer = null;
    }
    if (!live && endTimer === null) endTimer = setTimeout(end, RUN_ACTIVITY_FINISHED_MS);
    shown =
      current !== null
        ? current
        : activePrevious !== null
          ? { ...activePrevious, content: nextContent }
          : null;
    const key = JSON.stringify(nextContent);
    if (key === sentActivity) return;
    sentActivity = key;
    deps.present(nextContent);
  };

  return {
    request,
    onPreferenceChange() {
      if (liveActivityPreferenceState(deps.readPreference()) === "disabled") {
        cancelThrottle();
        lastPublishedAt = Date.now();
        publish();
        return;
      }
      request();
    },
    onAppStateChange(state) {
      const nextActive = state === "active";
      if (appActive && !nextActive) {
        cancelThrottle();
        lastPublishedAt = Date.now();
        publish();
      }
      appActive = nextActive;
      if (nextActive) request();
    },
    dispose() {
      cancelThrottle();
      deps.watchEntries(null, null, request);
      if (endTimer !== null) clearTimeout(endTimer);
      endTimer = null;
    },
  };
}
