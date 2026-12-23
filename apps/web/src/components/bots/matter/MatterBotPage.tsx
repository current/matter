import "../../../../../../matter/bots.css";
import "../../../../../../matter/bot-chat.css";
import "../../../../../../matter/bot-composer.css";
import "../../../../../../matter/bot-chat-page.css";
import "../../../../../../matter/bot-stage.css";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { transferComputer } from "@t3tools/client-runtime/matter/bot-transfer";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  matterBotMainThreadId,
  type EnvironmentId,
  type MatterBotMemoryOwnerScope,
  type MatterBotWithActivity,
  type MessageId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import { MonitorIcon } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useState, type ReactNode } from "react";

import { matterApiConfigFor, type MatterApiConfig } from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { useLiveRefresh } from "../../../hooks/useLiveRefresh";
import {
  useEnvironment,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import {
  useEnvironmentScope,
  useEnvironmentScopeDenied,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../state/session";
import { useEnvironmentShellStatus } from "../../../state/shell";
import { MatterInsetPage } from "../../MatterInsetPage";
import { MatterContentUnavailableGlyph } from "../../matter/nativeMac/MatterContentUnavailableGlyph";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { Spinner } from "../../ui/spinner";
import { useOpenThreadPage } from "../../workflows/useOpenThreadPage";
import { findBot, retainBotsSync, useBotsState } from "../botsStore";
import {
  BotChatHeaderLead,
  BotFloatingHeader,
  BotSectionButton,
  BotStageButton,
  useBotStatusLine,
} from "./chat/BotChatHeader";
import {
  BOT_MENU_SECTIONS,
  BOT_PAGE_SECTIONS,
  BotMoreMenu,
  type BotOptionsMenuProps,
  type BotPageSection,
} from "./chat/BotMoreMenu";
import { BotLibrarySwitch, BotStage, BotStageNote, type BotLibraryView } from "./chat/BotStage";
import { useBotStageState, type BotStageSegment } from "./chat/botStageState";
import { MatterBotArtifacts } from "./MatterBotArtifacts";
import { ArtifactOwnerContext } from "./MatterArtifactRoutine";
import { MatterBotAssignments } from "./MatterBotAssignments";
import { MatterBotChatView } from "./chat/MatterBotChatView";
import { matterBotIdentityFace } from "./matterBotIdentityFace";
import { useBotChats } from "./MatterBotChats";
import { botTopicActivity } from "./matterBotTopics.logic";
import { BotComputerChatContext } from "./useBotDocuments";
import { botArtifactOrigin, type BotArtifactPanel } from "./matterBotFiles.logic";
import { MatterBotFirstMessage } from "./MatterBotFirstMessage";
import { continueBotFirstDraft } from "./matterNewBot";
import { useMatterBotModelLabel } from "./MatterBotModelField";
import { MatterBotTalkButton, useMatterBotTalk } from "./MatterBotTalk";
import { botChatActivity } from "./matterBotTalkReply";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";
import { MatterBotRunComputerThumbnail } from "./stage/MatterBotComputerThumbnail";
import { MatterBotSignInCard } from "./stage/MatterBotSignInCard";
import { useMatterBotComputerHold } from "./stage/matterBotStageData";
import { requestMatterBotTakeOver, type MatterBotTakeOverRequest } from "./stage/matterBotTakeOver";
import { toastManager } from "../../ui/toast";

const LazyMatterBotExportDialog = lazy(() =>
  import("./MatterBotTranscript").then((m) => ({ default: m.MatterBotExportDialog })),
);
const LazyMatterBotComputer = lazy(() =>
  import("./MatterBotComputer").then((m) => ({ default: m.MatterBotComputer })),
);
const LazyMatterBotStageComputer = lazy(() =>
  import("./stage/MatterBotStageComputer").then((m) => ({ default: m.MatterBotStageComputer })),
);
const LazyMatterBotFiles = lazy(() =>
  import("./MatterBotFiles").then((m) => ({ default: m.MatterBotFiles })),
);
const LazyMatterBotEmail = lazy(() =>
  import("./MatterBotEmail").then((m) => ({ default: m.MatterBotEmail })),
);
const LazyMatterBotCalls = lazy(() =>
  import("./MatterBotCalls").then((m) => ({ default: m.MatterBotCalls })),
);
const LazyMatterBotFleetHealth = lazy(() =>
  import("./MatterBotFleetHealth").then((m) => ({ default: m.MatterBotFleetHealth })),
);
const LazyMatterBotIntegrationsDialog = lazy(() =>
  import("./MatterBotIntegrationsDialog").then((m) => ({
    default: m.MatterBotIntegrationsDialog,
  })),
);
const LazyMatterBotMemory = lazy(() =>
  import("./MatterBotMemory").then((m) => ({ default: m.MatterBotMemory })),
);
const LazyMatterBotKnowledge = lazy(() =>
  import("./stage/MatterBotKnowledge").then((m) => ({ default: m.MatterBotKnowledge })),
);
const LazyMatterBotOverview = lazy(() =>
  import("./MatterBotOverview").then((m) => ({ default: m.MatterBotOverview })),
);
const LazyMatterBotRoutines = lazy(() =>
  import("./MatterBotRoutines").then((m) => ({ default: m.MatterBotRoutines })),
);
const LazyMatterBotSettings = lazy(() =>
  import("./MatterBotSettings").then((m) => ({ default: m.MatterBotSettings })),
);
const LazyMatterBotActivityTrail = lazy(() =>
  import("./stage/MatterBotActivityTrail").then((m) => ({ default: m.MatterBotActivityTrail })),
);

function BotPanelLoading() {
  const gt = useGT();
  return (
    <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading`}>
      <Spinner />
    </div>
  );
}

/**
 * The page's `tab` search value. The chat always shows: every non-chat value opens in the
 * unified right panel beside it.
 */
export type MatterBotTab =
  | "chat"
  | "overview"
  | "computer"
  | "files"
  | "memory"
  | "email"
  | "routines"
  | "calls"
  | "settings"
  | "health";

const STAGE_SEGMENTS: readonly BotStageSegment[] = ["computer", "activity", "library"];

/** A Matter Bot's page: its chat, with its computer, activity, library and options in one right panel. */
export function MatterBotPage({
  botId,
  environmentId,
  tab,
  memoryFile,
  memoryLine,
  memoryScope,
  topic,
}: {
  botId: string;
  environmentId: EnvironmentId | null;
  tab: MatterBotTab;
  memoryFile?: string | undefined;
  memoryLine?: number | undefined;
  memoryScope?: MatterBotMemoryOwnerScope | undefined;
  topic?: string | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const openThreadPage = useOpenThreadPage();
  const primaryId = usePrimaryEnvironmentId();
  const hostId = environmentId ?? primaryId;
  const host = useEnvironment(hostId);
  const identities = useEnvironmentIdentities();
  const computer =
    host && hostId
      ? transferComputer(
          { label: host.label, environmentId: hostId },
          identities,
          hostId === primaryId ? gt`Local` : undefined,
        )
      : null;
  const prepared = Option.getOrNull(usePreparedConnection(hostId));
  const config =
    prepared && prepared.environmentId === hostId && prepared.httpBaseUrl.trim()
      ? matterApiConfigFor(prepared)
      : null;
  const shellLive = useEnvironmentShellStatus(hostId) === "live";
  const [attempt, setAttempt] = useState(0);
  const reload = () => setAttempt((value) => value + 1);
  const sessionId = useEnvironmentSessionId(hostId);
  const [stage, setStage] = useBotStageState(hostId, botId);
  // A stage left on Computer comes back closed: only asking for the computer may start a viewer.
  const [computerAsked, setComputerAsked] = useState(false);
  const [takeOverRequest, setTakeOverRequest] = useState<MatterBotTakeOverRequest>();
  const [libraryView, setLibraryView] = useState<BotLibraryView>("artifacts");
  const [artifactPanel, setArtifactPanel] = useState<BotArtifactPanel>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);
  const canRead = useEnvironmentScope(hostId, AuthOrchestrationReadScope);
  const readDenied = useEnvironmentScopeDenied(hostId, AuthOrchestrationReadScope);
  const canEdit = useEnvironmentScope(hostId, AuthOrchestrationOperateScope);
  const revision = useMatterBotsRevision();
  const connected = host?.connection.phase === "connected" && config !== null;
  // A refetch retains its previous data. Only reuse it within one connected session,
  // even if the next connection has the same host URL and bot ID.
  const source = connected && canRead ? prepared : null;
  const [owner, setOwner] = useState({ source, sessionId, botId, generation: 0 });
  if (owner.source !== source || owner.sessionId !== sessionId || owner.botId !== botId) {
    setOwner({ source, sessionId, botId, generation: owner.generation + 1 });
  }
  const query = useMatterBotsQuery(
    source ? JSON.stringify([owner.generation, revision, attempt]) : null,
    async (signal) =>
      config ? { owner, bot: await matterBotsApi.get(config, botId, signal) } : null,
  );
  const live = useLiveBot(hostId === primaryId && canRead ? config : null, botId, hostId);
  const current = query.data?.owner === owner ? query.data.bot : null;
  const bot = canRead && current?.id === botId && current.archivedAt === null ? current : null;
  const mainThreadId = bot?.mainThreadId ?? live?.mainThreadId ?? null;
  const main =
    hostId && mainThreadId === matterBotMainThreadId(botId)
      ? { environmentId: hostId, threadId: mainThreadId }
      : null;
  const listedSignIn = live ? live.signInSite : bot?.signInSite;
  // The bot list hears of a sign-in that clears mid-run only at its next refresh; the computer's
  // own state says so within a poll, so the card turns to Signed in right after Give back.
  const hold = useMatterBotComputerHold(config, botId, !!listedSignIn);
  const signInSite = hold?.site === null ? undefined : listedSignIn;
  // A sign-in that comes up while the page is open brings the computer up beside the chat.
  const [lastSignIn, setLastSignIn] = useState(signInSite);
  if (lastSignIn !== signInSite) {
    setLastSignIn(signInSite);
    if (signInSite && !lastSignIn) {
      setComputerAsked(true);
      setStage({ open: true, segment: "computer" });
    }
  }
  const unavailable = !connected || !canRead || !!query.error;
  const chats = useBotChats(
    unavailable ? null : config,
    bot,
    canRead ? main : null,
    topic,
    revision,
  );
  const { mainShell, threadRef } = chats;
  const paused =
    bot?.enabled === false ||
    live?.activity === "offline" ||
    chats.selected?.activity === "offline";
  const emailOn = useIsAddonEnabled("matter-email");
  // Calls run on the primary environment's server, so only its bots have them.
  const showCalls = useIsAddonEnabled("matter-phone") && hostId === primaryId;
  const filesAvailable = canRead && !!mainThreadId;
  const sections = BOT_PAGE_SECTIONS.filter(
    (id) =>
      (bot || id === "overview" || id === "health") &&
      (id !== "files" || filesAvailable) &&
      (id !== "email" || emailOn) &&
      (id !== "calls" || showCalls),
  );
  // The chat and the bot's own sections need the bot; Overview and Health can show without it.
  const ready =
    bot && config && hostId && connected && !query.error ? { bot, config, hostId } : null;
  const asked = tab === "chat" || tab === "computer" ? null : tab;
  const section =
    asked && sections.includes(asked) && (ready || asked === "overview" || asked === "health")
      ? asked
      : null;
  const computerAvailable = !!bot?.enabled && !paused && canEdit;
  // The stage's sleep splash offers this only when the bot itself is paused, not its computer.
  const resumeBot =
    ready && ready.bot.enabled === false && canEdit
      ? () => {
          void matterBotsApi.update(ready.config, ready.bot.id, { enabled: true }).then(
            () => bumpMatterBots(),
            (error: unknown) =>
              toastManager.add({
                type: "error",
                title: gt`Could not save ${{ name: ready.bot.name }}`,
                description: matterBotErrorMessage(error),
              }),
          );
        }
      : undefined;
  const stageSegment: BotStageSegment = tab === "computer" ? "computer" : stage.segment;
  const stageOpen =
    ready !== null &&
    (tab === "computer" || (stage.open && (stage.segment !== "computer" || computerAsked)));
  const panelOpen = stageOpen || section !== null;
  const computerShowing = panelOpen && section === null && stageSegment === "computer";
  const library: BotLibraryView =
    libraryView === "files" && !(filesAvailable && threadRef) ? "artifacts" : libraryView;
  const origin = botArtifactOrigin(artifactPanel, threadRef, sessionId);
  if (artifactPanel && !origin) setArtifactPanel(null);
  const fromFiles = origin === "files";
  useLiveRefresh(
    () => {
      reload();
      if (topic !== undefined) chats.refresh();
    },
    {
      enabled: connected && canRead && topic !== undefined && section === null,
      intervalMs: 30_000,
    },
  );
  const mainActivity =
    unavailable || paused
      ? "offline"
      : signInSite || live?.activity === "needs-you"
        ? "needs-you"
        : botChatActivity(mainShell, live?.activity ?? bot?.activity ?? "idle");
  const activity =
    topic !== undefined && !unavailable && !paused
      ? botTopicActivity(chats.shell, chats.selected)
      : mainActivity;
  const modelLabel = useMatterBotModelLabel(
    hostId,
    topic !== undefined && chats.shell
      ? {
          ...chats.shell.modelSelection,
          providerInstanceId: chats.shell.providerInstanceId,
          projectId: chats.shell.projectId,
        }
      : bot,
  );
  const status = useBotStatusLine({
    activity,
    paused,
    unavailable,
    signInSite,
    shell: chats.shell ?? null,
  });
  const chatReady = topic === undefined && chats.mainReady && shellLive;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bot stream can publish the chat before the request returns, or after its reply was lost
  useLayoutEffect(() => {
    if (
      !chatReady ||
      section !== null ||
      !hostId ||
      !mainThreadId ||
      bot?.id !== botId ||
      !canEdit ||
      paused ||
      unavailable
    )
      return;
    continueBotFirstDraft(hostId, botId, { environmentId: hostId, threadId: mainThreadId });
  }, [chatReady, section, hostId, mainThreadId, bot?.id, botId, canEdit, paused, unavailable]);

  const go = (next: MatterBotTab, nextTopic: string | undefined) =>
    void navigate({
      to: "/bots/matter/$botId",
      params: { botId },
      search: {
        ...(hostId ? { environmentId: hostId } : {}),
        ...(nextTopic === undefined ? {} : { topic: nextTopic }),
        ...(next === "chat" ? {} : { tab: next }),
      },
      replace: true,
    });
  const computerReachable = Boolean(
    ready &&
    prepared &&
    sessionId &&
    canEdit &&
    !unavailable &&
    ready.bot.enabled &&
    ready.bot.grants.browser &&
    !paused,
  );
  // "Give back with a note…": control is back first, then the note goes to the bot's chat.
  const sendNote = (noteConfig: MatterApiConfig, id: string, note: string) =>
    matterBotsApi.message(noteConfig, id, note).then(
      () => undefined,
      (error: unknown) =>
        toastManager.add({
          type: "error",
          title: gt`Could not send your note`,
          description: matterBotErrorMessage(error),
        }),
    );
  const show = (next: MatterBotTab, nextTopic: string | undefined) => {
    // A computer opened by its link stays open when switching chats.
    if (tab === "computer" && next === "chat") {
      setComputerAsked(true);
      setStage({ open: true, segment: "computer" });
    }
    go(next, nextTopic);
  };
  const setTab = (next: MatterBotTab) => show(next, topic);
  const selectChat = (id: string | undefined) => show("chat", id);
  const openStage = (segment: BotStageSegment) => {
    if (segment === "computer") setComputerAsked(true);
    setStage({ open: true, segment });
    if (tab !== "chat") go("chat", topic);
  };
  const closeStage = () => {
    setStage({ open: false });
    setArtifactPanel(null);
    if (tab !== "chat") go("chat", topic);
  };

  const name = bot?.name ?? gt`Bot`;
  const meta = bot
    ? [`@${bot.handle}`, computer?.label, modelLabel].filter(Boolean).join(" · ")
    : "";
  const talk = useMatterBotTalk(
    config,
    bot && paused ? { ...bot, enabled: false } : bot,
    hostId,
    chatReady && !unavailable && canEdit ? mainThreadId : null,
    () => selectChat(undefined),
  );
  const segments = bot
    ? ([computerAvailable ? "computer" : null, "activity", "library"] as const).filter(
        (segment) => segment !== null,
      )
    : [];
  const menuSections = bot ? BOT_MENU_SECTIONS : [];
  const canExportChat =
    !!main &&
    !!threadRef &&
    !!mainShell &&
    shellLive &&
    canRead &&
    bot?.id === botId &&
    bot.mainThreadId === main.threadId;
  const optionsMenu: BotOptionsMenuProps = {
    name,
    meta,
    segments,
    sections: menuSections,
    activeSection: section,
    onSegment: openStage,
    onSection: setTab,
    onOpenIntegrations: ready && host ? () => setIntegrationsOpen(true) : null,
    onExportChat: canExportChat ? () => setExportOpen(true) : null,
    onOpenThread: threadRef && shellLive ? () => openThreadPage(threadRef) : null,
  };
  const floatingHeader = (
    <BotFloatingHeader>
      <BotChatHeaderLead
        threadRef={threadRef}
        bot={bot}
        name={name}
        activity={paused || unavailable ? "offline" : activity}
        run={chats.shell?.latestRun ?? null}
        status={bot ? status : null}
        meta={meta}
        stageOpen={panelOpen}
        optionsMenu={bot ? optionsMenu : null}
      />
    </BotFloatingHeader>
  );
  const chatActions =
    bot && talk?.active ? <MatterBotTalkButton talk={talk} onStart={() => undefined} /> : null;
  const more = <BotMoreMenu {...optionsMenu} />;
  const actions = panelOpen ? null : (
    <>
      {chatActions}
      {segments.map((segment) => (
        <BotStageButton
          key={segment}
          segment={segment}
          active={false}
          onToggle={() => openStage(segment)}
        />
      ))}
      {ready ? (
        <BotSectionButton section="settings" active={false} onToggle={() => setTab("settings")} />
      ) : null}
    </>
  );

  const librarySwitch = (
    <BotLibrarySwitch
      view={library}
      files={filesAvailable && !!threadRef}
      onChange={setLibraryView}
    />
  );
  const openMemory = (file?: string, line?: number, scope?: MatterBotMemoryOwnerScope) =>
    void navigate({
      to: "/bots/matter/$botId",
      params: { botId },
      search: {
        ...(hostId ? { environmentId: hostId } : {}),
        ...(topic === undefined ? {} : { topic }),
        tab: "memory",
        ...(scope ? { scope } : {}),
        ...(file ? { file } : {}),
        ...(file && line ? { line } : {}),
      },
      replace: true,
    });

  const renderSection = (
    activeSection: BotPageSection,
    onReveal: (messageId: MessageId) => void,
  ) => (
    <Suspense fallback={<BotPanelLoading />}>
      {activeSection === "overview" ? (
        <LazyMatterBotOverview
          host={host}
          bot={
            bot && !unavailable
              ? { ...bot, enabled: !paused, mainThreadId, activity: mainActivity }
              : null
          }
          signInSite={signInSite}
          error={query.loading ? null : query.error}
          shell={chats.mainReady ? mainShell : null}
          onTab={(next) => {
            if (next === "chat") {
              setStage({ open: false });
              setArtifactPanel(null);
              go("chat", undefined);
            } else if (next === "computer") {
              openStage("computer");
            } else {
              setTab(next);
            }
          }}
        />
      ) : activeSection === "health" ? (
        <LazyMatterBotFleetHealth />
      ) : !ready ? null : activeSection === "memory" ? (
        <LazyMatterBotMemory
          key={JSON.stringify([memoryScope, memoryFile, memoryLine])}
          initialFile={memoryFile}
          initialLine={memoryLine}
          initialScope={memoryScope}
          config={ready.config}
          bot={ready.bot}
        />
      ) : activeSection === "email" ? (
        <LazyMatterBotEmail config={ready.config} bot={ready.bot} />
      ) : activeSection === "routines" ? (
        <LazyMatterBotRoutines
          environmentId={ready.hostId}
          bot={ready.bot}
          mainThreadId={mainThreadId}
        />
      ) : activeSection === "calls" ? (
        <LazyMatterBotCalls config={ready.config} botId={ready.bot.id} />
      ) : activeSection === "settings" ? (
        <LazyMatterBotSettings
          computerLabel={computer?.label}
          config={ready.config}
          environmentId={ready.hostId}
          bot={ready.bot}
        />
      ) : activeSection === "files" && threadRef ? (
        <LazyMatterBotFiles threadRef={threadRef} botId={ready.bot.id} onReveal={onReveal} />
      ) : null}
    </Suspense>
  );

  const mainContent = !ready ? (
    !config || !hostId || !connected ? (
      <BotPageMessage
        title={
          host && host.connection.phase !== "connecting" && !connected
            ? gt`Disconnected`
            : gt`Connecting…`
        }
        description={host?.label ?? ""}
      />
    ) : query.error || (canRead && current && !bot) ? (
      <BotPageMessage
        warning
        title={gt`This bot isn't available`}
        description={query.error ? matterBotErrorMessage(query.error) : ""}
        onRetry={reload}
      />
    ) : readDenied ? (
      <BotPageMessage title={gt`Chat status unavailable`} />
    ) : (
      <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading`}>
        <Spinner />
      </div>
    )
  ) : threadRef && shellLive ? (
    <MatterBotChatView
      key={scopedThreadKey(threadRef)}
      threadRef={threadRef}
      bot={ready.bot}
      activity={activity}
      needsSignIn={topic === undefined && !!signInSite}
      talk={talk}
      onOpenIntegrations={host ? () => setIntegrationsOpen(true) : null}
      liveComputer={
        computerReachable && !computerShowing && !talk?.active && !signInSite ? (
          <MatterBotRunComputerThumbnail
            key={owner.generation}
            threadRef={threadRef}
            runId={chats.shell?.runtime?.activeRunId ?? null}
            config={ready.config}
            bot={ready.bot}
            onOpen={() => openStage("computer")}
          />
        ) : null
      }
    >
      {computerReachable ? (
        <MatterBotSignInCard
          botName={ready.bot.name}
          site={signInSite ?? null}
          hidden={computerShowing}
          onTakeOver={() => {
            setTakeOverRequest(requestMatterBotTakeOver());
            openStage("computer");
          }}
        />
      ) : null}
      {!computerShowing &&
      sessionId &&
      !paused &&
      ready.bot.grants.delegate &&
      ready.bot.grants.messageBots ? (
        <MatterBotAssignments
          key={JSON.stringify([sessionId, ready.config.baseUrl, chats.shell?.projectId])}
          config={ready.config}
          botId={botId}
          sessionId={sessionId}
          threadRef={threadRef}
          latestRun={chats.shell?.latestRun}
        />
      ) : null}
    </MatterBotChatView>
  ) : !shellLive || chats.pending ? (
    <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading`}>
      <Spinner />
    </div>
  ) : topic !== undefined || mainThreadId ? (
    <BotPageMessage
      warning
      title={
        topic !== undefined
          ? gt`This chat isn't available`
          : gt`This bot's chat is no longer there.`
      }
      onRetry={() => {
        reload();
        chats.retry();
      }}
      onMain={topic !== undefined ? () => selectChat(undefined) : undefined}
    />
  ) : (
    <MatterBotFirstMessage
      config={ready.config}
      bot={paused ? { ...ready.bot, enabled: false } : ready.bot}
      activity={activity}
      onPrepared={(threadId) =>
        query.setData({ owner, bot: { ...ready.bot, mainThreadId: threadId } })
      }
    />
  );

  const body = (header: ReactNode) => (
    <BotStage
      header={header}
      floatingHeader={floatingHeader}
      chatActions={panelOpen ? chatActions : null}
      more={panelOpen ? more : null}
      segments={ready ? STAGE_SEGMENTS : []}
      key={JSON.stringify([hostId, botId])}
      open={panelOpen}
      segment={stageSegment}
      section={section}
      onSegment={openStage}
      onSettings={ready ? () => setTab("settings") : null}
      onClose={closeStage}
      storedWidth={stage.width}
      onWidthChange={(width) => setStage({ width })}
      floatable={ready !== null && computerAvailable && !!threadRef && shellLive && !!sessionId}
      threadRef={ready ? threadRef : null}
      renderComputer={(controls, layout) =>
        !ready ? null : canEdit && prepared && (computerAvailable || paused) ? (
          // A paused bot still mounts the stage, whose sleep splash says why and offers Resume.
          <BotComputerChatContext value={shellLive && !paused ? threadRef : null}>
            <Suspense fallback={<BotPanelLoading />}>
              {layout.floating ? (
                <LazyMatterBotComputer
                  key={JSON.stringify([
                    hostId,
                    sessionId,
                    ready.config.baseUrl,
                    ready.bot.id,
                    topic,
                  ])}
                  prepared={prepared}
                  sessionId={sessionId}
                  layout={layout}
                  controls={controls}
                  config={ready.config}
                  bot={ready.bot}
                  onSettings={() => setTab("settings")}
                />
              ) : (
                <LazyMatterBotStageComputer
                  key={JSON.stringify([
                    hostId,
                    sessionId,
                    ready.config.baseUrl,
                    ready.bot.id,
                    topic,
                  ])}
                  prepared={prepared}
                  sessionId={sessionId}
                  config={ready.config}
                  bot={ready.bot}
                  takeOverRequest={takeOverRequest}
                  onGiveBackWithNote={(note) => void sendNote(ready.config, ready.bot.id, note)}
                  onSettings={() => setTab("settings")}
                  onResume={resumeBot}
                />
              )}
            </Suspense>
          </BotComputerChatContext>
        ) : (
          <BotStageNote
            icon={<MonitorIcon />}
            title={
              paused || !ready.bot.enabled ? gt`${{ name }} is paused` : gt`Computer unavailable`
            }
            description={
              paused || !ready.bot.enabled
                ? gt`Resume the bot to watch its computer.`
                : gt`You need permission to operate this computer's bots.`
            }
          />
        )
      }
      activity={
        ready ? (
          <Suspense fallback={<BotPanelLoading />}>
            <LazyMatterBotActivityTrail
              key={JSON.stringify([sessionId, threadRef?.threadId])}
              config={ready.config}
              botId={ready.bot.id}
              botName={name}
              canOperate={canEdit}
              paused={paused}
              browser={ready.bot.grants.browser}
              onSettings={() => setTab("settings")}
              threadId={threadRef?.threadId}
              live={activity === "working"}
            />
          </Suspense>
        ) : null
      }
      libraryView={library}
      librarySwitch={librarySwitch}
      knowledge={{
        body: ready ? (
          <Suspense fallback={<BotPanelLoading />}>
            <LazyMatterBotKnowledge
              config={ready.config}
              botId={ready.bot.id}
              onOpen={openMemory}
            />
          </Suspense>
        ) : null,
        actions: ready ? (
          <Button size="sm" variant="outline" onClick={() => openMemory()}>
            {gt({ context: "button that opens the bot's memory editor" })`Edit memory`}
          </Button>
        ) : null,
      }}
      renderFiles={
        ready && filesAvailable && threadRef
          ? (onReveal) => (
              <Suspense fallback={<BotPanelLoading />}>
                <LazyMatterBotFiles
                  threadRef={threadRef}
                  botId={ready.bot.id}
                  onReveal={onReveal}
                />
              </Suspense>
            )
          : null
      }
      renderSection={renderSection}
    >
      {mainContent}
    </BotStage>
  );

  const content = (
    <>
      <MatterInsetPage label={name} breadcrumb={null} actions={actions}>
        {body}
      </MatterInsetPage>
      {exportOpen && canExportChat && main && threadRef && mainShell ? (
        <Suspense fallback={null}>
          <LazyMatterBotExportDialog
            open={exportOpen}
            onOpenChange={setExportOpen}
            main={main}
            thread={threadRef}
            projectId={mainShell.projectId}
            title={chats.shell?.title || name}
          />
        </Suspense>
      ) : null}
      {integrationsOpen && ready && host ? (
        <Suspense fallback={null}>
          <LazyMatterBotIntegrationsDialog
            open={integrationsOpen}
            onOpenChange={setIntegrationsOpen}
            config={ready.config}
            bot={ready.bot}
            host={host}
            topic={topic}
            onOpenSettings={() => setTab("settings")}
          />
        </Suspense>
      ) : null}
    </>
  );
  return (
    <ArtifactOwnerContext
      value={
        threadRef && canEdit && shellLive && !paused && !unavailable
          ? {
              threadRef,
              // Artifact feedback follows the open chat. Scheduling belongs to Main.
              projectId: topic === undefined && mainShell ? mainShell.projectId : null,
              returnToChat: closeStage,
            }
          : null
      }
    >
      {config ? (
        // The chat's artifact cards, the library and the Files panel read one library.
        <MatterBotArtifacts
          key={JSON.stringify([hostId, botId])}
          staged
          stagedLead={librarySwitch}
          config={config}
          botId={botId}
          canEdit={canEdit}
          unavailable={unavailable || !canRead}
          paused={paused}
          latestRun={chats.shell?.latestRun}
          open={
            panelOpen && section === null && stageSegment === "library" && library === "artifacts"
          }
          fromFiles={fromFiles}
          onReturnToChat={closeStage}
          onOpenChange={(open, from) => {
            if (!open) {
              // Back from an artifact opened in Files returns to Files.
              if (!fromFiles) return closeStage();
              setArtifactPanel(null);
              setLibraryView("files");
              return;
            }
            setArtifactPanel(from === "files" && threadRef ? { ...threadRef, sessionId } : null);
            setLibraryView("artifacts");
            openStage("library");
          }}
        >
          {content}
        </MatterBotArtifacts>
      ) : (
        content
      )}
    </ArtifactOwnerContext>
  );
}

/** The live face and main thread from the Bots stream, which the Crew list also reads. */
function useLiveBot(config: MatterApiConfig | null, botId: string, hostId: EnvironmentId | null) {
  const state = useBotsState();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the Bots event stream open while the page shows, so its state follows the bot's runs
  useEffect(() => {
    if (config === null) return;
    return retainBotsSync(config);
  }, [config]);
  const identity = config ? findBot(state, "matter", botId) : undefined;
  if (!identity || identity.accountScopeId !== hostId || state.error) return null;
  const mainThreadId = identity.metadata["mainThreadId"];
  const signInSite = identity.metadata["signInSite"];
  return {
    activity: matterBotIdentityFace(identity).activity,
    signInSite: typeof signInSite === "string" ? signInSite : undefined,
    mainThreadId:
      typeof mainThreadId === "string"
        ? (mainThreadId as MatterBotWithActivity["mainThreadId"])
        : null,
  };
}

function BotPageMessage({
  title,
  description,
  warning = false,
  onRetry,
  onMain,
}: {
  title: string;
  description?: string;
  warning?: boolean;
  onRetry?: () => void;
  onMain?: (() => void) | undefined;
}) {
  const gt = useGT();
  return (
    <Empty className="flex-1" data-matter-content-unavailable={warning ? "warning" : ""}>
      <EmptyHeader>
        {warning ? <MatterContentUnavailableGlyph kind="warning" /> : null}
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {onRetry && (
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={onRetry}>{gt`Retry`}</Button>
          {onMain && <Button size="sm" onClick={onMain}>{gt`Return to Main`}</Button>}
        </div>
      )}
    </Empty>
  );
}
