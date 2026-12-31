import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { AuthOrchestrationOperateScope, AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import {
  matterBotComputerViewerUrl,
  type MatterBotComputerState,
  type MatterBot,
} from "@t3tools/contracts/matterNativeBots";
import { useGT } from "gt-react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";

import { requestConfirmDialog } from "../../../../confirmDialog";
import { matterApiRequest, type MatterApiConfig } from "../../../../addons/matterApi";
import { useStableCallback } from "../../../../hooks/useStableCallback";
import { appAtomRegistry } from "../../../../rpc/atomRegistry";
import { readEnvironment } from "../../../../state/environments";
import {
  environmentSession,
  readPreparedConnection,
  sessionHasScope,
} from "../../../../state/session";
import { isMatterBotConflict, matterBotErrorMessage, useMatterBotsQuery } from "../matterBotsApi";

export function currentComputerOwner(prepared: PreparedConnection, sessionId: string | null) {
  const id = prepared.environmentId;
  const session = appAtomRegistry.get(environmentSession.sessionStateAtom(id));
  return (
    readPreparedConnection(id) === prepared &&
    readEnvironment(id)?.connection.phase === "connected" &&
    session._tag === "Success" &&
    (session.value.sessionId ?? null) === sessionId &&
    sessionHasScope(session, AuthOrchestrationReadScope) &&
    sessionHasScope(session, AuthOrchestrationOperateScope)
  );
}

export type ComputerAction =
  | { take: boolean }
  | { egress: string | null }
  | { awake: boolean; closeApps?: boolean }
  | { recoverControl: string };
const BACKOFF = [1000, 3000, 9000];

export type ComputerSessionProps = {
  prepared: PreparedConnection;
  sessionId: string | null;
  config: MatterApiConfig;
  bot: MatterBot;
};

/**
 * The viewer connection shared by the Computer panel and the stage: one stream ticket per viewer,
 * lease checks before every change, and reconnects that never replay input.
 */
export function useMatterBotComputerSession({
  prepared,
  sessionId,
  config,
  bot,
}: ComputerSessionProps) {
  const [apps, setApps] = useState(false);
  const gt = useGT();
  const [revision, refresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lostUrl, setLostUrl] = useState<string | null>(null);
  const [readyUrl, setReadyUrl] = useState<string | null>(null);
  const attempts = useRef(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const [viewport, setViewport] = useState<{ url: string; size: "fit" | "actual" | "pan" }>();
  const path = "/api/mattr/native-bots/" + encodeURIComponent(bot.id) + "/computer";
  const connection = useMatterBotsQuery(
    JSON.stringify([config.baseUrl, path, revision, apps]),
    async (signal) => {
      const assertCurrent = () => {
        signal.throwIfAborted();
        if (!currentComputerOwner(prepared, sessionId))
          throw new DOMException("Session changed", "AbortError");
      };
      assertCurrent();
      const state = await matterApiRequest<MatterBotComputerState>(config, path, { signal });
      assertCurrent();
      if (state.awake === false) return { state, url: null };
      const { ticket } = await matterApiRequest<{ ticket: string }>(
        config,
        "/api/auth/websocket-ticket/media",
        { method: "POST", signal },
      );
      assertCurrent();
      return {
        state,
        url: matterBotComputerViewerUrl(
          config.baseUrl,
          bot.id,
          ticket,
          state.controller === "you",
          gt`Keyboard`,
          gt`Return`,
          undefined,
          {
            back: gt`Back`,
            forward: gt`Forward`,
            reload: gt`Reload`,
            site: gt`Web address`,
            tabs: gt`Tabs`,
            mainChat: gt`Main`,
            topic: gt`Chat`,
            new: gt`New tab`,
            close: gt`Close tab`,
            problem: gt`Could not complete the action.`,
            viewportOrigin: window.location.origin,
          },
          apps && state.desktopApps === true,
        ),
      };
    },
  );
  const state = connection.data?.state;
  const asleep = state?.awake === false;
  const usingApps = apps && state?.desktopApps === true;
  const url = connection.loading || connection.error ? null : connection.data?.url;
  const lost = !connection.loading && Boolean(connection.error || (url && lostUrl === url));
  const starting = Boolean(url && state?.mode && readyUrl !== url && !lost);
  const reconnect = () => {
    attempts.current = 0;
    setLostUrl(null);
    setError(null);
    refresh((n) => n + 1);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The remote viewer reports the actual stream state separately from iframe load.
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      const viewer = frame.current;
      if (
        !viewer ||
        event.source !== viewer.contentWindow ||
        event.origin !== new URL(viewer.src).origin
      )
        return;
      if (event.data === "matter-computer-disconnected") setLostUrl(viewer.src);
      if (event.data === "matter-computer-viewport") setViewport({ url: viewer.src, size: "fit" });
      if (event.data === "matter-computer-connected") {
        attempts.current = 0;
        setReadyUrl(viewer.src);
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, []);
  const resize = (size: "fit" | "actual" | "pan") => {
    const viewer = frame.current;
    if (!viewer || viewer.src !== url) return;
    viewer.contentWindow?.postMessage("matter-computer-" + size, new URL(viewer.src).origin);
    setViewport({ url: viewer.src, size });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A stream ticket can only be used once. Refresh the viewer without replaying input.
  useEffect(() => {
    if (!lost || pending) return;
    const delay = BACKOFF[attempts.current];
    const retry = () => {
      if (document.hidden) return;
      attempts.current += 1;
      refresh((n) => n + 1);
    };
    const timer = delay !== undefined ? setTimeout(retry, delay) : undefined;
    const resume = () => {
      attempts.current = 0;
      retry();
    };
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [lost, pending]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Missing viewer scripts can fail before the socket emits an event.
  useEffect(() => {
    if (!starting || !url) return;
    const timer = setTimeout(() => setLostUrl(url), 40_000);
    return () => clearTimeout(timer);
  }, [starting, url]);
  const checkOwner = useEffectEvent(async (signal: AbortSignal, generation: number) => {
    if (
      !state ||
      !connection.data ||
      generation !== revision ||
      lost ||
      connection.loading ||
      document.hidden
    )
      return;
    const latest = await matterApiRequest<MatterBotComputerState>(config, path, { signal }).catch(
      () => null,
    );
    if (signal.aborted || !latest) return;
    if (
      latest.controller !== state.controller ||
      latest.egress !== state.egress ||
      latest.desktopApps !== state.desktopApps ||
      latest.awake !== state.awake
    )
      reconnect();
    else if (
      latest.appsOpen !== state.appsOpen ||
      latest.site !== state.site ||
      latest.recoverControl !== state.recoverControl ||
      latest.viewers !== state.viewers ||
      latest.host !== state.host ||
      latest.sleepReason !== state.sleepReason
    ) {
      connection.setData({ ...connection.data, state: latest });
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A second device can wake the computer or change ownership.
  useEffect(() => {
    if (pending) return;
    const controller = new AbortController();
    let refreshing = false;
    const check = () => {
      if (refreshing) return;
      refreshing = true;
      void checkOwner(controller.signal, revision).finally(() => {
        refreshing = false;
      });
    };
    const timer = setInterval(check, asleep ? 12_000 : 5000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", check);
    };
  }, [revision, pending, asleep]);
  const active = useRef<{ signal: AbortSignal; revision: number } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expire in-flight requests and confirmations with the viewer that issued them
  useLayoutEffect(() => {
    const controller = new AbortController();
    active.current = { signal: controller.signal, revision };
    return () => controller.abort();
  }, [revision]);
  const stillCurrent = useStableCallback(
    (signal: AbortSignal, expected: typeof state) =>
      !signal.aborted &&
      !pending &&
      !connection.loading &&
      state === expected &&
      currentComputerOwner(prepared, sessionId),
  );
  /** Resolves true once the host accepted the change. */
  const change = async (body: ComputerAction) => {
    if (active.current?.revision !== revision) return false;
    const { signal } = active.current;
    if (!stillCurrent(signal, state)) return false;
    const viewer = frame.current;
    const closeApps = "awake" in body && !body.awake && (state?.appsOpen || usingApps);
    if (closeApps) {
      const question = gt`Sleep this computer? All apps will close. Only files saved in Documents will be kept.`;
      if (!(
        (await requestConfirmDialog(question, {
          confirmLabel: gt`Sleep computer`,
          variant: "destructive",
        })) ?? window.confirm(question)
      ))
        return false;
    }
    if ("recoverControl" in body) {
      const question = gt`Take control on this device? The other device disconnected. Your bot will stay paused until you give control back.`;
      if (!(
        (await requestConfirmDialog(question, { confirmLabel: gt`Take control` })) ??
        window.confirm(question)
      ))
        return false;
    }
    if (!stillCurrent(signal, state) || viewer !== frame.current) return false;
    setPending(true);
    setError(null);
    let done = false;
    try {
      await matterApiRequest(config, path, {
        method: "POST",
        signal,
        body: closeApps ? { awake: false, closeApps: true } : body,
      });
      done = !signal.aborted;
      if (done) reconnect();
    } catch (cause) {
      if (signal.aborted) {
        setPending(false);
        return false;
      }
      setError(
        isMatterBotConflict(cause)
          ? gt`Control changed on another device. Check who’s connected and try again.`
          : "awake" in body && body.awake
            ? gt`The computer didn’t start. Check the host and try again.`
            : matterBotErrorMessage(cause),
      );
      refresh((n) => n + 1);
    }
    setPending(false);
    return done;
  };
  const seat = state?.controller;
  const canSleep = state?.awake && seat === "bot" && !state.site && (state.viewers ?? 0) <= 1;
  const canTake = seat === "bot" && !asleep && !lost && !!url;
  const size = url && viewport?.url === url && !lost && !starting ? viewport.size : undefined;
  return {
    path,
    state,
    seat,
    asleep,
    apps,
    setApps,
    usingApps,
    url,
    lost,
    starting,
    ready: !!url && readyUrl === url,
    loading: connection.loading,
    pending,
    error,
    setError,
    frame,
    size,
    resize,
    reconnect,
    change,
    canSleep,
    canTake,
  };
}
export type MatterBotComputerSession = ReturnType<typeof useMatterBotComputerSession>;
