/* oxlint-disable shadcn/no-unknown-classes -- the `mk-*` classes come from the fork stylesheet matter/kit.css, which loads outside Tailwind. */
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { transferComputer } from "@t3tools/client-runtime/matter/bot-transfer";
import { matterBotAvatarState } from "@t3tools/client-runtime/matter/bot-avatar";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  matterBotMainThreadId,
  type EnvironmentId,
  type MatterBotActivity,
  type MatterBotWithActivity,
  type MessageId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { matterApiConfigFor, type MatterApiConfig } from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { ComposerHandleContext } from "../../../composerHandleContext";
import { useLiveRefresh } from "../../../hooks/useLiveRefresh";
import {
  useEnvironment,
  useEnvironmentIdentities,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import {
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../state/session";
import { useEnvironmentShellStatus } from "../../../state/shell";
import ChatView from "../../ChatView";
import { BackgroundThreadContext } from "../../chat/backgroundThread";
import { requestMatterMessageReveal } from "../../chat/matterMessageReply.matter";
import { MatterInsetPage } from "../../MatterInsetPage";
import { MatterContentUnavailableGlyph } from "../../matter/nativeMac/MatterContentUnavailableGlyph";
import { Button } from "../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { WorkspaceBreadcrumbText } from "../../WorkspaceBreadcrumb";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import { findBot, retainBotsSync, useBotsState } from "../botsStore";
import { MatterBotArtifacts, MatterBotArtifactsButton } from "./MatterBotArtifacts";
import { ArtifactOwnerContext } from "./MatterArtifactRoutine";
import { MatterBotAssignments } from "./MatterBotAssignments";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { matterBotIdentityFace } from "./MatterBotIdentityAvatar";
import { MatterBotChats, useBotChats } from "./MatterBotChats";
import { botTopicActivity } from "./matterBotTopics.logic";
import { MatterBotComputer } from "./MatterBotComputer";
import { MatterBotComputerLink } from "./MatterBotComputerLink";
import { BotComputerChatContext } from "./useBotDocuments";
import { MatterBotWorkspace } from "./MatterBotWorkspace";
import { MatterBotFiles } from "./MatterBotFiles";
import { botArtifactOrigin, type BotArtifactPanel } from "./matterBotFiles.logic";
import { MatterBotEmail } from "./MatterBotEmail";
import { MatterBotFirstMessage } from "./MatterBotFirstMessage";
import { continueBotFirstDraft } from "./matterNewBot";
import { MatterBotCalls } from "./MatterBotCalls";
import { MatterBotFleetHealth } from "./MatterBotFleetHealth";
import { MatterBotMemory } from "./MatterBotMemory";
import { useMatterBotModelLabel } from "./MatterBotModelField";
import { MatterBotOverview } from "./MatterBotOverview";
import { MatterBotRoutines } from "./MatterBotRoutines";
import { MatterBotSettings } from "./MatterBotSettings";
import { MatterBotTalkButton, useMatterBotTalk } from "./MatterBotTalk";
import { botChatActivity } from "./matterBotTalkReply";
import {
  matterBotErrorMessage,
  matterBotsApi,
  useMatterBotsQuery,
  useMatterBotsRevision,
} from "./matterBotsApi";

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

const TABS: ReadonlyArray<{ id: MatterBotTab; label: string | Msg }> = [
  { id: "chat", label: msg({ context: "bot page tab" })`Chat` },
  { id: "overview", label: msg({ context: "bot page tab" })`Overview` },
  { id: "computer", label: msg({ context: "bot page tab" })`Computer` },
  { id: "files", label: msg({ context: "bot page tab" })`Files` },
  { id: "memory", label: msg({ context: "bot page tab" })`Memory` },
  { id: "email", label: msg({ context: "bot page tab" })`Email` },
  { id: "routines", label: msg({ context: "bot page tab" })`Routines` },
  { id: "calls", label: msg({ context: "bot page tab" })`Calls` },
  { id: "health", label: msg({ context: "bot page tab" })`Health` },
  { id: "settings", label: msg({ context: "bot page tab" })`Settings` },
];

const STATE_LABELS: Record<MatterBotActivity, string | Msg> = {
  idle: msg({ context: "bot state" })`Idle`,
  working: msg({ context: "bot state" })`Working`,
  waiting: msg({ context: "bot state" })`Waiting`,
  "needs-you": msg({ context: "bot state" })`Needs you`,
  failed: msg({ context: "bot state" })`Failed`,
  offline: msg({ context: "bot state" })`Off`,
};

const STATE_TONES: Partial<Record<MatterBotActivity, string>> = {
  working: "success",
  waiting: "accent",
  "needs-you": "warning",
  failed: "danger",
};

/** A Matter Bot's page: its main chat, memory, routines and settings, on its host environment. */
export function MatterBotPage({
  botId,
  environmentId,
  tab,
  memoryFile,
  topic,
}: {
  botId: string;
  environmentId: EnvironmentId | null;
  tab: MatterBotTab;
  memoryFile?: string | undefined;
  topic?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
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
  const [artifactPanel, setArtifactPanel] = useState<BotArtifactPanel>(null);
  const canRead = useEnvironmentScope(hostId, AuthOrchestrationReadScope);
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
  const signInSite = live ? live.signInSite : bot?.signInSite;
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
  useLiveRefresh(
    () => {
      reload();
      if (topic !== undefined || chats.open) chats.refresh();
    },
    {
      enabled: connected && canRead && bot?.topicsSupported === true && tab === "chat",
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
    topic !== undefined && !unavailable && !paused && tab !== "overview"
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
  const emailOn = useIsAddonEnabled("matter-email");
  // Calls run on the primary environment's server, so only its bots have them.
  const showCalls = useIsAddonEnabled("matter-phone") && hostId === primaryId;
  const visibleTabs = TABS.filter(
    (entry) =>
      (bot || entry.id === "chat" || entry.id === "overview" || entry.id === "health") &&
      (entry.id !== "computer" || (bot?.enabled && !paused && canEdit)) &&
      (entry.id !== "files" || (canRead && !!mainThreadId)) &&
      (entry.id !== "email" || emailOn) &&
      (entry.id !== "calls" || showCalls),
  );
  const shownTab =
    (tab === "computer" && (!bot?.enabled || paused || !canEdit)) ||
    (tab === "files" && (!mainThreadId || !canRead)) ||
    (tab === "email" && !emailOn) ||
    (tab === "calls" && !showCalls)
      ? "chat"
      : tab;
  const filesThread = shownTab === "files" ? threadRef : null;
  const origin = botArtifactOrigin(artifactPanel, filesThread, sessionId);
  if (artifactPanel && !origin) setArtifactPanel(null);
  const fromFiles = origin === "files";
  const chatReady = topic === undefined && chats.mainReady && shellLive;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the bot stream can publish the chat before the request returns, or after its reply was lost
  useLayoutEffect(() => {
    if (
      !chatReady ||
      shownTab !== "chat" ||
      !hostId ||
      !mainThreadId ||
      bot?.id !== botId ||
      !canEdit ||
      paused ||
      unavailable
    )
      return;
    continueBotFirstDraft(hostId, botId, { environmentId: hostId, threadId: mainThreadId });
  }, [chatReady, shownTab, hostId, mainThreadId, bot?.id, botId, canEdit, paused, unavailable]);

  const show = (next: MatterBotTab, nextTopic: string | undefined) =>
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

  const setTab = (next: MatterBotTab) => show(next, topic);
  const selectChat = (id: string | undefined) => {
    // A blocked topic change must leave the Files editor visible until navigation succeeds.
    if (!fromFiles) setArtifactPanel(null);
    show("chat", id);
  };
  const returnToChat = () => {
    if (shownTab === "chat") setArtifactPanel(null);
    else setTab("chat");
  };
  const pendingReveal = useRef<(ScopedThreadRef & { messageId: MessageId }) | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the timeline cannot scroll until closing Files makes it visible in a narrow or expanded workspace
  useLayoutEffect(() => {
    const target = pendingReveal.current;
    if (!target || shownTab === "files") return;
    pendingReveal.current = null;
    if (
      shownTab === "chat" &&
      threadRef &&
      target.environmentId === threadRef.environmentId &&
      target.threadId === threadRef.threadId
    )
      requestMatterMessageReveal(target);
  }, [shownTab, threadRef]);
  const name = bot?.name ?? gt`Bot`;
  const selectedTitle = chats.selected ? chats.shell?.title || chats.selected.title : null;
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
    <div className="flex min-w-0 items-center gap-2" data-matter-bot-header="">
      {bot ? (
        <MatterBotAvatar avatar={bot.avatar} identity={bot.id} activity={activity} size={22} />
      ) : null}
      <div className="min-w-0 max-w-[min(11rem,55%)]">
        <WorkspaceBreadcrumbText
          className={
            selectedTitle
              ? "font-medium @max-[31rem]/bot-toolbar:py-0 @max-[31rem]/bot-toolbar:leading-4"
              : "font-medium"
          }
          title={name}
        >
          {name}
        </WorkspaceBreadcrumbText>
        {selectedTitle && (
          <span className="hidden truncate text-xs leading-3.5 text-muted-foreground @max-[31rem]/bot-toolbar:block">
            {selectedTitle}
          </span>
        )}
      </div>
      {switcher}
      {bot ? (
        <>
          <span
            className="min-w-0 truncate text-muted-foreground text-xs @max-[54rem]/bot-toolbar:hidden"
            data-matter-bot-meta=""
          >
            {[`@${bot.handle}`, computer?.label, modelLabel].filter(Boolean).join(" · ")}
          </span>
          {computer?.suffix && shownTab === "settings" ? (
            <span className="hidden truncate text-muted-foreground text-xs @max-[54rem]/bot-toolbar:block">
              {computer.suffix}
            </span>
          ) : null}
          <span
            className="mk-pill shrink-0"
            data-dot=""
            data-tone={STATE_TONES[activity]}
            data-matter-bot-state={matterBotAvatarState(activity)}
          >
            {unavailable
              ? gt`Unavailable`
              : paused
                ? gt({ context: "bot state" })`Paused`
                : m(STATE_LABELS[activity])}
          </span>
        </>
      ) : null}
    </div>
  );
  const tabs = (
    <>
      <div
        data-matter-bot-tabs=""
        className="mk-seg @max-[82rem]/bot-toolbar:hidden!"
        role="radiogroup"
        aria-label={gt`Bot view`}
      >
        {visibleTabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="radio"
            aria-checked={shownTab === entry.id}
            onClick={() => setTab(entry.id)}
          >
            {m(entry.label)}
          </button>
        ))}
      </div>
      <div data-matter-bot-tab-picker="" className="@max-[82rem]/bot-toolbar:block!">
        <Select
          value={shownTab}
          onValueChange={(value) => {
            if (value) setTab(value);
          }}
          items={visibleTabs.map((t) => ({ value: t.id, label: m(t.label) }))}
        >
          <SelectTrigger variant="ghost" size="compact" aria-label={gt`Bot view`}>
            <span className="max-w-28 truncate @max-[26rem]/bot-toolbar:max-w-16">
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectPopup>
            {visibleTabs.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {m(t.label)}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    </>
  );

  const actions = bot ? (
    <>
      {talk ? (
        <MatterBotTalkButton
          talk={talk}
          onStart={() => {
            // Talk shows over the chat's composer.
            if (shownTab !== "chat") setTab("chat");
          }}
        />
      ) : null}
      {tabs}
      {shownTab === "chat" && canRead ? (
        <MatterBotArtifactsButton
          open={origin === "chat"}
          onOpenChange={(open) => setArtifactPanel(open ? "chat" : null)}
        />
      ) : null}
    </>
  ) : (
    tabs
  );

  return (
    <MatterInsetPage label={name} breadcrumb={breadcrumb} actions={actions}>
      {shownTab === "overview" ? (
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
          onTab={(next) => (next === "chat" ? selectChat(undefined) : setTab(next))}
        />
      ) : shownTab === "health" ? (
        <MatterBotFleetHealth />
      ) : !config || !hostId || !connected ? (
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
      ) : !canRead ? (
        <BotPageMessage title={gt`Chat status unavailable`} />
      ) : !bot ? (
        <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading`}>
          <Spinner />
        </div>
      ) : shownTab === "memory" ? (
        <MatterBotMemory key={memoryFile} initialFile={memoryFile} config={config} bot={bot} />
      ) : shownTab === "email" ? (
        <MatterBotEmail config={config} bot={bot} />
      ) : shownTab === "routines" ? (
        <MatterBotRoutines environmentId={hostId} bot={bot} mainThreadId={mainThreadId} />
      ) : shownTab === "calls" ? (
        <MatterBotCalls config={config} botId={bot.id} />
      ) : shownTab === "settings" ? (
        <MatterBotSettings
          computerLabel={computer?.label}
          config={config}
          environmentId={hostId}
          bot={bot}
        />
      ) : (
        <ArtifactOwnerContext
          value={
            threadRef && canEdit && shellLive && !paused && !unavailable
              ? {
                  threadRef,
                  // Artifact feedback follows the open chat. Scheduling belongs to Main.
                  projectId: topic === undefined && mainShell ? mainShell.projectId : null,
                  returnToChat,
                }
              : null
          }
        >
          <MatterBotArtifacts
            key={JSON.stringify([hostId, botId])}
            config={config}
            botId={botId}
            canEdit={canEdit}
            unavailable={unavailable || !canRead}
            paused={paused}
            latestRun={chats.shell?.latestRun}
            open={fromFiles || (shownTab === "chat" && origin === "chat" && canRead)}
            fromFiles={fromFiles}
            onReturnToChat={returnToChat}
            onOpenChange={(open, source) => {
              if (open && source === "files") {
                if (filesThread) setArtifactPanel({ ...filesThread, sessionId });
                return;
              }
              if (open && shownTab !== "chat") setTab("chat");
              setArtifactPanel(open ? "chat" : null);
            }}
          >
            <MatterBotWorkspace
              key={JSON.stringify([hostId, botId])}
              panelHidden={fromFiles}
              floatable={shownTab === "computer" && !!threadRef && shellLive && !!sessionId}
              title={shownTab === "files" ? gt`Files` : gt`Computer`}
              onClose={() => setTab("chat")}
              renderPanel={
                shownTab === "computer" && prepared
                  ? (controls, layout) => (
                      <BotComputerChatContext value={shellLive && !paused ? threadRef : null}>
                        <MatterBotComputer
                          key={JSON.stringify([hostId, sessionId, config.baseUrl, bot.id, topic])}
                          prepared={prepared}
                          sessionId={sessionId}
                          layout={layout}
                          controls={controls}
                          config={config}
                          bot={bot}
                          onSettings={() => setTab("settings")}
                        />
                      </BotComputerChatContext>
                    )
                  : shownTab === "files" && threadRef
                    ? (controls) => (
                        <>
                          <div className="flex min-h-11 shrink-0 items-center gap-1 border-b px-3">
                            <h2 className="mr-auto text-sm font-medium">{gt`Files`}</h2>
                            {controls}
                          </div>
                          <MatterBotFiles
                            threadRef={threadRef}
                            botId={bot.id}
                            onReveal={(messageId) => {
                              pendingReveal.current = { ...threadRef, messageId };
                              selectChat(topic);
                            }}
                          />
                        </>
                      )
                    : null
              }
            >
              {threadRef && shellLive ? (
                <MatterBotChat key={scopedThreadKey(threadRef)} threadRef={threadRef}>
                  {shownTab === "chat" &&
                  prepared &&
                  sessionId &&
                  canEdit &&
                  !unavailable &&
                  bot.enabled &&
                  bot.grants.browser &&
                  !paused &&
                  !origin &&
                  !talk?.active &&
                  !signInSite &&
                  !chats.open &&
                  activity !== "needs-you" ? (
                    <MatterBotComputerLink
                      key={owner.generation}
                      threadRef={threadRef}
                      runId={chats.shell?.runtime?.activeRunId ?? null}
                      onOpen={() => setTab("computer")}
                    />
                  ) : null}
                  {shownTab === "chat" &&
                  sessionId &&
                  !paused &&
                  bot.grants.delegate &&
                  bot.grants.messageBots ? (
                    <MatterBotAssignments
                      key={JSON.stringify([sessionId, config.baseUrl, chats.shell?.projectId])}
                      config={config}
                      botId={botId}
                      sessionId={sessionId}
                      threadRef={threadRef}
                      latestRun={chats.shell?.latestRun}
                    />
                  ) : null}
                </MatterBotChat>
              ) : !shellLive || chats.pending ? (
                <div
                  className="grid flex-1 place-items-center"
                  role="status"
                  aria-label={gt`Loading`}
                >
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
                  config={config}
                  bot={paused ? { ...bot, enabled: false } : bot}
                  activity={activity}
                  onPrepared={(threadId) =>
                    query.setData({ owner, bot: { ...bot, mainThreadId: threadId } })
                  }
                />
              )}
            </MatterBotWorkspace>
          </MatterBotArtifacts>
        </ArtifactOwnerContext>
      )}
    </MatterInsetPage>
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

function MatterBotChat({
  threadRef,
  children,
}: {
  threadRef: ScopedThreadRef;
  children: React.ReactNode;
}) {
  const openThreadPage = useOpenThreadPage();
  const openFull = () => openThreadPage(threadRef);
  return (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col" data-matter-bot-chat="">
      {children}
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={threadRef.environmentId}
            threadId={threadRef.threadId}
            routeKind="server"
            embedded={{ hostRef: threadRef, openToolDiff: openFull, runShellCommand: openFull }}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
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
