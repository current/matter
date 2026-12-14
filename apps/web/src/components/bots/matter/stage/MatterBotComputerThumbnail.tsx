/* oxlint-disable shadcn/no-unknown-classes -- the `mbs-*` and `mk-*` classes come from the fork stylesheets matter/bot-stage.css and matter/kit.css, which load outside Tailwind. */
import type {
  MatterBot,
  MatterBotComputerThumbnail as Thumbnail,
  RunId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { LockIcon, MonitorIcon, MoonIcon } from "lucide-react";
import { type Ref, useRef, useState } from "react";

import type { MatterApiConfig } from "../../../../addons/matterApi";
import {
  useQuietThreadProjection,
  useThreadError,
  useThreadStatus,
} from "../../../../state/entities";
import { browserTurn } from "../MatterBotComputerLink";
import { pointerPercent } from "./matterBotStage.logic";
import { matterBotStageApi, useOnScreen, usePoll } from "./matterBotStageData";

/** Two frames a second at most, and only while the run is live and the thumbnail is on screen. */
const THUMBNAIL_EVERY_MS = 500;

export type MatterBotComputerThumbnailProps = {
  config: MatterApiConfig;
  botId: string;
  botName: string;
  /** Keep refreshing. False keeps the last frame still, as when the run ends. */
  live: boolean;
  /** Opens the stage on Computer. */
  onOpen: () => void;
};

/**
 * 160×100 live picture of the bot's browser with its host and a ghost cursor, at most 2 fps on screen.
 * Usage: `<MatterBotComputerThumbnail config botId botName live onOpen={() => openStage("computer")} />`,
 * or `MatterBotRunComputerThumbnail`, which shows only while a run uses the browser.
 */
export function MatterBotComputerThumbnail({
  config,
  botId,
  botName,
  live,
  onOpen,
}: MatterBotComputerThumbnailProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const onScreen = useOnScreen(ref, "120px");
  const [shot, setShot] = useState<Thumbnail | null>(null);
  usePoll(onScreen && live, THUMBNAIL_EVERY_MS, async (signal) => {
    const next = await matterBotStageApi.thumbnail(config, botId, signal);
    if (!signal.aborted) setShot(next);
  });
  return (
    <MatterBotComputerThumbnailView
      ref={ref}
      shot={shot}
      botName={botName}
      live={live}
      onOpen={onOpen}
    />
  );
}

/** The thumbnail's look, for a known frame. */
export function MatterBotComputerThumbnailView({
  shot,
  botName,
  live = false,
  onOpen,
  ref,
}: {
  shot: Thumbnail | null;
  botName: string;
  /** Still refreshing: the tile says Live in its corner. */
  live?: boolean;
  onOpen: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  const gt = useGT();
  const cursor =
    shot && shot.frame === "saved" ? pointerPercent(shot.pointer, shot.viewport) : null;
  const host = shot?.awake ? shot.host : null;
  const label = host
    ? gt`Open ${{ name: botName }}’s computer, showing ${{ host }}`
    : gt`Open ${{ name: botName }}’s computer`;
  return (
    <button ref={ref} type="button" className="mbs-thumb" aria-label={label} onClick={onOpen}>
      <span className="mbs-thumb-screen">
        {shot?.awake === false ? (
          <span className="mbs-thumb-note">
            <MoonIcon aria-hidden />
            {gt`Asleep`}
          </span>
        ) : shot?.frame === "secure" ? (
          <span className="mbs-thumb-note">
            <LockIcon aria-hidden />
            {gt`Private field`}
          </span>
        ) : shot?.image ? (
          <img alt="" className="mbs-thumb-image" src={"data:image/jpeg;base64," + shot.image} />
        ) : (
          <MonitorIcon aria-hidden className="mbs-thumb-empty" />
        )}
        {cursor && (
          <span
            aria-hidden
            className="mbs-ghost"
            style={{ left: `${cursor.left}%`, top: `${cursor.top}%` }}
          />
        )}
      </span>
      <span className="mbs-thumb-host">
        {live && shot?.awake && <span className="mbs-thumb-live">{gt`Live`}</span>}
        <span className="mbs-thumb-host-name">{host ?? gt`${{ name: botName }}’s computer`}</span>
      </span>
    </button>
  );
}

/**
 * The thumbnail on a run's activity line: shown while that run is live and has used the browser
 * (`preview_open`, `preview_act` or `preview_navigate`, the old "Open Computer" chip's rule).
 */
export function MatterBotRunComputerThumbnail({
  threadRef,
  runId,
  config,
  bot,
  onOpen,
}: {
  threadRef: ScopedThreadRef;
  runId: RunId | null;
  config: MatterApiConfig;
  bot: Pick<MatterBot, "id" | "name">;
  onOpen: () => void;
}) {
  const detail = useQuietThreadProjection(threadRef);
  const status = useThreadStatus(threadRef);
  const error = useThreadError(threadRef);
  if (!detail || status !== "live" || error || !browserTurn(detail, threadRef, runId)) return null;
  return (
    <MatterBotComputerThumbnail
      config={config}
      botId={bot.id}
      botName={bot.name}
      live
      onOpen={onOpen}
    />
  );
}
