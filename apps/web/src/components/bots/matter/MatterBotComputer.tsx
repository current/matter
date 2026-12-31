import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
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
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MatterApiConfig } from "../../../addons/matterApi";
import { useMatterBotHostIds } from "./matterBotHosts";
import { useEnvironments } from "../../../state/environments";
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
import { matterBotsApi, useMatterBotsQuery } from "./matterBotsApi";
import {
  currentComputerOwner,
  useMatterBotComputerSession,
} from "./stage/useMatterBotComputerSession";

type ComputerProps = {
  prepared: PreparedConnection;
  sessionId: string | null;
  layout: ComputerLayout;
  config: MatterApiConfig;
  bot: MatterBot;
  controls?: ReactNode;
  onSettings?: (() => void) | undefined;
  /** Draws the connected computer instead of the panel's own view (the stage uses this). */
  renderSession?: ((supportsApps: boolean) => ReactNode) | undefined;
};

export function MatterBotComputer(props: ComputerProps) {
  const { config, bot, controls, onSettings, renderSession } = props;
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
  const header = renderSession ? null : (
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
                ? gt`Update Matter on this machine or choose a Linux server to run a bot while this machine sleeps.`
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
  if (renderSession) return renderSession(!!status.data?.desktopApps);
  return <ComputerSession {...props} supportsApps={!!status.data?.desktopApps} />;
}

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
  const gt = useGT();
  const panel = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const {
    path,
    state,
    asleep,
    setApps,
    usingApps,
    url,
    lost,
    starting,
    loading,
    pending,
    error,
    setError,
    frame,
    size,
    resize,
    reconnect,
    change,
    seat,
    canSleep,
    canTake,
    ready,
  } = useMatterBotComputerSession({ prepared, sessionId, config, bot });
  const canFloat = !!(
    sessionId &&
    bot.enabled &&
    bot.grants.browser &&
    state?.awake === true &&
    ready &&
    !pending &&
    !lost &&
    !full
  );
  const { floating, dock } = layout;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the workspace outlives the connected viewer, including when the stream drops or changes hands
  useLayoutEffect(() => {
    if (canFloat) return dock;
  }, [canFloat, dock]);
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
      currentComputerOwner(prepared, sessionId)
    )
      layout.float?.();
  };
  const layoutLabel = floating
    ? gt({ context: "return the computer panel to its original position" })`Dock`
    : gt`Float over chat`;
  const label = lost
    ? gt`Computer disconnected`
    : pending || loading || starting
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
            disabled={pending || loading}
            onClick={() => void change({ take: seat === "bot" })}
          >
            {seat === "bot" ? gt`Take control` : gt`Give back`}
          </Button>
        )}
        {state?.recoverControl && seat === "another-device" && (
          <Button
            size="sm"
            variant="outline"
            disabled={pending || loading}
            onClick={() => void change({ recoverControl: state.recoverControl! })}
          >{gt`Take control here`}</Button>
        )}
        {canSleep && (
          <Button
            size="icon-sm"
            variant="ghost-muted"
            aria-label={gt`Sleep computer`}
            title={gt`Sleep computer`}
            disabled={pending || loading}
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
      {state && (state.desktopApps || state.documents || supportsApps) && (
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
                apps
              />
              {usingApps ? (
                <span className="text-xs text-muted-foreground">{gt`Save in Documents. Offline apps close after an hour of inactivity.`}</span>
              ) : state.appsOpen ? (
                <span className="text-xs text-muted-foreground">{gt`Apps running`}</span>
              ) : null}
            </>
          ) : (
            <>
              {supportsApps && onSettings ? (
                <Button
                  variant="ghost-muted"
                  size="sm"
                  onClick={onSettings}
                >{gt`Enable desktop apps in Bot Settings`}</Button>
              ) : null}
              {state.documents ? (
                <MatterComputerDocuments
                  config={config}
                  path={path}
                  allowUpload={seat !== "another-device"}
                  apps={false}
                />
              ) : null}
            </>
          )}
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
      {pending || loading ? (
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
