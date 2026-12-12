/* oxlint-disable shadcn/no-unknown-classes -- the `mk-*` classes come from the fork stylesheet matter/kit.css, which loads outside Tailwind. */
import { matterBotAvatarState } from "@t3tools/client-runtime/matter/bot-avatar";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type EnvironmentId,
  type MatterBotActivity,
  type MatterBotWithActivity,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages, type Msg } from "gt-react";
import { useEffect, useLayoutEffect, useState } from "react";

import { useMatterApiConfig } from "../../../addons/matterApi";
import { useIsAddonEnabled } from "../../../addons/useAddonRegistry";
import { ComposerHandleContext } from "../../../composerHandleContext";
import { useQuietThreadShell } from "../../../state/entities";
import { useEnvironment, usePrimaryEnvironmentId } from "../../../state/environments";
import { useEnvironmentScope } from "../../../state/session";
import { useEnvironmentShellHasSnapshot } from "../../../state/shell";
import ChatView from "../../ChatView";
import { BackgroundThreadContext } from "../../chat/backgroundThread";
import { MatterInsetPage } from "../../MatterInsetPage";
import { MatterContentUnavailableGlyph } from "../../matter/nativeMac/MatterContentUnavailableGlyph";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../ui/empty";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../../ui/select";
import { Spinner } from "../../ui/spinner";
import { WorkspaceBreadcrumbText } from "../../WorkspaceBreadcrumb";
import { useOpenThreadPage } from "../../workflows/WorkflowThreadPane";
import { findBot, retainBotsSync, useBotsState } from "../botsStore";
import { MatterBotArtifacts, MatterBotArtifactsButton } from "./MatterBotArtifacts";
import { ArtifactOwnerContext } from "./MatterArtifactRoutine";
import { MatterBotAvatar } from "./MatterBotAvatar";
import { matterBotIdentityFace } from "./MatterBotIdentityAvatar";
import { MatterBotComputer } from "./MatterBotComputer";
import { MatterBotWorkspace } from "./MatterBotWorkspace";
import { MatterBotFiles } from "./MatterBotFiles";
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
}: {
  botId: string;
  environmentId: EnvironmentId | null;
  tab: MatterBotTab;
  memoryFile?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const primaryId = usePrimaryEnvironmentId();
  const hostId = environmentId ?? primaryId;
  const host = useEnvironment(hostId);
  const config = useMatterApiConfig(hostId);
  const [artifactsOpen, setArtifactsOpen] = useState(false);
  const canRead = useEnvironmentScope(hostId, AuthOrchestrationReadScope);
  const canEdit = useEnvironmentScope(hostId, AuthOrchestrationOperateScope);
  const revision = useMatterBotsRevision();
  const connected = host?.connection.phase === "connected" && config !== null;
  const query = useMatterBotsQuery(
    config && hostId && connected ? `${hostId}:${botId}:${revision}` : null,
    () => matterBotsApi.get(config!, botId),
  );
  const live = useLiveBot(hostId === primaryId ? config : null, botId);
  const bot = query.data;
  const mainThreadId = live?.mainThreadId ?? bot?.mainThreadId ?? null;
  const mainShell = useQuietThreadShell(
    hostId && mainThreadId ? { environmentId: hostId, threadId: mainThreadId } : null,
  );
  const signInSite = live ? live.signInSite : bot?.signInSite;
  const unavailable = !connected || !!query.error;
  const paused = bot?.enabled === false || live?.activity === "offline";
  const activity =
    unavailable || paused
      ? "offline"
      : signInSite || live?.activity === "needs-you"
        ? "needs-you"
        : botChatActivity(mainShell, live?.activity ?? bot?.activity ?? "idle");
  const modelLabel = useMatterBotModelLabel(hostId, bot);
  const emailOn = useIsAddonEnabled("matter-email");
  // Calls run on the primary environment's server, so only its bots have them.
  const showCalls = useIsAddonEnabled("matter-phone") && hostId === primaryId;
  const visibleTabs = TABS.filter(
    (entry) =>
      (bot || entry.id === "chat" || entry.id === "overview" || entry.id === "health") &&
      (entry.id !== "computer" || (bot?.enabled && canEdit)) &&
      (entry.id !== "files" || (canRead && !!mainThreadId)) &&
      (entry.id !== "email" || emailOn) &&
      (entry.id !== "calls" || showCalls),
  );
  const shownTab =
    (tab === "computer" && (!bot?.enabled || !canEdit)) ||
    (tab === "files" && (!mainThreadId || !canRead)) ||
    (tab === "email" && !emailOn) ||
    (tab === "calls" && !showCalls)
      ? "chat"
      : tab;
  const chatReady = !!mainShell && (!bot?.projectId || bot.projectId === mainShell.projectId);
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

  const setTab = (next: MatterBotTab) =>
    void navigate({
      to: "/bots/matter/$botId",
      params: { botId },
      search: {
        ...(environmentId ? { environmentId } : {}),
        ...(next === "chat" ? {} : { tab: next }),
      },
      replace: true,
    });

  const name = bot?.name ?? gt`Bot`;
  const talk = useMatterBotTalk(config, bot ?? null, hostId, mainThreadId, () => setTab("chat"));
  const breadcrumb = (
    <div className="flex min-w-0 items-center gap-2" data-matter-bot-header="">
      {bot ? (
        <MatterBotAvatar avatar={bot.avatar} identity={bot.id} activity={activity} size={22} />
      ) : null}
      <WorkspaceBreadcrumbText className="max-w-[min(11rem,55%)] shrink-0 font-medium" title={name}>
        {name}
      </WorkspaceBreadcrumbText>
      {bot ? (
        <>
          <span className="min-w-0 truncate text-muted-foreground text-xs" data-matter-bot-meta="">
            {[`@${bot.handle}`, host?.label, modelLabel].filter(Boolean).join(" · ")}
          </span>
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
        className="mk-seg @max-[71rem]/bot-toolbar:hidden!"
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
      <div data-matter-bot-tab-picker="" className="@max-[71rem]/bot-toolbar:block!">
        <Select
          value={shownTab}
          onValueChange={(value) => {
            if (value) setTab(value);
          }}
          items={visibleTabs.map((t) => ({ value: t.id, label: m(t.label) }))}
        >
          <SelectTrigger size="sm" aria-label={gt`Bot view`}>
            <SelectValue />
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
        <MatterBotArtifactsButton open={artifactsOpen} onOpenChange={setArtifactsOpen} />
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
          bot={bot && !unavailable ? { ...bot, enabled: !paused, mainThreadId, activity } : null}
          signInSite={signInSite}
          error={query.loading ? null : query.error}
          shell={mainShell}
          onTab={setTab}
        />
      ) : shownTab === "health" ? (
        <MatterBotFleetHealth />
      ) : !config || !hostId || (!bot && !connected) ? (
        <BotPageMessage
          title={
            host && host.connection.phase !== "connecting" && !connected
              ? gt`Disconnected`
              : gt`Connecting…`
          }
          description={host?.label ?? ""}
        />
      ) : query.error && !bot ? (
        <BotPageMessage
          warning
          title={gt`This bot isn't available`}
          description={matterBotErrorMessage(query.error)}
        />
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
        <MatterBotSettings config={config} environmentId={hostId} bot={bot} />
      ) : (
        <MatterBotWorkspace
          key={JSON.stringify([hostId, botId])}
          title={shownTab === "files" ? gt`Files` : gt`Computer`}
          onClose={() => setTab("chat")}
          renderPanel={
            shownTab === "computer"
              ? (controls) => (
                  <MatterBotComputer
                    controls={controls}
                    config={config}
                    bot={bot}
                    onSettings={() => setTab("settings")}
                  />
                )
              : shownTab === "files" && mainThreadId
                ? (controls) => (
                    <>
                      <div className="flex min-h-11 shrink-0 items-center gap-1 border-b px-3">
                        <h2 className="mr-auto text-sm font-medium">{gt`Files`}</h2>
                        {controls}
                      </div>
                      <MatterBotFiles
                        threadRef={{ environmentId: hostId, threadId: mainThreadId }}
                      />
                    </>
                  )
                : null
          }
        >
          <ArtifactOwnerContext
            value={
              mainThreadId && canEdit && !paused && !unavailable && bot
                ? {
                    threadRef: { environmentId: hostId, threadId: mainThreadId },
                    projectId:
                      mainShell && (!bot.projectId || bot.projectId === mainShell.projectId)
                        ? mainShell.projectId
                        : null,
                    returnToChat: () => setArtifactsOpen(false),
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
              latestRun={mainShell?.latestRun}
              open={shownTab === "chat" && artifactsOpen && canRead}
              onOpenChange={(open) => {
                if (open && shownTab !== "chat") setTab("chat");
                setArtifactsOpen(open);
              }}
            >
              {mainThreadId ? (
                <MatterBotChat threadRef={{ environmentId: hostId, threadId: mainThreadId }} />
              ) : (
                <MatterBotFirstMessage
                  config={config}
                  bot={bot}
                  activity={activity}
                  onPrepared={(threadId) => query.setData({ ...bot, mainThreadId: threadId })}
                />
              )}
            </MatterBotArtifacts>
          </ArtifactOwnerContext>
        </MatterBotWorkspace>
      )}
    </MatterInsetPage>
  );
}

/** The live face and main thread from the Bots stream, which the Crew list also reads. */
function useLiveBot(config: ReturnType<typeof useMatterApiConfig>, botId: string) {
  const state = useBotsState();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the Bots event stream open while the page shows, so its state follows the bot's runs
  useEffect(() => {
    if (config === null) return;
    return retainBotsSync(config);
  }, [config]);
  const identity = config ? findBot(state, "matter", botId) : undefined;
  if (!identity || state.error) return null;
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

function MatterBotChat({ threadRef }: { threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const openThreadPage = useOpenThreadPage();
  const shell = useQuietThreadShell(threadRef);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(threadRef.environmentId);
  const openFull = () => openThreadPage(threadRef);
  if (shell === null) {
    return snapshotLoaded ? (
      <BotPageMessage warning title={gt`This bot's chat is no longer there.`} />
    ) : (
      <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Loading`}>
        <Spinner />
      </div>
    );
  }
  return (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col" data-matter-bot-chat="">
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
}: {
  title: string;
  description?: string;
  warning?: boolean;
}) {
  return (
    <Empty className="flex-1" data-matter-content-unavailable={warning ? "warning" : ""}>
      <EmptyHeader>
        {warning ? <MatterContentUnavailableGlyph kind="warning" /> : null}
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
    </Empty>
  );
}
