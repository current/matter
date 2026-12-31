/* oxlint-disable shadcn/no-unknown-classes -- the `mbs-*` and `mk-*` classes come from the fork stylesheets matter/bot-stage.css and matter/kit.css, which load outside Tailwind. */
import type { MatterBotComputerStep } from "@t3tools/contracts/matterBotComputerSteps";
import { T, useGT } from "gt-react";
import {
  ActivityIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  LockIcon,
  PauseIcon,
  PlayIcon,
} from "lucide-react";
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";

import type { MatterApiConfig } from "../../../../addons/matterApi";
import { attachPresenceMotion, useMatterPresence } from "../../../../lib/matterPresence";
import { measureShimmer } from "../../../../lib/matterShimmer";
import { observeVisibleAnimation } from "../../../../lib/visibleAnimation";
import { BotStageNote } from "../chat/BotStage";
import { MatterSegmented } from "../../../matter/kit/MatterSegmented";
import { Button } from "../../../ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../../../ui/empty";
import { Spinner } from "../../../ui/spinner";
import {
  filterTrailSteps,
  heldDuration,
  nextTrailSelection,
  type StageTrailFilter,
} from "./matterBotStage.logic";
import { matterBotStageApi, useOnScreen, usePoll } from "./matterBotStageData";

export type MatterBotActivityTrailProps = {
  config: MatterApiConfig;
  botId: string;
  botName: string;
  /** Only the steps this chat's runs took. Control changes are per computer and always show. */
  threadId?: string | undefined;
  /** ISO bounds, such as a run's start and end, to show one run. */
  since?: string | undefined;
  until?: string | undefined;
  /** Refresh every few seconds, as while a run is going. */
  live?: boolean | undefined;
};

const FRAME_CACHE_SIZE = 200;

type FrameLoader = (stepId: string, signal: AbortSignal) => Promise<Blob>;

/**
 * Stage → Activity: one host-recorded frame per browser action and control change, with a replay scrubber.
 * Frames load only when scrolled near; password and code fields were never recorded (a lock shows).
 */
export function MatterBotActivityTrail({
  canOperate,
  paused,
  browser,
  onSettings,
  ...trail
}: MatterBotActivityTrailProps & {
  canOperate: boolean;
  paused: boolean;
  browser: boolean;
  onSettings: () => void;
}) {
  const gt = useGT();
  // The host guards both the step list and individual frames with the computer viewer's grants.
  if (canOperate && !paused && browser) return <ActivityTrail {...trail} />;
  return (
    <BotStageNote
      icon={<ActivityIcon />}
      title={
        paused
          ? gt`${{ name: trail.botName }} is paused`
          : gt({ context: "bot stage segment" })`Activity`
      }
      description={
        !canOperate
          ? gt`You need permission to operate this machine's bots.`
          : paused
            ? gt`Resume the bot to watch its computer.`
            : gt`Turn on “Use the browser” in Bot Settings to watch, sign in and take control.`
      }
    >
      {canOperate && !paused ? (
        <Button variant="outline" size="sm" onClick={onSettings}>{gt`Bot Settings`}</Button>
      ) : null}
    </BotStageNote>
  );
}

function ActivityTrail({
  config,
  botId,
  botName,
  threadId,
  since,
  until,
  live = false,
}: MatterBotActivityTrailProps) {
  const ref = useRef<HTMLDivElement>(null);
  const onScreen = useOnScreen(ref);
  const key = JSON.stringify([config.baseUrl, botId, threadId, since, until]);
  const [loaded, setLoaded] = useState<{
    key: string;
    steps: readonly MatterBotComputerStep[];
    retentionDays: number;
  } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  usePoll(onScreen && (live || loaded?.key !== key), 4000, async (signal) => {
    const outcome = await matterBotStageApi
      .steps(config, botId, { threadId, since, until }, signal)
      .then(
        (result) => ({ result }),
        (cause: unknown) => ({ cause }),
      );
    if ("cause" in outcome) {
      if (!signal.aborted) setFailed(key);
      throw outcome.cause;
    }
    if (signal.aborted) return;
    const { result } = outcome;
    setFailed(null);
    setLoaded((current) =>
      current?.key === key &&
      current.steps.length === result.steps.length &&
      current.steps.at(-1)?.id === result.steps.at(-1)?.id
        ? current
        : { key, steps: result.steps, retentionDays: result.retentionDays },
    );
  });
  const current = loaded?.key === key ? loaded : null;
  return (
    <div ref={ref} className="mbs-trail-host">
      <MatterBotActivityTrailView
        botName={botName}
        steps={current?.steps ?? null}
        retentionDays={current?.retentionDays ?? 7}
        failed={failed === key && !current}
        loading={!current && failed !== key}
        live={live}
        loadFrame={(stepId, signal) => matterBotStageApi.frame(config, botId, stepId, signal)}
      />
    </div>
  );
}

