import { useAtomValue } from "@effect/atom-react";
import { botPinKey } from "@t3tools/client-runtime/matter/bot-pins";
import { buildNeedsYou } from "@t3tools/client-runtime/matter/needs-you";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useEffect } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { machinesAwayAtom } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { hasDesktopNotifications, setNotificationBadge } from "../../threadNotifications";
import { useUiStateStore } from "../../uiStateStore";
import { useDecisionHosts } from "../decisions/decisionHosts";
import {
  indexChildrenByParent,
  parentsWithNeedsChild,
} from "../sidebar/matter/matterFinalSidebar.logic";
import type { useCrewBots } from "../sidebar/matter/MatterRailParts";
import {
  useMatterSidebarModel,
  type MatterSidebarModel,
} from "../sidebar/matter/useMatterSidebarModel";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";
import { lastThreadBadge, setNeedsYouBadge } from "./needsYouBadge";
import {
  publishNeedsYou,
  type NeedsYouProblem,
  type NeedsYouSnapshot,
  useNeedsYouCount,
} from "./needsYouStore";

type Crew = ReturnType<typeof useCrewBots>;

const UNREACHABLE = new Set(["error", "offline", "reconnecting"]);

/** Keeps the app's one Needs you feed current. Mounted once, with the attention shortcut. */
export function NeedsYouPublisher({ model, crew }: { model: MatterSidebarModel; crew: Crew }) {
  const narrowed = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds.length > 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the store outlives this layout, so a feed must not be left in it
  useEffect(() => () => publishNeedsYou(null), []);
  return (
    <>
      {narrowed ? <PublishEveryComputer crew={crew} /> : <Publish model={model} crew={crew} />}
      <NeedsYouBadge bots={crew.native.bots.length > 0} />
    </>
  );
}

/** The sidebar can leave computers out of its list; what waits on them still needs you. */
function PublishEveryComputer({ crew }: { crew: Crew }) {
  return <Publish model={useMatterSidebarModel({ everyComputer: true })} crew={crew} />;
}

function Publish({ model, crew }: { model: MatterSidebarModel; crew: Crew }) {
  const snapshot = useNeedsYouSnapshot(model, crew);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the feed to the module store every surface reads
  useEffect(() => publishNeedsYou(snapshot), [snapshot]);
  return null;
}

function useNeedsYouSnapshot(model: MatterSidebarModel, crew: Crew): NeedsYouSnapshot {
  const { environments } = useEnvironments();
  const primaryId = usePrimaryEnvironmentId();
  const decisionHosts = useDecisionHosts();
  const workflows = useAtomValue(
    serverEnvironment.workflowsWaitingAcross(JSON.stringify(useWorkflowEnvironmentIds())),
  );
  const away = useAtomValue(machinesAwayAtom);
  const { inbox } = crew;
  const waitingBots = crew.rows.flatMap((row) => {
    const { bot } = row;
    const native = "environmentId" in bot;
    if (!row.needsYou) return [];
    if (native && inbox.needsBots.has(botPinKey(bot.environmentId, bot.remoteBotId))) return [];
    const environmentId = native ? bot.environmentId : primaryId;
    return environmentId === null
      ? []
      : [{ key: `${environmentId}/bot:${row.key}`, environmentId, row }];
  });
  const feed = buildNeedsYou({
    chats: model.items,
    needsChildParents: parentsWithNeedsChild(indexChildrenByParent(model.children)),
    bots: inbox.items,
    waitingBots,
    decisions: decisionHosts.flatMap(({ environmentId, status, snapshot }) =>
      status === "ready" && snapshot ? [{ environmentId, decisions: snapshot.decisions }] : [],
    ),
    workflows: workflows.flatMap(({ environmentId, snapshot }) =>
      snapshot ? [{ environmentId, snapshot }] : [],
    ),
    away,
  });

  const failed = new Map<EnvironmentId, NeedsYouProblem["kind"]>();
  const fail = (environmentId: EnvironmentId, kind: NeedsYouProblem["kind"]) => {
    if (failed.get(environmentId) !== "unreachable") failed.set(environmentId, kind);
  };
  for (const { environmentId, connection } of environments) {
    // One that waits for its owner to approve this device was never readable.
    if (connection.awaitingApproval) continue;
    if (UNREACHABLE.has(connection.phase)) fail(environmentId, "unreachable");
    else if (connection.phase === "unsupported") fail(environmentId, "outdated");
  }
  for (const { environmentId, status, failure } of inbox.hosts.values()) {
    if (status !== "error" || failure === "disabled") continue;
    fail(environmentId, failure === "outdated" ? "outdated" : "unreachable");
  }
  for (const { environmentId, status } of decisionHosts) {
    if (status === "unavailable") fail(environmentId, "unreachable");
    else if (status === "outdated") fail(environmentId, "outdated");
  }
  for (const { environmentId, status } of workflows) {
    if (status === "error") fail(environmentId, "unreachable");
  }
  return {
    feed,
    children: model.children,
    projects: model.projects,
    openChat: model.actions.openThread,
    problems: environments.flatMap(({ environmentId, label }) => {
      const kind = failed.get(environmentId);
      return kind === undefined ? [] : [{ environmentId, name: label, kind }];
    }),
    loading:
      inbox.loading ||
      environments.some(({ connection }) => connection.phase === "connecting") ||
      decisionHosts.some(({ status }) => status === "connecting") ||
      workflows.some(({ status }) => status === "loading"),
  };
}

/** The Dock or tab badge, on devices that already had one and on new installs. */
function NeedsYouBadge({ bots }: { bots: boolean }) {
  const count = useNeedsYouCount();
  const desktop = useClientSettings((settings) =>
    hasDesktopNotifications(settings.notificationMode),
  );
  const newInstall = useClientSettings((settings) => settings.matterNewInstallDefaults);
  const shown = desktop || newInstall || bots;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Dock badge lives in the desktop shell
  useEffect(() => {
    if (setNeedsYouBadge(shown ? count : null)) setNotificationBadge(lastThreadBadge());
  }, [shown, count]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the badge shows only while the window is in the background
  useEffect(() => {
    if (!shown) return;
    const apply = () => setNotificationBadge(lastThreadBadge());
    // With desktop notifications on, ThreadNotificationCoordinator clears the badge on focus.
    const clear = () => {
      if (!desktop) apply();
    };
    window.addEventListener("blur", apply);
    window.addEventListener("focus", clear);
    return () => {
      window.removeEventListener("blur", apply);
      window.removeEventListener("focus", clear);
    };
  }, [shown, desktop]);
  return null;
}
