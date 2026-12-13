import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  matterBotComputerViewerUrl,
  type MatterBotComputerState,
  type MatterBot,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  FullscreenIcon,
  HandIcon,
  MinimizeIcon,
  MoonIcon,
  MonitorIcon,
  MonitorOffIcon,
  MonitorPlayIcon,
  PanelRightIcon,
  PictureInPicture2,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import { requestConfirmDialog } from "../../../confirmDialog";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { matterApiRequest, type MatterApiConfig } from "../../../addons/matterApi";
import { useMatterBotHostIds } from "./matterBotHosts";
import { useStableCallback } from "../../../hooks/useStableCallback";
import { appAtomRegistry } from "../../../rpc/atomRegistry";
import { readEnvironment, useEnvironments } from "../../../state/environments";
import {
  environmentSession,
  readPreparedConnection,
  sessionHasScope,
} from "../../../state/session";
import type { ComputerLayout } from "./MatterBotWorkspace";
import { Empty, EmptyMedia, EmptyHeader, EmptyTitle, EmptyDescription } from "../../ui/empty";
import { setMatterNewBotOpen } from "./matterNewBotStore";
import { MatterComputerDocuments } from "./MatterComputerDocuments";
import { MatterBotAddComputer } from "./MatterBotAddComputer";
import { MatterSegmented } from "../../matter/kit/MatterSegmented";
import { Button } from "../../ui/button";
import { Select, SelectTrigger, SelectValue, SelectPopup, SelectItem } from "../../ui/select";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { Spinner } from "../../ui/spinner";
import {
  matterBotsApi,
  isMatterBotConflict,
  useMatterBotsQuery,
  matterBotErrorMessage,
} from "./matterBotsApi";

type ComputerProps = {
  prepared: PreparedConnection;
  sessionId: string | null;
  layout: ComputerLayout;
  config: MatterApiConfig;
  bot: MatterBot;
  controls?: ReactNode;
  onSettings?: (() => void) | undefined;
};

function currentOwner(prepared: PreparedConnection, sessionId: string | null) {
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

export function MatterBotComputer(props: ComputerProps) {
  const { config, bot, controls, onSettings } = props;
  const gt = useGT();
  const [revision, retry] = useState(0);
  const status = useMatterBotsQuery(
    bot.grants.browser ? JSON.stringify([config.baseUrl, bot.id, revision]) : null,
    (signal) => matterBotsApi.hostStatus(config, signal),
  );
  const botHosts = useMatterBotHostIds();
  const { environments } = useEnvironments();
  const servers = environments.filter(
    (env) =>
      env.serverConfig?.environment.platform.os === "linux" && botHosts.includes(env.environmentId),
  );
  const header = (
    <div className="flex min-h-11 shrink-0 items-center gap-1 border-b px-3">
      <h2 className="mr-auto text-sm font-medium">{gt`Computer`}</h2>
      {controls}
    </div>
  );
  if (!bot.grants.browser)
    return (
      <>
        {header}
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MonitorIcon />
            </EmptyMedia>
            <EmptyTitle>{gt`Give ${{ name: bot.name }} a browser`}</EmptyTitle>
            <EmptyDescription>{gt`Turn on “Use the browser” in Bot Settings to watch, sign in and take control.`}</EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" size="sm" onClick={onSettings}>{gt`Bot Settings`}</Button>
        </Empty>
      </>
    );
  if (status.loading)
    return (
      <>
        {header}
        <div
          className="grid flex-1 place-items-center"
          role="status"
          aria-label={gt`Checking computer…`}
        >
          <Spinner />
        </div>
      </>
    );
  const unsupported = status.data?.desktop === "unsupported" && !status.data.browserOnly;
  if (!status.error && (unsupported || status.data?.desktop === "incomplete")) {
    return (
      <>
        {header}
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{gt`Set up a bot computer`}</EmptyTitle>
            <EmptyDescription>
              {unsupported
                ? gt`Update Matter on this computer or choose a Linux server to run a bot while this computer sleeps.`
                : gt`Browser setup is incomplete on this server. Other bot tools are still available.`}
            </EmptyDescription>
          </EmptyHeader>
          {unsupported ? (
            servers.length ? (
              servers.map((env) => (
                <Button
                  key={env.environmentId}
                  variant="outline"
                  size="sm"
                  onClick={() => setMatterNewBotOpen(true, env.environmentId)}
                >{gt`New bot on ${{ name: env.label }}`}</Button>
              ))
            ) : (
              <>
                <p className="text-sm text-muted-foreground">{gt`Connect a Linux server in Settings, then enable Matter Bots there.`}</p>
                <MatterBotAddComputer />
              </>
            )
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => retry((n) => n + 1)}
            >{gt`Retry`}</Button>
          )}
        </Empty>
      </>
    );
  }
  return <ComputerSession {...props} supportsApps={!!status.data?.desktopApps} />;
}

