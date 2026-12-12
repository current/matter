import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  MatterBotComputerState,
  matterBotMainThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useParams, useSearch } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { createContext, useContext, useLayoutEffect, useRef, useState } from "react";

import {
  matterApiConfigFor,
  matterApiRequest,
  type MatterApiConfig,
} from "../../../addons/matterApi";
import {
  readThreadShell,
  useQuietThreadShell,
  useThreadError,
  useThreadStatus,
} from "../../../state/entities";
import {
  readEnvironment,
  useEnvironment,
  usePrimaryEnvironmentId,
} from "../../../state/environments";
import {
  readEnvironmentScope,
  readPreparedConnection,
  useEnvironmentScope,
  useEnvironmentSessionId,
  usePreparedConnection,
} from "../../../state/session";
import { botDocumentThread, ownsBotDocuments } from "./matterBotDocuments.logic";
import { matterBotsApi, useMatterBotsQuery, useMatterBotsRevision } from "./matterBotsApi";

const decodeComputer = Schema.decodeUnknownSync(MatterBotComputerState);

export const BotComputerChatContext = createContext<ScopedThreadRef | null>(null);

export function useBotDocuments(
  panel: ScopedThreadRef | { config: MatterApiConfig; path: string },
) {
  const { botId } = useParams({ from: "/_chat/bots/matter/$botId" });
  const search = useSearch({ from: "/_chat/bots/matter/$botId" });
  const primary = usePrimaryEnvironmentId();
  const environmentId = search.invalidHost ? null : (search.environmentId ?? primary);
  const host = useEnvironment(environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const config =
    prepared && prepared.environmentId === environmentId && prepared.httpBaseUrl.trim()
      ? matterApiConfigFor(prepared)
      : null;
  const sessionId = useEnvironmentSessionId(environmentId);
  const canRead = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const main = environmentId ? { environmentId, threadId: matterBotMainThreadId(botId) } : null;
  const computerChat = useContext(BotComputerChatContext);
  const fromFiles = "threadId" in panel;
  const thread = botDocumentThread(main, search.topic, fromFiles ? panel : computerChat);
  const mainShell = useQuietThreadShell(main);
  const shell = useQuietThreadShell(thread);
  const status = useThreadStatus(thread);
  const error = useThreadError(thread);
  const revision = useMatterBotsRevision();
  const [attempt, retry] = useState(0);
  const path = "/api/mattr/native-bots/" + encodeURIComponent(botId) + "/computer";
  const ready =
    (fromFiles || (panel.config === config && panel.path === path + "/documents")) &&
    thread &&
    mainShell &&
    canRead &&
    canOperate &&
    sessionId &&
    shell &&
    !shell.archivedAt &&
    status === "live" &&
    !error &&
    host?.connection.phase === "connected" &&
    host.serverConfig?.environment.platform.os === "linux";
  const access = useMatterBotsQuery(
    ready && config
      ? JSON.stringify([
          environmentId,
          config.baseUrl,
          botId,
          thread.threadId,
          shell.projectId,
          sessionId,
          revision,
          fromFiles,
          attempt,
        ])
      : null,
    async (signal) => {
      if (!config) return null;
      const bot = await matterBotsApi.get(config, botId, signal);
      if (!thread || !ownsBotDocuments(bot, botId, thread, shell, mainShell)) return null;
      if (fromFiles) {
        const state = decodeComputer(await matterApiRequest(config, path, { signal }));
        if (state.mode !== "desktop" || !state.desktopApps) return null;
        return { bot, busy: state.controller === "another-device" };
      }
      return { bot, busy: false };
    },
  );
  const available =
    ready &&
    !access.loading &&
    !access.error &&
    access.data &&
    ownsBotDocuments(access.data.bot, botId, thread, shell, mainShell)
      ? access.data
      : null;
  const active = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel pending document reads when the view, connection or grant changes
  useLayoutEffect(() => {
    if (!available || !prepared) return;
    const owner = new AbortController();
    active.current = owner;
    return () => owner.abort();
  }, [available, prepared]);
  if (!available || !thread || !main || !config || !shell || !host) return null;

  const begin = () => {
    return AbortSignal.any([
      active.current?.signal ?? AbortSignal.abort(),
      AbortSignal.timeout(60_000),
    ]);
  };
  const validate = async (signal: AbortSignal, needsFilesystem = false) => {
    const bot = await matterBotsApi.get(config, botId, signal);
    signal.throwIfAborted();
    const current = readThreadShell(thread);
    const id = thread.environmentId;
    return (
      current?.projectId === shell.projectId &&
      ownsBotDocuments(bot, botId, thread, current, readThreadShell(main)) &&
      readPreparedConnection(id) === prepared &&
      readEnvironment(id)?.connection.phase === "connected" &&
      readEnvironmentScope(id, AuthOrchestrationReadScope) &&
      readEnvironmentScope(id, AuthOrchestrationOperateScope) &&
      (!needsFilesystem || readEnvironmentScope(id, AuthFilesystemReadScope))
    );
  };
  return {
    config,
    thread,
    path,
    begin,
    validate,
    busy: available.busy,
    refresh: () => retry((n) => n + 1),
    name: available.bot.name,
    host: host.label,
  };
}

export type BotDocuments = NonNullable<ReturnType<typeof useBotDocuments>>;
