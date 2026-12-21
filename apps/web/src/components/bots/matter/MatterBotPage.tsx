import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { transferComputer } from "@t3tools/client-runtime/matter/bot-transfer";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  matterBotMainThreadId,
  type EnvironmentId,
  type MatterBotActivity,
  type MatterBotMemoryOwnerScope,
  type MatterBotWithActivity,
  type MessageId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { MonitorIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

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
import { requestMatterMessageReveal } from "../../chat/matterMessageReply.matter";
import { MatterInsetPage } from "../../MatterInsetPage";
import { MatterContentUnavailableGlyph } from "../../matter/nativeMac/MatterContentUnavailableGlyph";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { Spinner } from "../../ui/spinner";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import { findBot, retainBotsSync, useBotsState } from "../botsStore";
import { BotChatHeaderLead, BotStageButton, useBotStatusLine } from "./chat/BotChatHeader";
import { BOT_PAGE_SECTIONS, BotMoreMenu, useBotSectionLabels } from "./chat/BotMoreMenu";
import { BotPageSheet } from "./chat/BotPageSheet";
import { BotLibrarySwitch, BotStage, BotStageNote, type BotLibraryView } from "./chat/BotStage";
import { useBotStageState, type BotStageSegment } from "./chat/botStageState";
import { MatterBotArtifacts } from "./MatterBotArtifacts";
import { ArtifactOwnerContext } from "./MatterArtifactRoutine";
import { MatterBotAssignments } from "./MatterBotAssignments";
import { MatterBotChatView } from "./chat/MatterBotChatView";
import { matterBotIdentityFace } from "./MatterBotIdentityAvatar";
import { MatterBotChats, useBotChats } from "./MatterBotChats";
import { botTopicActivity } from "./matterBotTopics.logic";
import { MatterBotComputer } from "./MatterBotComputer";
import { BotComputerChatContext } from "./useBotDocuments";
import { MatterBotFiles } from "./MatterBotFiles";
import { botArtifactOrigin, type BotArtifactPanel } from "./matterBotFiles.logic";
import { MatterBotEmail } from "./MatterBotEmail";
import { MatterBotFirstMessage } from "./MatterBotFirstMessage";
import { continueBotFirstDraft } from "./matterNewBot";
import { MatterBotCalls } from "./MatterBotCalls";
import { MatterBotFleetHealth } from "./MatterBotFleetHealth";
import { MatterBotMemory } from "./MatterBotMemory";
import { MatterBotKnowledge } from "./stage/MatterBotKnowledge";
import { useMatterBotModelLabel } from "./MatterBotModelField";
import { MatterBotOverview } from "./MatterBotOverview";
import { MatterBotRoutines } from "./MatterBotRoutines";
import { MatterBotSettings } from "./MatterBotSettings";
import { MatterBotTalkButton, useMatterBotTalk } from "./MatterBotTalk";
import { botChatActivity } from "./matterBotTalkReply";
import {
  bumpMatterBots,
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";
import { MatterBotActivityTrail } from "./stage/MatterBotActivityTrail";
import { MatterBotRunComputerThumbnail } from "./stage/MatterBotComputerThumbnail";
import { MatterBotSignInCard } from "./stage/MatterBotSignInCard";
import { useMatterBotComputerHold } from "./stage/matterBotStageData";
import {
  MatterBotStageComputer,
  requestMatterBotTakeOver,
  type MatterBotTakeOverRequest,
} from "./stage/MatterBotStageComputer";
import { toastManager } from "../../ui/toast";

/**
 * The page's `tab` search value. The chat always shows: `computer` opens the stage beside it,
 * and every other value opens that part of the bot in a sheet over it.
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

const STATE_LABELS: Record<MatterBotActivity, string | Msg> = {
  idle: msg({ context: "bot state" })`Idle`,
  working: msg({ context: "bot state" })`Working`,
  waiting: msg({ context: "bot state" })`Waiting`,
  "needs-you": msg({ context: "bot state" })`Needs you`,
  failed: msg({ context: "bot state" })`Failed`,
  offline: msg({ context: "bot state" })`Off`,
};

/** A Matter Bot's page: its chat, with a stage beside it and the rest of the bot in sheets over it. */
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
  const m = useMessages();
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
  // The sheet slides out showing the section it held.
  const [lastSection, setLastSection] = useState(section);
  if (section && section !== lastSection) setLastSection(section);
  const sheetSection = section ?? lastSection;
  const sectionLabels = useBotSectionLabels();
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
    tab === "computer" || (stage.open && (stage.segment !== "computer" || computerAsked));
  const library: BotLibraryView =
    libraryView === "files" && !(filesAvailable && threadRef) ? "artifacts" : libraryView;
  const origin = botArtifactOrigin(artifactPanel, threadRef, sessionId);
  if (artifactPanel && !origin) setArtifactPanel(null);
  const fromFiles = origin === "files";
  useLiveRefresh(
    () => {
      reload();
      if (topic !== undefined || chats.open) chats.refresh();
    },
    {
      enabled: connected && canRead && bot?.topicsSupported === true && section === null,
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
    // A computer opened by its link stays open once the link's tab is gone.
    if (tab === "computer" && next !== "computer") {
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

  const pendingReveal = useRef<(ScopedThreadRef & { messageId: MessageId }) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the timeline cannot scroll until the Files sheet and a stage covering the chat are gone
  useLayoutEffect(() => {
    const target = pendingReveal.current;
    if (!target || section !== null || stageOpen) return;
    pendingReveal.current = null;
    if (
      threadRef &&
      target.environmentId === threadRef.environmentId &&
      target.threadId === threadRef.threadId
    )
      requestMatterMessageReveal(target);
  }, [section, stageOpen, threadRef]);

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
  const switcher =
    bot?.topicsSupported === true && main && config && chats.mainReady && !unavailable ? (
      <MatterBotChats
        key={JSON.stringify([hostId, botId, topic])}
        chats={chats}
        main={main}
        config={config}
        botId={botId}
        writable={canEdit && !paused && shellLive}
        topic={topic}
        onSelect={selectChat}
        label={(state) => m(STATE_LABELS[state])}
      />
    ) : null;
  const breadcrumb = (
    <BotChatHeaderLead
      threadRef={threadRef}
      bot={bot}
      name={name}
      activity={paused || unavailable ? "offline" : activity}
      run={chats.shell?.latestRun ?? null}
      status={bot ? status : null}
      meta={meta}
      stageOpen={stageOpen}
      onToggleStage={stageOpen ? closeStage : () => openStage("activity")}
    />
  );
  const chatActions = (
    <>
      {bot && talk ? <MatterBotTalkButton talk={talk} onStart={() => undefined} /> : null}
      {switcher}
    </>
  );
  const segments = bot
    ? ([computerAvailable ? "computer" : null, "activity", "library"] as const).filter(
        (segment) => segment !== null,
      )
    : [];
  const more = (
    <BotMoreMenu
      name={name}
      meta={meta}
      segments={segments}
      sections={sections}
      canPickModel={sections.includes("settings")}
      onSegment={openStage}
      onSection={setTab}
      onOpenThread={threadRef && shellLive ? () => openThreadPage(threadRef) : null}
    />
  );
  const actions =
    stageOpen && ready ? null : (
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
        {more}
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

  const body = !ready ? (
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
  ) : (
    (header: ReactNode) => (
      <BotStage
        header={header}
        chatActions={stageOpen ? chatActions : null}
        more={stageOpen ? more : null}
        key={JSON.stringify([hostId, botId])}
        open={stageOpen}
        segment={stageSegment}
        onSegment={openStage}
        onClose={closeStage}
        storedWidth={stage.width}
        onWidthChange={(width) => setStage({ width })}
        floatable={computerAvailable && !!threadRef && shellLive && !!sessionId}
        threadRef={threadRef}
        renderComputer={(controls, layout) =>
          // A paused bot still mounts the stage, whose sleep splash says why and offers Resume.
          canEdit && prepared && (computerAvailable || paused) ? (
            <BotComputerChatContext value={shellLive && !paused ? threadRef : null}>
              {layout.floating ? (
                <MatterBotComputer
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
                <MatterBotStageComputer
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
          <MatterBotActivityTrail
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
        }
        libraryView={library}
        librarySwitch={librarySwitch}
        knowledge={{
          body: (
            <MatterBotKnowledge config={ready.config} botId={ready.bot.id} onOpen={openMemory} />
          ),
          actions: (
            <Button size="sm" variant="outline" onClick={() => openMemory()}>
              {gt({ context: "button that opens the bot's memory editor" })`Edit memory`}
            </Button>
          ),
        }}
        renderFiles={
          filesAvailable && threadRef
            ? (onReveal) => (
                <MatterBotFiles threadRef={threadRef} botId={ready.bot.id} onReveal={onReveal} />
              )
            : null
        }
      >
        {threadRef && shellLive ? (
          <MatterBotChatView
            key={scopedThreadKey(threadRef)}
            threadRef={threadRef}
            bot={ready.bot}
            activity={activity}
            talk={talk}
            liveComputer={
              computerReachable &&
              !(stageOpen && stageSegment === "computer") &&
              !talk?.active &&
              !signInSite ? (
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
                hidden={stageOpen && stageSegment === "computer"}
                onTakeOver={() => {
                  setTakeOverRequest(requestMatterBotTakeOver());
                  openStage("computer");
                }}
              />
            ) : null}
            {!(stageOpen && stageSegment === "computer") &&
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
        )}
      </BotStage>
    )
  );

  const sheet = (
    <BotPageSheet
      open={section !== null}
      title={sheetSection ? sectionLabels[sheetSection] : ""}
      botName={name}
      onClose={() => go("chat", topic)}
    >
      {sheetSection === "overview" ? (
        <MatterBotOverview
          host={host}
          bot={
            bot && !unavailable
              ? { ...bot, enabled: !paused, mainThreadId, activity: mainActivity }
              : null
          }
          signInSite={signInSite}
          error={query.loading ? null : query.error}
          shell={chats.mainReady ? mainShell : null}
          onTab={(next) =>
            next === "chat"
              ? selectChat(undefined)
              : next === "computer"
                ? openStage("computer")
                : setTab(next)
          }
        />
      ) : sheetSection === "health" ? (
        <MatterBotFleetHealth />
      ) : !ready ? null : sheetSection === "memory" ? (
        <MatterBotMemory
          key={JSON.stringify([memoryScope, memoryFile, memoryLine])}
          initialFile={memoryFile}
          initialLine={memoryLine}
          initialScope={memoryScope}
          config={ready.config}
          bot={ready.bot}
        />
      ) : sheetSection === "email" ? (
        <MatterBotEmail config={ready.config} bot={ready.bot} />
      ) : sheetSection === "routines" ? (
        <MatterBotRoutines
          environmentId={ready.hostId}
          bot={ready.bot}
          mainThreadId={mainThreadId}
        />
      ) : sheetSection === "calls" ? (
        <MatterBotCalls config={ready.config} botId={ready.bot.id} />
      ) : sheetSection === "settings" ? (
        <MatterBotSettings
          computerLabel={computer?.label}
          config={ready.config}
          environmentId={ready.hostId}
          bot={ready.bot}
        />
      ) : sheetSection === "files" && threadRef ? (
        <MatterBotFiles
          threadRef={threadRef}
          botId={ready.bot.id}
          onReveal={(messageId) => {
            pendingReveal.current = { ...threadRef, messageId };
            closeStage();
            go("chat", topic);
          }}
        />
      ) : null}
    </BotPageSheet>
  );

  const content = (
    <>
      <MatterInsetPage label={name} breadcrumb={breadcrumb} actions={actions}>
        {body}
      </MatterInsetPage>
      {sheet}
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
        // The chat's artifact cards, the stage's library and the Files sheet read one library.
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
          open={stageOpen && stageSegment === "library" && library === "artifacts"}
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
            setArtifactPanel(
              from === "files" && section === null && threadRef
                ? { ...threadRef, sessionId }
                : null,
            );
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