export type MatterBotActivityTrailViewProps = {
  botName: string;
  steps: readonly MatterBotComputerStep[] | null;
  retentionDays: number;
  loading: boolean;
  failed: boolean;
  live?: boolean | undefined;
  loadFrame: FrameLoader;
};

/** The trail's look for a known list of steps. */
function MatterBotActivityTrailView({
  botName,
  steps,
  retentionDays,
  loading,
  failed,
  live = false,
  loadFrame,
}: MatterBotActivityTrailViewProps) {
  const gt = useGT();
  // One fetch per frame, shared by the rows and the replay, so scrubbing never refetches.
  const [frames] = useState(() => new Map<string, Promise<Blob>>());
  const loadCached: FrameLoader = (stepId) => {
    let frame = frames.get(stepId);
    if (!frame) {
      frame = loadFrame(stepId, new AbortController().signal);
      frame.catch(() => frames.delete(stepId));
      frames.set(stepId, frame);
      if (frames.size > FRAME_CACHE_SIZE) frames.delete(frames.keys().next().value!);
    }
    return frame;
  };
  const [filter, setFilter] = useState<StageTrailFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const shown = filterTrailSteps(steps ?? [], filter);
  const index = nextTrailSelection(shown, selectedId);
  const selected = shown[index];
  const atEnd = index >= shown.length - 1;
  if (playing && atEnd) setPlaying(false);
  const select = (next: number) => setSelectedId(shown[next]?.id ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- replay advances on a timer only while the reader plays it
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => setSelectedId(shown[index + 1]?.id ?? null), 900);
    return () => clearTimeout(timer);
  }, [playing, index, shown]);
  const list = useRef<HTMLOListElement>(null);
  const currentId = selected?.id;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the replayed step's row in view as the scrubber or Play moves it
  useEffect(() => {
    if (!currentId) return;
    // Scrolls the list alone: scrollIntoView would also move the panel or page around it.
    const box = list.current;
    const row = box?.querySelector("[aria-current]");
    if (!box || !row) return;
    const outer = box.getBoundingClientRect();
    const inner = row.getBoundingClientRect();
    if (inner.top < outer.top) box.scrollTop -= outer.top - inner.top;
    else if (inner.bottom > outer.bottom) box.scrollTop += inner.bottom - outer.bottom;
  }, [currentId]);
  if (loading)
    return (
      <div className="mbs-center" role="status" aria-label={gt`Loading activity…`}>
        <Spinner />
      </div>
    );
  if (failed)
    return (
      <p
        className="mbs-trail-empty"
        role="alert"
      >{gt`Couldn’t load ${{ name: botName }}’s activity.`}</p>
    );
  if (!steps?.length)
    return (
      <Empty size="compact" className="flex-1" role="status">
        <EmptyHeader>
          <EmptyTitle>
            <T>No activity yet.</T>
          </EmptyTitle>
          <EmptyDescription>{gt`${{ name: botName }} hasn’t used its browser here yet. Each step it takes shows here for ${{ days: retentionDays }} days.`}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  return (
    <div className="mbs-trail">
      <div className="mbs-trail-bar">
        <MatterSegmented<StageTrailFilter>
          label={gt`Show`}
          value={filter}
          onChange={(value) => {
            setFilter(value);
            setPlaying(false);
          }}
          options={[
            { value: "all", label: gt`All` },
            { value: "browser", label: gt`Browser` },
            { value: "control", label: gt`Control` },
          ]}
        />
      </div>
      {!selected ? (
        <p className="mbs-trail-empty">
          {filter === "control"
            ? gt`Nobody has taken control in the last ${{ days: retentionDays }} days.`
            : gt`${{ name: botName }} hasn’t used its browser here yet. Each step it takes shows here for ${{ days: retentionDays }} days.`}
        </p>
      ) : (
        <>
          <figure className="mbs-replay">
            <TrailFrame step={selected} loadFrame={loadCached} large />
            <figcaption className="mbs-replay-caption">
              <span className="mbs-replay-label">
                <StepLabel step={selected} botName={botName} />
              </span>
              <span className="mbs-step-meta mbs-replay-meta">
                <StepTime at={selected.at} />
                {selected.host && <span>{selected.host}</span>}
              </span>
            </figcaption>
          </figure>
          <div className="mbs-scrub">
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={playing ? gt`Pause replay` : gt`Replay`}
              title={playing ? gt`Pause replay` : gt`Replay`}
              disabled={shown.length < 2}
              onClick={() => {
                if (!playing && atEnd) select(0);
                setPlaying(!playing);
              }}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </Button>
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Previous step`}
              disabled={index <= 0}
              onClick={() => select(index - 1)}
            >
              <ChevronLeftIcon />
            </Button>
            <input
              type="range"
              className="mk-slider mbs-scrub-range"
              style={sliderFill(shown.length < 2 ? 1 : index / (shown.length - 1))}
              aria-label={gt`Step`}
              aria-valuetext={gt`Step ${{ step: index + 1 }} of ${{ count: shown.length }}`}
              min={0}
              max={Math.max(0, shown.length - 1)}
              value={index}
              onChange={(event) => {
                setPlaying(false);
                select(Number(event.target.value));
              }}
            />
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Next step`}
              disabled={atEnd}
              onClick={() => select(index + 1)}
            >
              <ChevronRightIcon />
            </Button>
            <span className="mbs-scrub-count">
              {index + 1}/{shown.length}
            </span>
          </div>
          <TrailStepList
            key={filter}
            listRef={list}
            steps={shown}
            selectedId={selected.id}
            liveStepId={live ? (steps?.at(-1)?.id ?? null) : null}
            botName={botName}
            loadFrame={loadCached}
            onSelect={(id) => {
              setPlaying(false);
              setSelectedId(id);
            }}
          />
        </>
      )}
    </div>
  );
}