type Action =
  | { take: boolean }
  | { egress: string | null }
  | { awake: boolean; closeApps?: boolean }
  | { recoverControl: string };
const BACKOFF = [1000, 3000, 9000];

function ComputerSession({
  prepared,
  sessionId,
  layout,
  config,
  bot,
  controls,
  supportsApps,
  onSettings,
}: ComputerProps & { supportsApps: boolean }) {
  const [apps, setApps] = useState(false);
  const gt = useGT();
  const [revision, refresh] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lostUrl, setLostUrl] = useState<string | null>(null);
  const [readyUrl, setReadyUrl] = useState<string | null>(null);
  const attempts = useRef(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [viewport, setViewport] = useState<{ url: string; size: "fit" | "actual" | "pan" }>();
  const path = "/api/mattr/native-bots/" + encodeURIComponent(bot.id) + "/computer";
  const connection = useMatterBotsQuery(
    JSON.stringify([config.baseUrl, path, revision, apps]),
    async (signal) => {
      const assertCurrent = () => {
        signal.throwIfAborted();
        if (!currentOwner(prepared, sessionId))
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
  const canFloat = !!(
    sessionId &&
    bot.enabled &&
    bot.grants.browser &&
    state?.awake === true &&
    url &&
    readyUrl === url &&
    !pending &&
    !lost &&
    !full
  );
  const { floating, dock } = layout;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the workspace outlives the connected viewer, including when the stream drops or changes hands
  useLayoutEffect(() => {
    if (canFloat) return dock;
  }, [canFloat, dock]);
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape and the system window controls can both exit full screen.
  useEffect(() => {
    const sync = () => setFull(!!panel.current && document.fullscreenElement === panel.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleFull = async () => {
    try {
      if (document.fullscreenElement === panel.current) await document.exitFullscreen();
      else await panel.current?.requestFullscreen();
    } catch {
      setError(gt`Could not complete the action.`);
    }
  };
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
      latest.viewers !== state.viewers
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
      currentOwner(prepared, sessionId),
  );
  const change = async (body: Action) => {
    if (active.current?.revision !== revision) return;
    const { signal } = active.current;
    if (!stillCurrent(signal, state)) return;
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
        return;
    }
    if ("recoverControl" in body) {
      const question = gt`Take control on this device? The other device disconnected. Your bot will stay paused until you give control back.`;
      if (!(
        (await requestConfirmDialog(question, { confirmLabel: gt`Take control` })) ??
        window.confirm(question)
      ))
        return;
    }
    if (!stillCurrent(signal, state) || viewer !== frame.current) return;
    setPending(true);
    setError(null);
    try {
      await matterApiRequest(config, path, {
        method: "POST",
        signal,
        body: closeApps ? { awake: false, closeApps: true } : body,
      });
      if (!signal.aborted) reconnect();
    } catch (cause) {
      if (signal.aborted) {
        setPending(false);
        return;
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
  };
  const seat = state?.controller;
  const canSleep = state?.awake && seat === "bot" && !state.site && (state.viewers ?? 0) <= 1;
  const canTake = seat === "bot" && !asleep && !lost && !!url;
  const size = url && viewport?.url === url && !lost && !starting ? viewport.size : undefined;
  const zoomLabel = size === "fit" ? gt`Zoom to 100%` : gt`Zoom to fit`;
  const fullLabel = full ? gt`Exit full screen` : gt`Open full screen`;
  const toggleLayout = () => {
    if (floating) {
      dock();
      return;
    }
    if (
      canFloat &&
      frame.current?.src === url &&
      !document.fullscreenElement &&
      currentOwner(prepared, sessionId)
    )
      layout.float?.();
  };
  const layoutLabel = floating
    ? gt({ context: "return the computer panel to its original position" })`Dock`
    : gt`Float over chat`;
  const label = lost
    ? gt`Computer disconnected`
    : pending || connection.loading || starting
      ? gt`Connecting…`
      : asleep
        ? gt`Computer asleep`
        : seat === "you"
          ? gt`You’re in control`
          : seat === "another-device"
            ? gt`Watching · Another device is in control`
            : gt`${{ name: bot.name }} is in control`;
  return (
    <div ref={panel} className="flex min-h-0 flex-1 flex-col overflow-auto bg-background">
      <div className="sticky top-0 z-10 flex min-h-11 shrink-0 flex-wrap items-center gap-1 border-b bg-background px-3 py-1.5">
        <div
          aria-live="polite"
          className={
            floating
              ? "flex min-w-24 flex-1 items-center text-sm font-medium"
              : "flex min-w-0 grow items-center gap-2 text-sm font-medium"
          }
        >
          {floating ? null : pending || starting ? (
            <Spinner />
          ) : lost ? (
            <MonitorOffIcon className="size-4 text-muted-foreground" />
          ) : (
            <MonitorIcon className="size-4 text-muted-foreground" />
          )}
          <span className="line-clamp-2 wrap-anywhere">{label}</span>
        </div>
        {state && (seat === "you" || canTake) && (
          <Button
            size="sm"
            variant={seat === "you" ? "default" : "outline"}
            disabled={pending || connection.loading}
            onClick={() => void change({ take: seat === "bot" })}
          >
            {seat === "bot" ? gt`Take control` : gt`Give back`}
          </Button>
        )}
        {state?.recoverControl && seat === "another-device" && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending || connection.loading}
            onClick={() => void change({ recoverControl: state.recoverControl! })}
          >{gt`Take control here`}</Button>
        )}
        {canSleep && (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Sleep computer`}
            title={gt`Sleep computer`}
            disabled={pending || connection.loading}
            onClick={() => void change({ awake: false })}
          >
            <MoonIcon />
          </Button>
        )}
        {size && size !== "fit" && (
          <Button
            size="icon-sm"
            variant={size === "pan" ? "secondary" : "ghost-muted"}
            aria-label={gt`Pan`}
            title={gt`Pan`}
            aria-pressed={size === "pan"}
            onClick={() => resize(size === "pan" ? "actual" : "pan")}
          >
            <HandIcon />
          </Button>
        )}
        {size && (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            title={zoomLabel}
            aria-label={zoomLabel}
            onClick={() => resize(size === "fit" ? (seat === "you" ? "actual" : "pan") : "fit")}
          >
            {size === "fit" ? <ZoomInIcon /> : <ZoomOutIcon />}
          </Button>
        )}
        {(full || (!!url && !lost && document.fullscreenEnabled)) && (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            title={fullLabel}
            aria-label={fullLabel}
            onClick={() => void toggleFull()}
          >
            {full ? <MinimizeIcon /> : <FullscreenIcon />}
          </Button>
        )}
        {!full && (
          <div className="ms-auto flex shrink-0 items-center gap-1">
            {(floating || (canFloat && layout.float)) && (
              <SharedTooltipTrigger
                label={layoutLabel}
                render={
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label={layoutLabel}
                    onClick={toggleLayout}
                  />
                }
              >
                {floating ? <PanelRightIcon /> : <PictureInPicture2 />}
              </SharedTooltipTrigger>
            )}
            {controls}
          </div>
        )}
      </div>
      {state && (state.desktopApps || supportsApps) && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-3 py-1.5">
          {state.desktopApps ? (
            <>
              <fieldset className="min-w-0 disabled:opacity-60" disabled={pending}>
                <MatterSegmented<"browser" | "apps">
                  label={gt`Computer view`}
                  value={usingApps ? "apps" : "browser"}
                  onChange={(value) => {
                    if (pending || usingApps === (value === "apps")) return;
                    setApps(value === "apps");
                    reconnect();
                  }}
                  options={[
                    { value: "browser", label: gt`Browser` },
                    { value: "apps", label: gt`Desktop apps` },
                  ]}
                />
              </fieldset>
              <MatterComputerDocuments
                config={config}
                path={path}
                allowUpload={seat !== "another-device"}
              />
              {usingApps ? (
                <span className="text-xs text-muted-foreground">{gt`Save in Documents. Offline apps close after an hour of inactivity.`}</span>
              ) : state.appsOpen ? (
                <span className="text-xs text-muted-foreground">{gt`Apps running`}</span>
              ) : null}
            </>
          ) : onSettings ? (
            <Button
              variant="ghost-muted"
              size="sm"
              onClick={onSettings}
            >{gt`Enable desktop apps in Bot Settings`}</Button>
          ) : null}
        </div>
      )}
      {state?.site && (
        <p
          role="status"
          className="wrap-anywhere border-b bg-muted/40 px-4 py-2 text-sm"
        >{gt`Sign in needed on ${{ site: state.site }}`}</p>
      )}
      {error && (
        <p role="alert" className="wrap-anywhere px-4 pt-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {pending || connection.loading ? (
        <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Connecting…`}>
          <Spinner />
        </div>
      ) : lost ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MonitorOffIcon />
            </EmptyMedia>
            <EmptyTitle>{gt`Computer disconnected`}</EmptyTitle>
            <EmptyDescription>{gt`Reconnect to see what’s running. Any work on the host may still be active.`}</EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" size="sm" onClick={reconnect}>{gt`Reconnect`}</Button>
        </Empty>
      ) : asleep ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <MonitorPlayIcon />
            </EmptyMedia>
            <EmptyTitle>{gt`${{ name: bot.name }}’s computer`}</EmptyTitle>
            <EmptyDescription>
              {state?.mode === "browser"
                ? gt`Open a separate browser for this bot. Matter sets it up on first use.`
                : gt`Wake this computer to watch the bot work or take control. Its browser profile stays on the host.`}
            </EmptyDescription>
          </EmptyHeader>
          <Button
            size="sm"
            onClick={() => void change({ awake: true })}
          >{gt`Wake computer`}</Button>
        </Empty>
      ) : url ? (
        <div
          className={
            floating
              ? "relative flex aspect-video min-h-0 w-full flex-auto bg-muted/30"
              : "relative flex min-h-64 w-full flex-1 bg-muted/30"
          }
        >
          <iframe
            className="w-full flex-1 border-0"
            key={url}
            ref={frame}
            title={gt`${{ name: bot.name }}’s computer`}
            src={url}
            // oxlint-disable-next-line react/iframe-missing-sandbox -- The host serves Matter's viewer modules and receives their socket origin. Remote content is pixels on a canvas.
            sandbox="allow-scripts allow-same-origin allow-forms"
            referrerPolicy="no-referrer"
          />
          {starting && (
            <div
              className="absolute inset-0 grid place-items-center bg-background"
              role="status"
              aria-label={gt`Connecting…`}
            >
              <Spinner />
            </div>
          )}
        </div>
      ) : (
        <div className="grid flex-1 place-items-center" role="status" aria-label={gt`Connecting…`}>
          <Spinner />
        </div>
      )}
      {state && (state.peers.length > 0 || state.egress) && (
        <details className="border-t px-4 py-3 text-muted-foreground text-xs">
          <summary className="w-fit cursor-pointer">
            {gt`Route traffic through`} ·{" "}
            {state.peers.find((p) => p.environmentId === state.egress)?.label ??
              (state.egress ? gt`Unavailable machine` : gt`Bot host`)}
          </summary>
          <div className="pt-2">
            {state.appsOpen && (
              <p className="mb-2">{gt`Put the computer to sleep before changing the browser route.`}</p>
            )}
            <Select
              value={state.egress ?? ""}
              disabled={pending || state.controller === "another-device" || state.appsOpen}
              onValueChange={(value) => void change({ egress: value || null })}
            >
              <SelectTrigger size="sm" aria-label={gt`Route traffic through`}>
                <SelectValue>
                  {state.egress
                    ? (state.peers.find((p) => p.environmentId === state.egress)?.label ??
                      gt`Unavailable machine`)
                    : gt`Bot host`}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="">{gt`Bot host`}</SelectItem>
                {state.peers.map((p) => (
                  <SelectItem key={p.environmentId} value={p.environmentId}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        </details>
      )}
    </div>
  );
}
