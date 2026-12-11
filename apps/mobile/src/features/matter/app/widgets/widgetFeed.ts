import type { MatterThreadItem } from "@t3tools/client-runtime/matter/timeline-feed";
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import * as Linking from "expo-linking";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { m } from "../../../../i18n/messages";
import { scopedProjectKey } from "../../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { environmentPresentations } from "../../../../state/presentation";
import { environmentProjects } from "../../../../state/projects";
import {
  environmentThreadDetails,
  steadyNavigationThreadShellsAtom,
} from "../../../../state/threads";
import { MATTER_AI_STATUS_LABELS } from "../../chat/matterAiStatus";
import { buildMatterTimelineItems } from "../../timeline/matterTimelineList";
import { chatAiStatusPhase } from "../chat/cards/chatAiStatus";
import { chatEntryFor, parentsWaitingOnChildren } from "../chats/chatsTimeline";
import { chatPreview } from "../drawer/chatPreview";
import { chatPreviewText } from "../drawer/chatPreviewText";
import { currentLatestReplies, subscribeLatestReplies } from "../drawer/latestReplies";
import {
  finishedRunActivity,
  nextRunActivity,
  pickRunActivityChat,
  RUN_ACTIVITY_FINISHED_MS,
  runActivityContent,
  runPlanStep,
  type RunActivityContent,
} from "./runActivity";
import { endRunActivity, presentRunActivity, setWidgetSnapshot } from "./widgetNative";
import {
  buildWidgetSnapshot,
  chatLinkPath,
  connectedMachineName,
  USAGE_LINK_PATH,
} from "./widgetSnapshot";

const SNAPSHOT_EVERY_MS = 2_000;
const ACTIVITY_EVERY_MS = 1_000;
const NO_ENTRIES = Atom.make<ReadonlyArray<never>>([]);

const chatUrl = (ref: ScopedThreadRef) => Linking.createURL(chatLinkPath(ref));

/** Runs `run` at most once per `everyMs`, after the change that asked for it (trailing). */
function throttled(run: () => void, everyMs: number) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = -Infinity;
  return {
    request() {
      if (timer !== null) return;
      timer = setTimeout(
        () => {
          timer = null;
          last = Date.now();
          run();
        },
        Math.max(0, last + everyMs - Date.now()),
      );
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
  };
}

function readState() {
  const threads = appAtomRegistry.get(steadyNavigationThreadShellsAtom);
  const projects = appAtomRegistry.get(environmentProjects.projectsAtom);
  const projectByKey = new Map(
    projects.map((project) => [scopedProjectKey(project.environmentId, project.id), project]),
  );
  const nowMs = Date.now();
  const items = [
    ...buildMatterTimelineItems({
      threads,
      projectNameByKey: new Map([...projectByKey].map(([key, project]) => [key, project.title])),
      nowIso: new Date(nowMs).toISOString(),
    }).values(),
  ];
  const shells = new Map(threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread]));
  return { threads, items, shells, projectByKey, nowMs };
}

/**
 * Keeps the Home Screen widgets and the run's Live Activity current while the app runs: reads the
 * same atoms the sidebar does, outside React, so no screen re-renders for it.
 */
