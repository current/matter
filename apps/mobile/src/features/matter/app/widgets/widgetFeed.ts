import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import * as Atom from "effect/reactivity/Atom";
import * as Linking from "expo-linking";
import { useEffect } from "react";
import { AppState, Platform } from "react-native";

import { mSource as m } from "gt-react-native";
import { scopedProjectKey } from "../../../../lib/scopedEntities";
import { appAtomRegistry } from "../../../../state/atom-registry";
import { mobilePreferencesAtom } from "../../../../state/preferences";
import { environmentPresentations } from "../../../../state/presentation";
import { environmentServerConfigsAtom } from "../../../../state/server";
import { environmentProjects } from "../../../../state/projects";
import {
  environmentThreadDetails,
  steadyNavigationThreadShellsAtom,
} from "../../../../state/threads";
import { MATTER_AI_STATUS_LABELS } from "../../chat/matterAiStatus";
import { buildMatterTimelineItems } from "../../timeline/matterTimelineList";
import { chatAiStatusPhase } from "../chat/cards/chatAiStatus";
import { quietChats } from "../chats/chatsTimeline";
import { currentLatestReplies, subscribeLatestReplies } from "../drawer/latestReplies";
import { machinesAwayAtom } from "../machines/machinesAwayAtom";
import { matterOrchestratorSummariesAtom } from "../orchestrate/orchestratorStore";
import { matterNavigationRef } from "../navigation/matterLinking";
import { createRunActivityFeed, focusedChatKeyFromState } from "./runActivity";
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
      orchestrator: appAtomRegistry.get(matterOrchestratorSummariesAtom),
      away: appAtomRegistry.get(machinesAwayAtom),
    }).values(),
  ];
  const shells = new Map(threads.map((thread) => [`${thread.environmentId}:${thread.id}`, thread]));
  const quietSince = quietChats(shells, appAtomRegistry.get(environmentServerConfigsAtom));
  return { threads, items, shells, quietSince, projectByKey, nowMs };
}

function readFocusedChatKey(): string | null {
  if (!matterNavigationRef.isReady()) return null;
  return focusedChatKeyFromState(matterNavigationRef.getRootState());
}

/**
 * Keeps the Home Screen widgets and the run's Live Activity current while the app runs: reads the
 * same atoms the sidebar does, outside React, so no screen re-renders for it.
 */
export function installMatterWidgetFeed(): () => void {
  let sentSnapshot: string | null = null;
  let watched: { readonly key: string; readonly release: () => void } | null = null;
  let entriesAtom: Atom.Atom<ReadonlyArray<OrchestrationV2ProjectedTurnItem>> = NO_ENTRIES;

  const publishSnapshot = (force: boolean) => {
    const { items, shells, quietSince, projectByKey, nowMs } = readState();
    const presentations = appAtomRegistry.get(
      environmentPresentations.presentationsWithProvidersAtom,
    );
    const snapshot = buildWidgetSnapshot({
      items,
      nowMs,
      shells,
      replies: currentLatestReplies(),
      quietSince,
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

  const watch = (ref: ScopedThreadRef | null, key: string | null, onChange: () => void) => {
    if (watched?.key === key) return;
    watched?.release();
    watched = null;
    entriesAtom = NO_ENTRIES;
    if (ref === null || key === null) return;
    entriesAtom = environmentThreadDetails.timelineVisibleTurnItemsAtom(ref);
    // Subscribing loads the chat, which is what gives the phase and the plan's progress.
    watched = { key, release: appAtomRegistry.subscribe(entriesAtom, onChange) };
  };

  const snapshot = throttled(() => publishSnapshot(false), SNAPSHOT_EVERY_MS);
  const activity = createRunActivityFeed({
    readPreference: () => appAtomRegistry.get(mobilePreferencesAtom),
    readState: () => {
      const state = readState();
      return {
        hasThreads: state.threads.length > 0,
        items: state.items,
        shells: state.shells,
        projects: state.projectByKey,
        latestReplies: currentLatestReplies(),
        quietSince: state.quietSince,
        nowMs: state.nowMs,
      };
    },
    readSelectedChatKey: readFocusedChatKey,
    readInitialAppActive: () => AppState.currentState === "active",
    watchEntries: watch,
    readEntries: () => appAtomRegistry.get(entriesAtom),
    phaseLabel: (entries, nowMs) =>
      m(MATTER_AI_STATUS_LABELS[chatAiStatusPhase(entries, { awaitingUser: false, nowMs })]),
    chatUrl,
    present: presentRunActivity,
    end: endRunActivity,
    resolve: m,
    everyMs: ACTIVITY_EVERY_MS,
  });

  const changed = () => {
    snapshot.request();
    activity.request();
  };

  const unsubscribe = [
    appAtomRegistry.subscribe(steadyNavigationThreadShellsAtom, changed),
    appAtomRegistry.subscribe(matterOrchestratorSummariesAtom, changed),
    appAtomRegistry.subscribe(environmentProjects.projectsAtom, () => snapshot.request()),
    // A machine reports its quiet runs with its config.
    appAtomRegistry.subscribe(environmentServerConfigsAtom, changed),
    appAtomRegistry.subscribe(environmentPresentations.presentationsWithProvidersAtom, () =>
      snapshot.request(),
    ),
    appAtomRegistry.subscribe(mobilePreferencesAtom, () => activity.onPreferenceChange()),
    subscribeLatestReplies(() => snapshot.request()),
    matterNavigationRef.addListener("state", () => activity.request()),
  ];
  const appState = AppState.addEventListener("change", (state) => {
    activity.onAppStateChange(state);
    if (state === "background") {
      snapshot.cancel();
      publishSnapshot(true);
    }
  });
  changed();

  return () => {
    for (const stop of unsubscribe) stop();
    appState.remove();
    snapshot.cancel();
    activity.dispose();
  };
}

/** Mounted once by the shell; iOS only, where the widgets and the Live Activity live. */
export function useMatterWidgetFeed() {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- feeds the native widgets and Live Activity, which outlive any screen
  useEffect(() => (Platform.OS === "ios" ? installMatterWidgetFeed() : undefined), []);
}