/** Mounted only after the first poll (and reset per filter) so initial steps start steady. */
function TrailStepList({
  listRef,
  steps,
  selectedId,
  liveStepId,
  botName,
  loadFrame,
  onSelect,
}: {
  listRef: RefObject<HTMLOListElement | null>;
  steps: readonly MatterBotComputerStep[];
  selectedId: string;
  liveStepId: string | null;
  botName: string;
  loadFrame: FrameLoader;
  onSelect: (stepId: string) => void;
}) {
  const gt = useGT();
  const { entries, entered, exited } = useMatterPresence(steps, (step) => step.id);
  return (
    <ol ref={listRef} className="mbs-steps" aria-label={gt`Steps`}>
      {entries.map(({ key, item: step, phase }) => {
        const leaving = phase === "exit";
        const isLiveStep = !leaving && liveStepId === step.id;
        return (
          <li
            key={key}
            className="mbs-step-item"
            data-presence={phase === "steady" ? undefined : phase}
            inert={leaving || undefined}
            ref={(row) =>
              attachPresenceMotion(
                row,
                phase === "enter" ? "open" : leaving ? "close" : null,
                phase === "enter" ? "mbs-step-open" : "mbs-step-close",
                phase === "enter" || leaving
                  ? () => (phase === "enter" ? entered(key) : exited(key))
                  : undefined,
                phase === "enter" ? { activeSpan: 2 / 3 } : undefined,
              )
            }
            onAnimationEnd={(event) => {
              if (event.target !== event.currentTarget) return;
              if (phase === "enter" && event.animationName === "mbs-step-open") entered(key);
              else if (phase === "exit" && event.animationName === "mbs-step-close") exited(key);
            }}
          >
            <div className="mbs-step-clip">
              <button
                type="button"
                className="mbs-step"
                aria-current={!leaving && step.id === selectedId ? "step" : undefined}
                onClick={() => onSelect(step.id)}
              >
                <TrailFrame step={step} loadFrame={loadFrame} />
                <span
                  className="mbs-step-text"
                  ref={isLiveStep ? observeVisibleAnimation : undefined}
                >
                  <span
                    className="mbs-step-label"
                    ref={isLiveStep ? measureShimmer : undefined}
                    data-matter-shimmer={isLiveStep || undefined}
                  >
                    <StepLabel step={step} botName={botName} />
                  </span>
                  <span className="mbs-step-meta">
                    <StepTime at={step.at} />
                    {step.host && step.kind !== "navigate" && <span>{step.host}</span>}
                    {!step.ok && (
                      <span
                        className="mk-pill"
                        data-dot
                        data-matter-status="failed"
                      >{gt`Failed`}</span>
                    )}
                  </span>
                </span>
              </button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** The kit slider's fill ends under the thumb's centre (a 1rem thumb). */
function sliderFill(ratio: number): CSSProperties {
  return { "--mk-slider-fill": `calc(${ratio * 100}% + ${0.5 - ratio}rem)` } as CSSProperties;
}

function StepTime({ at }: { at: string }) {
  const date = new Date(at);
  return (
    <time dateTime={at} className="mbs-time">
      {date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}
    </time>
  );
}

/** Words for a step. Typed text is never shown: the host does not keep it. */
function StepLabel({ step, botName }: { step: MatterBotComputerStep; botName: string }) {
  const gt = useGT();
  const you = step.by === "you";
  switch (step.kind) {
    case "navigate":
      return step.host ? gt`Opened ${{ host: step.host }}` : gt`Opened a page`;
    case "click":
      return gt`Clicked`;
    case "hover":
      return gt`Pointed at something`;
    case "select":
      return gt`Chose an option`;
    case "drag":
      return gt`Dragged`;
    case "upload":
      return gt`Uploaded a file`;
    case "type":
      return gt`Typed text`;
    case "press":
      return gt`Pressed a key`;
    case "scroll":
      return gt`Scrolled`;
    case "take":
      return you ? gt`You took control` : gt`Another device took control`;
    case "give-back": {
      if (step.heldMs !== undefined) {
        const held = formatHeld(step.heldMs);
        return you
          ? gt`You gave control back to ${{ name: botName }} after ${{ held }}`
          : gt`Another device gave control back after ${{ held }}`;
      }
      return you
        ? gt`You gave control back to ${{ name: botName }}`
        : gt`Another device gave control back`;
    }
  }
}

/** "2 minutes", "1.5 hours", in the reader's language. */
function formatHeld(ms: number) {
  const { unit, value } = heldDuration(ms);
  return new Intl.NumberFormat(undefined, { style: "unit", unit, unitDisplay: "long" }).format(
    value,
  );
}

function TrailFrame({
  step,
  loadFrame,
  large = false,
}: {
  step: MatterBotComputerStep;
  loadFrame: FrameLoader;
  large?: boolean;
}) {
  const gt = useGT();
  const ref = useRef<HTMLSpanElement>(null);
  const near = useOnScreen(ref, "200px");
  const [image, setImage] = useState<{ id: string; url: string } | null>(null);
  const want = step.frame === "saved" && near && image?.id !== step.id;
  const load = useEffectEvent(loadFrame);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- frames are authenticated blobs from the bot's host, fetched once each when scrolled near
  useEffect(() => {
    if (!want) return;
    const controller = new AbortController();
    load(step.id, controller.signal).then(
      (blob) => {
        if (!controller.signal.aborted) setImage({ id: step.id, url: URL.createObjectURL(blob) });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [want, step.id]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases each blob URL once its image is replaced or unmounted
  useEffect(() => {
    if (!image) return;
    return () => URL.revokeObjectURL(image.url);
  }, [image]);
  return (
    <span
      ref={ref}
      className="mbs-frame-thumb"
      data-large={large || undefined}
      role={step.frame === "secure" && !large ? "img" : undefined}
      aria-label={step.frame === "secure" && !large ? gt`Private field` : undefined}
    >
      {step.frame === "secure" ? (
        <span className="mbs-frame-note">
          <LockIcon aria-hidden />
          {large ? gt`Not recorded: a password or code field was on screen` : null}
        </span>
      ) : image && (image.id === step.id || (large && step.frame === "saved")) ? (
        <img alt="" src={image.url} />
      ) : step.frame === "none" && large ? (
        <span className="mbs-frame-note">{gt`No picture for this step`}</span>
      ) : null}
    </span>
  );
}