export function installMatterWidgetFeed(): () => void {
  let sentSnapshot: string | null = null;
  let sentActivity: string | null = null;
  let shown: RunActivityContent | null = null;
  let endTimer: ReturnType<typeof setTimeout> | null = null;
  let staleChecked = false;
  let watched: { readonly key: string; readonly release: () => void } | null = null;
  let entriesAtom: Atom.Atom<ReadonlyArray<OrchestrationV2ProjectedTurnItem>> = NO_ENTRIES;

  const publishSnapshot = (force: boolean) => {
    const { items, shells, projectByKey, nowMs } = readState();
    const presentations = appAtomRegistry.get(
      environmentPresentations.presentationsWithProvidersAtom,
    );
    const snapshot = buildWidgetSnapshot({
      items,
      nowMs,
      shells,
      replies: currentLatestReplies(),
      projects: projectByKey,
      presentations,
      machine: connectedMachineName(presentations.values()),
      chatUrl,
      usageUrl: Linking.createURL(USAGE_LINK_PATH),
      resolve: m,
    });
    // `updatedAt` moves every time; only the rest says whether anything changed.
    const key = JSON.stringify({ ...snapshot, updatedAt: 0 });
    if (!force && key === sentSnapshot) return;
    sentSnapshot = key;
    setWidgetSnapshot(JSON.stringify(snapshot));
  };

  const watch = (ref: ScopedThreadRef | null, key: string | null) => {
    if (watched?.key === key) return;
    watched?.release();
    watched = null;
    entriesAtom = NO_ENTRIES;
    if (ref === null || key === null) return;
    entriesAtom = environmentThreadDetails.timelineVisibleTurnItemsAtom(ref);
    // Subscribing loads the chat, which is what gives the phase and the plan's progress.
    watched = { key, release: appAtomRegistry.subscribe(entriesAtom, () => activity.request()) };
  };

  const end = () => {
    if (endTimer !== null) clearTimeout(endTimer);
    endTimer = null;
    shown = null;
    sentActivity = null;
    endRunActivity();
  };

  const publishActivity = () => {
    const { threads, items, shells, projectByKey, nowMs } = readState();
    const chosen = pickRunActivityChat(items, nowMs);
    watch(chosen?.item.ref ?? null, chosen?.item.key ?? null);
    let current: RunActivityContent | null = null;
    if (chosen !== null) {
      const { item } = chosen;
      const shell = shells.get(item.key);
      const preview = chatPreview({
        state: chosen.state,
        item,
        shell,
        reply: null,
      });
      const entries = appAtomRegistry.get(entriesAtom);
      // The phase replaces only the generic "responding": starting, queued or waiting say more.
      const phaseLabel =
        preview.kind === "responding" && entries.length > 0
          ? m(MATTER_AI_STATUS_LABELS[chatAiStatusPhase(entries, { awaitingUser: false, nowMs })])
          : null;
      const startedAt = Date.parse(shell?.latestRun?.startedAt ?? "");
      current = runActivityContent({
        chat: chosen,
        preview: chatPreviewText(preview, m),
        phaseLabel,
        step: runPlanStep(entries),
        project: item.projectKey === null ? undefined : projectByKey.get(item.projectKey),
        startedAt: Number.isFinite(startedAt) ? startedAt : null,
        url: chatUrl(item.ref),
        resolve: m,
      });
    }
    const next = nextRunActivity(shown, current, (previous) =>
      finishedActivity(previous, items, shells, nowMs),
    );
    if (next === null) {
      // A Live Activity can outlive the app; once the chats are in, one nobody shows goes.
      if (!staleChecked && threads.length > 0) {
        staleChecked = true;
        endRunActivity();
      }
      return;
    }
    staleChecked = true;
    const live = next.phase === "running" || next.phase === "needs";
    if (live && endTimer !== null) {
      clearTimeout(endTimer);
      endTimer = null;
    }
    if (!live && endTimer === null) endTimer = setTimeout(end, RUN_ACTIVITY_FINISHED_MS);
    shown = next;
    const key = JSON.stringify(next);
    if (key === sentActivity) return;
    sentActivity = key;
    presentRunActivity(next);
  };

  const snapshot = throttled(() => publishSnapshot(false), SNAPSHOT_EVERY_MS);
  const activity = throttled(publishActivity, ACTIVITY_EVERY_MS);
  const changed = () => {
    snapshot.request();
    activity.request();
  };

  const unsubscribe = [
    appAtomRegistry.subscribe(steadyNavigationThreadShellsAtom, changed),
    appAtomRegistry.subscribe(environmentProjects.projectsAtom, () => snapshot.request()),
    appAtomRegistry.subscribe(environmentPresentations.presentationsWithProvidersAtom, () =>
      snapshot.request(),
    ),
    subscribeLatestReplies(() => snapshot.request()),
  ];
  const appState = AppState.addEventListener("change", (state) => {
    if (state !== "background") return;
    snapshot.cancel();
    publishSnapshot(true);
  });
  changed();

  return () => {
    for (const stop of unsubscribe) stop();
    appState.remove();
    snapshot.cancel();
    activity.cancel();
    watched?.release();
    if (endTimer !== null) clearTimeout(endTimer);
  };
}

/** The activity of a run that just ended: failed when its chat failed, else done. */
function finishedActivity(
  previous: RunActivityContent,
  items: ReadonlyArray<MatterThreadItem>,
  shells: ReturnType<typeof readState>["shells"],
  nowMs: number,
): RunActivityContent {
  const item = items.find((candidate) => candidate.key === previous.id);
  if (!item) return finishedRunActivity(previous, "done", null);
  const entry = chatEntryFor(item, {
    nowMs,
    childNeedsYou: parentsWaitingOnChildren(items).has(item.key),
    compact: true,
    last: false,
  });
  const preview = chatPreview({
    state: entry.state,
    item,
    shell: shells.get(item.key),
    reply: currentLatestReplies().get(item.key) ?? null,
  });
  const failed = preview.kind === "failed" || preview.kind === "limited";
  return finishedRunActivity(previous, failed ? "failed" : "done", chatPreviewText(preview, m));
}

/** Mounted once by the shell; iOS only, where the widgets and the Live Activity live. */
export function useMatterWidgetFeed() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- feeds the native widgets and Live Activity, which outlive any screen
  useEffect(() => (Platform.OS === "ios" ? installMatterWidgetFeed() : undefined), []);
}
