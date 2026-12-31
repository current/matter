/* oxlint-disable shadcn/no-unknown-classes -- the `mbs-*` and `mk-*` classes come from the fork stylesheets matter/bot-stage.css and matter/kit.css, which load outside Tailwind. */
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { MatterBot } from "@t3tools/contracts/matterNativeBots";
import { useGT } from "gt-react";
import {
  FullscreenIcon,
  GlobeIcon,
  HandIcon,
  KeyRoundIcon,
  MinimizeIcon,
  MonitorIcon,
  MonitorOffIcon,
  MoonIcon,
  MousePointerClickIcon,
  TriangleAlertIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";

import type { MatterApiConfig } from "../../../../addons/matterApi";
import { MatterSegmented } from "../../../matter/kit/MatterSegmented";
import { Button } from "../../../ui/button";
import { Input } from "../../../ui/input";
import { Spinner } from "../../../ui/spinner";
import { MatterBotComputer } from "../MatterBotComputer";
import { MatterComputerDocuments } from "../MatterComputerDocuments";
import type { ComputerLayout } from "../MatterBotWorkspace";
import { stageSleepReason, type StageSleepReason } from "./matterBotStage.logic";
import { matterBotStageApi, usePoll } from "./matterBotStageData";
import { useMatterBotComputerSession } from "./useMatterBotComputerSession";

const STAGE_LAYOUT: ComputerLayout = {
  floating: false,
  float: null,
  dock: () => {},
  covers: false,
  showChat: () => {},
};
const TAKE_OVER_WINDOW_MS = 30_000;

export type MatterBotTakeOverRequest = { readonly requestedAt: number };
// Module-wide so a stage that remounts with the same request never takes control again.
const usedTakeOvers = new WeakSet<MatterBotTakeOverRequest>();

/** @public One click's request to take control in the stage. Expires unused after 30 seconds. */
export function requestMatterBotTakeOver(): MatterBotTakeOverRequest {
  return Object.freeze({ requestedAt: Date.now() });
}

export type MatterBotStageComputerProps = {
  prepared: PreparedConnection;
  sessionId: string | null;
  config: MatterApiConfig;
  bot: MatterBot;
  /** From `requestMatterBotTakeOver()` on a "Take over" click: taken once, never on a remount. */
  takeOverRequest?: MatterBotTakeOverRequest | undefined;
  /** Shown as "Give back with a note…". The stage gives control back first, then hands over the note. */
  onGiveBackWithNote?: ((note: string) => void) | undefined;
  /** The bot reached its daily turn cap: the sleep splash says so. */
  capped?: boolean | undefined;
  onSettings?: (() => void) | undefined;
  /** Resumes a paused bot from its sleep splash. Leave out when this viewer may not resume it. */
  onResume?: (() => void) | undefined;
};

/**
 * Stage → Computer: live view, control pill and ring, click-to-take, Give back (with a note), sleep splash.
 * Usage: `<MatterBotStageComputer prepared sessionId config bot takeOverRequest={token} onGiveBackWithNote={send} />`,
 * with `token = requestMatterBotTakeOver()` made in the card's click handler.
 * Shares the Computer panel's session (`useMatterBotComputerSession`): same leases, holds and reconnects.
 */
export function MatterBotStageComputer(props: MatterBotStageComputerProps) {
  return (
    <MatterBotComputer
      prepared={props.prepared}
      sessionId={props.sessionId}
      config={props.config}
      bot={props.bot}
      layout={STAGE_LAYOUT}
      onSettings={props.onSettings}
      renderSession={() => <StageSession {...props} />}
    />
  );
}

function StageSession({
  prepared,
  sessionId,
  config,
  bot,
  takeOverRequest,
  onGiveBackWithNote,
  capped = false,
  onResume,
}: MatterBotStageComputerProps) {
  const gt = useGT();
  const session = useMatterBotComputerSession({ prepared, sessionId, config, bot });
  const { state, seat, url, lost, starting, pending, loading, frame, size, change } = session;
  const root = useRef<HTMLDivElement>(null);
  const [full, setFull] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");
  const focusPending = useRef(false);
  // A note belongs to one turn at the controls: losing control drops it.
  if (seat !== "you" && (noteOpen || note)) {
    setNoteOpen(false);
    setNote("");
  }

  const canTakeNow = session.canTake && !pending && !loading && !starting;
  const takeOver = useEffectEvent(
    (request: MatterBotTakeOverRequest, holder: typeof seat, ready: boolean) => {
      if (usedTakeOvers.has(request)) return;
      if (Date.now() - request.requestedAt > TAKE_OVER_WINDOW_MS || holder === "another-device") {
        usedTakeOvers.add(request);
        return;
      }
      if (holder !== "you" && !ready) return;
      usedTakeOvers.add(request);
      focusPending.current = true;
      if (holder !== "you") void change({ take: true });
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a sign-in card asks once; the take waits for the viewer that holds the lease
  useEffect(() => {
    if (takeOverRequest !== undefined) takeOver(takeOverRequest, seat, canTakeNow);
  }, [takeOverRequest, seat, canTakeNow]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keyboard focus moves into the remote view once the controlling stream connects
  useEffect(() => {
    if (!focusPending.current || seat !== "you" || !session.ready) return;
    focusPending.current = false;
    frame.current?.focus();
  }, [seat, session.ready, frame]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape and the system window controls can both exit full screen.
  useEffect(() => {
    const sync = () => setFull(!!root.current && document.fullscreenElement === root.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  const giveBack = async () => {
    const text = note.trim();
    const done = await change({ take: false });
    if (!done) return;
    setNoteOpen(false);
    setNote("");
    root.current?.focus();
    if (text && onGiveBackWithNote) onGiveBackWithNote(text);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Only Escape on the stage itself: a menu or field inside it keeps its own Escape.
    if (event.key !== "Escape" || event.target !== event.currentTarget) return;
    if (event.defaultPrevented || seat !== "you" || noteOpen) return;
    event.preventDefault();
    void giveBack();
  };
  const toggleFull = async () => {
    try {
      if (document.fullscreenElement === root.current) await document.exitFullscreen();
      else await root.current?.requestFullscreen();
    } catch {
      session.setError(gt`Could not complete the action.`);
    }
  };

  const route = state?.egress
    ? (state.peers.find((peer) => peer.environmentId === state.egress)?.label ?? null)
    : undefined;
  // The viewer must mount while it starts: it reports connected from inside the frame. While a
  // control change reconnects, the stage keeps its chrome and veils the view instead of resetting.
  const phase: StagePhase = lost
    ? "lost"
    : session.asleep
      ? pending || loading
        ? "connecting"
        : "asleep"
      : url || (loading && state)
        ? "live"
        : "connecting";
  // While a control change reconnects there is no viewer: the last picture holds the view.
  const [still, setStill] = useState<string | null>(null);
  // A picture is for one handoff only: the next one starts from a fresh thumbnail.
  if (!loading && still) setStill(null);
  usePoll(!url && loading && !!state, 1000, async (signal) => {
    const shot = await matterBotStageApi.thumbnail(config, bot.id, signal);
    if (!signal.aborted && shot.image) setStill(shot.image);
  });
  const viewer = url ? (
    <iframe
      className="mbs-frame"
      key={url}
      ref={frame}
      title={gt`${{ name: bot.name }}’s computer`}
      src={url}
      // oxlint-disable-next-line react/iframe-missing-sandbox -- The host serves Matter's viewer modules and receives their socket origin. Remote content is pixels on a canvas.
      sandbox="allow-scripts allow-same-origin allow-forms"
      referrerPolicy="no-referrer"
    />
  ) : loading && still ? (
    <img alt="" className="mbs-still" src={"data:image/jpeg;base64," + still} />
  ) : null;
  const zoomLabel = size === "fit" ? gt`Zoom to 100%` : gt`Zoom to fit`;
  const fullLabel = full ? gt`Exit full screen` : gt`Open full screen`;
  const tools = (
    <>
      {session.canSleep && (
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
          onClick={() => session.resize(size === "pan" ? "actual" : "pan")}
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
          onClick={() =>
            session.resize(size === "fit" ? (seat === "you" ? "actual" : "pan") : "fit")
          }
        >
          {size === "fit" ? <ZoomInIcon /> : <ZoomOutIcon />}
        </Button>
      )}
      {(full || (phase === "live" && document.fullscreenEnabled)) && (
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
    </>
  );
  const apps = state?.desktopApps ? (
    <>
      <fieldset className="min-w-0 disabled:opacity-60" disabled={pending}>
        <MatterSegmented<"browser" | "apps">
          label={gt`Computer view`}
          value={session.usingApps ? "apps" : "browser"}
          onChange={(value) => {
            if (pending || session.usingApps === (value === "apps")) return;
            session.setApps(value === "apps");
            session.reconnect();
          }}
          options={[
            { value: "browser", label: gt`Browser` },
            { value: "apps", label: gt`Desktop apps` },
          ]}
        />
      </fieldset>
      <MatterComputerDocuments
        config={config}
        path={session.path}
        allowUpload={seat !== "another-device"}
        apps
      />
    </>
  ) : state?.documents ? (
    <MatterComputerDocuments
      config={config}
      path={session.path}
      allowUpload={seat !== "another-device"}
      apps={false}
    />
  ) : null;
  return (
    <div
      ref={root}
      className="mbs-computer"
      data-matter-bot-stage
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <MatterBotStageComputerView
        botName={bot.name}
        phase={phase}
        seat={seat}
        host={state?.host ?? null}
        route={route}
        site={state?.site ?? null}
        sleepReason={stageSleepReason({
          botEnabled: bot.enabled,
          capped,
          reason: state?.sleepReason,
        })}
        mode={state?.mode}
        pending={pending || loading}
        busy={starting || pending || loading}
        error={session.error}
        viewer={viewer}
        panning={size === "pan"}
        tools={tools}
        apps={apps}
        noteOpen={noteOpen}
        note={note}
        onNoteChange={setNote}
        onNoteOpen={onGiveBackWithNote ? setNoteOpen : undefined}
        onTake={() => {
          focusPending.current = true;
          void change({ take: true });
        }}
        onGiveBack={() => void giveBack()}
        onRecover={
          state?.recoverControl && seat === "another-device"
            ? () => void change({ recoverControl: state.recoverControl! })
            : undefined
        }
        onWake={() => void change({ awake: true })}
        onResume={onResume}
        onReconnect={session.reconnect}
      />
    </div>
  );
}

export type StagePhase = "connecting" | "lost" | "asleep" | "live";
export type StageSeat = "bot" | "you" | "another-device" | undefined;

export type MatterBotStageComputerViewProps = {
  botName: string;
  phase: StagePhase;
  seat: StageSeat;
  host: string | null;
  /** `undefined`: no route. `null`: routed through a machine that is no longer available. */
  route: string | null | undefined;
  site: string | null;
  sleepReason: StageSleepReason | undefined;
  mode: "desktop" | "browser" | undefined;
  pending: boolean;
  /** Live, but the viewer is still connecting or a control change is on its way: a veil over the view. */
  busy?: boolean;
  error: string | null;
  viewer: ReactNode;
  panning?: boolean;
  tools?: ReactNode;
  apps?: ReactNode;
  noteOpen: boolean;
  note: string;
  onNoteChange: (note: string) => void;
  onNoteOpen: ((open: boolean) => void) | undefined;
  onTake: () => void;
  onGiveBack: () => void;
  onRecover: (() => void) | undefined;
  onWake: () => void;
  onResume?: (() => void) | undefined;
  onReconnect: () => void;
};

/** The stage's look, without a connection. `MatterBotStageComputer` feeds it. */
function MatterBotStageComputerView(props: MatterBotStageComputerViewProps) {
  const gt = useGT();
  const noteId = useId();
  const { botName, phase, seat, pending } = props;
  const live = phase === "live";
  const waiting = live && seat === "bot" && !!props.site;
  const tone = !live
    ? "idle"
    : waiting
      ? "waiting"
      : seat === "you"
        ? "you"
        : seat === "bot"
          ? "bot"
          : "watching";
  const pillTone =
    tone === "waiting"
      ? "warning"
      : tone === "you"
        ? "success"
        : tone === "bot"
          ? "accent"
          : seat === "another-device" && props.onRecover
            ? "warning"
            : undefined;
  const pill = !live
    ? null
    : waiting
      ? gt`Waiting for you`
      : seat === "you"
        ? gt`You’re in control`
        : seat === "another-device"
          ? gt`Another device has control`
          : gt`${{ name: botName }} is in control`;
  const AddressGlyph = live ? GlobeIcon : MonitorIcon;
  const announcement =
    pill ?? (phase === "asleep" ? gt`Asleep` : phase === "lost" ? gt`Computer disconnected` : null);
  return (
    <>
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
      <div className="mbs-head">
        <div className="mbs-address" data-live={live || undefined}>
          <AddressGlyph aria-hidden className="mbs-address-glyph" />
          <span className="mbs-address-host">
            {live ? (props.host ?? gt`No page open`) : gt`${{ name: botName }}’s computer`}
          </span>
        </div>
        {props.route !== undefined && (
          <span className="mbs-route">
            {props.route === null
              ? gt`via an unavailable machine`
              : gt`via ${{ machine: props.route }}`}
          </span>
        )}
        {pill && (
          <span
            className="mk-pill"
            data-dot
            data-tone={pillTone}
            data-quiet={pillTone ? undefined : true}
          >
            {pill}
          </span>
        )}
        <div className="mbs-tools">
          {live && seat === "bot" && !props.site && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending || props.busy}
              onClick={props.onTake}
            >{gt`Take control`}</Button>
          )}
          {props.tools}
        </div>
      </div>
      {(live && seat === "you") || props.onRecover ? (
        <div className="mbs-band">
          <span className="mbs-band-well" data-tone={seat === "you" ? "success" : "warning"}>
            <HandIcon aria-hidden />
          </span>
          {seat === "you" ? (
            <>
              {props.noteOpen ? (
                <form
                  className="mbs-note"
                  onSubmit={(event) => {
                    event.preventDefault();
                    props.onGiveBack();
                  }}
                >
                  <label
                    htmlFor={noteId}
                    className="sr-only"
                  >{gt`Note for ${{ name: botName }}`}</label>
                  <span className="mbs-note-field">
                    <Input
                      id={noteId}
                      size="sm"
                      autoFocus
                      value={props.note}
                      maxLength={2000}
                      placeholder={gt`Tell ${{ name: botName }} what you did`}
                      onChange={(event) => props.onNoteChange(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key !== "Escape") return;
                        event.preventDefault();
                        event.stopPropagation();
                        props.onNoteOpen?.(false);
                      }}
                    />
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    type="button"
                    onClick={() => props.onNoteOpen?.(false)}
                  >{gt`Cancel`}</Button>
                  <Button size="sm" type="submit" disabled={pending}>{gt`Give back`}</Button>
                </form>
              ) : (
                <span className="mbs-band-text">
                  {gt`${{ name: botName }} waits until you give control back.`}
                </span>
              )}
              {props.onNoteOpen && !props.noteOpen && (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => props.onNoteOpen?.(true)}
                >{gt`Give back with a note…`}</Button>
              )}
              {!props.noteOpen && (
                <Button
                  size="sm"
                  data-matter-stage-give-back
                  disabled={pending}
                  onClick={props.onGiveBack}
                >{gt`Give back`}</Button>
              )}
            </>
          ) : (
            <>
              <span className="mbs-band-text">{gt`Another device still has control but disconnected.`}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={pending}
                onClick={props.onRecover}
              >{gt`Take control here`}</Button>
            </>
          )}
        </div>
      ) : null}
      {props.apps && <div className="mbs-band">{props.apps}</div>}
      {props.site && seat !== "you" && (
        <div className="mbs-band" role="status">
          <span className="mbs-band-well" data-tone="warning">
            <KeyRoundIcon aria-hidden />
          </span>
          <span className="mbs-band-text">{gt`${{ name: botName }} needs you to sign in to ${{ site: props.site }}.`}</span>
          {live && seat === "bot" && (
            <Button
              size="sm"
              disabled={pending || props.busy}
              onClick={props.onTake}
            >{gt`Take control`}</Button>
          )}
        </div>
      )}
      {props.error && (
        <div role="alert" className="mbs-band">
          <span className="mbs-band-well" data-tone="danger">
            <TriangleAlertIcon aria-hidden />
          </span>
          <span className="mbs-band-text">{props.error}</span>
        </div>
      )}
      <div className="mbs-view" data-tone={tone} data-empty={live ? undefined : true}>
        {phase === "connecting" ? (
          <div className="mbs-center" role="status">
            <Spinner />
            <span>{gt`Connecting…`}</span>
          </div>
        ) : phase === "lost" ? (
          <div className="mk-empty mbs-splash">
            <MonitorOffIcon aria-hidden />
            <p className="mk-empty-title">{gt`Computer disconnected`}</p>
            <p>{gt`Reconnect to see what’s running. Work on the host may still be active.`}</p>
            <Button size="sm" onClick={props.onReconnect}>{gt`Reconnect`}</Button>
          </div>
        ) : phase === "asleep" ? (
          <SleepSplash {...props} />
        ) : (
          <>
            {props.viewer}
            {seat === "bot" && !props.panning && !props.busy && (
              <button
                type="button"
                className="mbs-capture"
                disabled={pending}
                onClick={props.onTake}
              >
                <span className="mbs-capture-hint">
                  <MousePointerClickIcon aria-hidden />
                  {gt`Click to take control`}
                </span>
              </button>
            )}
            {props.busy && (
              <div className="mbs-veil" role="status">
                <span className="mbs-veil-capsule">
                  <Spinner />
                  {gt`Connecting…`}
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}

function SleepSplash(props: MatterBotStageComputerViewProps) {
  const gt = useGT();
  const { botName, sleepReason } = props;
  const paused = sleepReason === "bot-paused";
  const reason = paused
    ? props.onResume
      ? gt`${{ name: botName }} is paused. Resume it to use its computer.`
      : gt`${{ name: botName }} is paused. Someone who manages it can resume it.`
    : sleepReason === "turn-cap"
      ? gt`${{ name: botName }} reached today’s turn limit, so its computer went to sleep.`
      : sleepReason === "idle"
        ? gt`It went to sleep after a while without use.`
        : sleepReason === "slept"
          ? gt`Someone put it to sleep.`
          : sleepReason === "route"
            ? gt`Its network route changed or became unavailable.`
            : sleepReason === "stopped"
              ? gt`Its browser stopped.`
              : props.mode === "browser"
                ? gt`It starts when ${{ name: botName }} needs it. Matter sets up its browser on first use.`
                : gt`It starts when ${{ name: botName }} needs it. Its browser profile stays on the host.`;
  return (
    <div className="mk-empty mbs-splash">
      <MoonIcon aria-hidden />
      <p className="mk-empty-title">{gt`Asleep`}</p>
      <p>{reason}</p>
      {paused ? (
        props.onResume && (
          <Button size="sm" disabled={props.pending} onClick={props.onResume}>{gt`Resume`}</Button>
        )
      ) : (
        <Button size="sm" disabled={props.pending} onClick={props.onWake}>{gt`Wake now`}</Button>
      )}
    </div>
  );
}
