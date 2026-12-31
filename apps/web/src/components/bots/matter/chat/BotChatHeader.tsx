import { useAtomValue } from "@effect/atom-react";
import { deadlineAfter, toServerClock } from "@t3tools/client-runtime/clock";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  liveAvatarState,
  matterBotAvatarState,
  type MatterBotAvatarState,
} from "@t3tools/client-runtime/matter/bot-avatar";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { MatterBot, MatterBotActivity } from "@t3tools/contracts/matterNativeBots";
import * as Atom from "effect/reactivity/Atom";
import { useGT, useMessages } from "gt-react";
import { ActivityIcon, ChevronRightIcon, LibraryBigIcon, MonitorIcon } from "lucide-react";
import {
  formatRelativeElapsed,
  formatRelativeTimeLabel,
  relativeTimeElapsedMs,
} from "@t3tools/client-runtime/relative-time";
import { useState, type ReactNode } from "react";

import { useDeadlinePassed, useNowAfter } from "../../../../hooks/useDeadline";
import { useNowMinute } from "../../../../hooks/useNowMinute";

import { Menu, MenuTrigger } from "../../../ui/menu";
import { Toggle } from "../../../ui/toggle";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../ui/tooltip";
import { MatterBotAvatar } from "../MatterBotAvatar";
import {
  BOT_SECTION_ICONS,
  BotOptionsMenuPopup,
  useBotSectionLabels,
  type BotOptionsMenuProps,
  type BotPageSection,
} from "./BotMoreMenu";
import { matterBotLiveFaceAtom } from "./botChatPresentation";
import type { BotStageSegment } from "./botStageState";

const noLiveFace = Atom.make(null);
/** The live row can go before the run's result arrives; past this the face stops waiting for it. */
const RESULT_WAIT_MS = 2000;

/** The live face, kept after its row goes until the run's result is in, for `RESULT_WAIT_MS` at most. */
function useLiveFace(
  threadKey: string | null,
  liveFace: MatterBotAvatarState | null,
  awaitingResult: boolean,
) {
  const [last, setLast] = useState({ threadKey, liveFace, face: liveFace, untilMs: 0 });
  if (last.threadKey !== threadKey || last.liveFace !== liveFace) {
    setLast((previous) => ({
      threadKey,
      liveFace,
      face: liveFace ?? (previous.threadKey === threadKey ? previous.face : null),
      untilMs: deadlineAfter(RESULT_WAIT_MS),
    }));
  }
  const holding = liveFace === null && last.face !== null && awaitingResult;
  const expired = useDeadlinePassed(holding ? last.untilMs : null);
  return liveFace ?? (holding && !expired ? last.face : null);
}

type StatusTone = "success" | "accent" | "warning" | "danger";

export interface BotStatusLine {
  readonly text: string;
  readonly tone?: StatusTone;
  /** Quiet idle/ready states stay in the tooltip. */
  readonly quiet?: boolean;
}

/** What the bot is doing now, or when it last did something. */
export function useBotStatusLine({
  activity,
  paused,
  unavailable,
  signInSite,
  shell,
}: {
  activity: MatterBotActivity;
  paused: boolean;
  unavailable: boolean;
  signInSite: string | undefined;
  shell: Pick<EnvironmentThreadShell, "latestRun" | "runtime" | "latestUserMessageAt"> | null;
}): BotStatusLine {
  const gt = useGT();
  const m = useMessages();
  const now = Date.parse(`${useNowMinute()}Z`);
  if (unavailable) return { text: gt({ context: "bot state" })`Unavailable` };
  if (paused) return { text: gt({ context: "bot state" })`Paused` };
  if (signInSite)
    return { text: gt`Needs you · sign in to ${{ site: signInSite }}`, tone: "warning" };
  if (activity === "needs-you")
    return { text: gt({ context: "bot state" })`Needs you`, tone: "warning" };
  const run = shell?.latestRun ?? null;
  if (activity === "working" || activity === "waiting") {
    const since = shell?.runtime?.activityStartedAt ?? run?.startedAt ?? run?.requestedAt;
    const elapsedMs = since ? relativeTimeElapsedMs(since, now) : null;
    const elapsed = elapsedMs === null ? null : formatRelativeElapsed(elapsedMs, m);
    const state =
      activity === "working"
        ? gt({ context: "bot state" })`Working`
        : gt({ context: "bot state" })`Waiting`;
    return {
      // Under a minute there is no count worth showing.
      text: elapsed?.suffix ? `${state} · ${elapsed.value}` : state,
      tone: activity === "working" ? "success" : "accent",
    };
  }
  const last = run?.completedAt ?? run?.startedAt ?? shell?.latestUserMessageAt ?? null;
  const when = last ? formatRelativeTimeLabel(last, m, now) : "";
  if (activity === "failed")
    return {
      text: when ? gt`Last run failed · ${{ when }}` : gt`Last run failed`,
      tone: "danger",
    };
  if (activity === "offline") return { text: gt({ context: "bot state" })`Asleep` };
  return {
    text: when ? gt`Last active ${{ when }}` : gt({ context: "bot state" })`Ready`,
    quiet: true,
  };
}

/** Centered frosted floating header capsule overlay inside the top of a 1:1 bot chat pane. */
export function BotFloatingHeader({ children }: { readonly children: ReactNode }) {
  return <div data-matter-bot-floating-header="">{children}</div>;
}

/**
 * Compact frosted bot title pill: avatar + name only (status stays in sr-only + tooltip), with a
 * subtle hover chevron that opens the Bot Options menu (or toggles the stage in standalone views).
 */
export function BotChatHeaderLead({
  bot,
  name,
  activity,
  run = null,
  threadRef = null,
  status,
  meta,
  stageOpen,
  onToggleStage,
  optionsMenu,
}: {
  bot: Pick<MatterBot, "id" | "avatar"> | null;
  name: string;
  activity: MatterBotActivity;
  run?: EnvironmentThreadShell["latestRun"];
  threadRef?: ScopedThreadRef | null;
  status: BotStatusLine | null;
  /** Handle, computer and model: kept out of the pill, shown on hover. */
  meta: string;
  stageOpen: boolean;
  onToggleStage?: () => void;
  /** When supplied, clicking the floating title pill opens the Bot Options menu directly. */
  optionsMenu?: BotOptionsMenuProps | null;
}) {
  // The chat's own face while its live row shows, so the two can't disagree.
  const threadKey = threadRef && activity !== "offline" ? scopedThreadKey(threadRef) : null;
  const liveFace = useLiveFace(
    threadKey,
    useAtomValue(threadKey ? matterBotLiveFaceAtom(threadKey) : noLiveFace),
    activity === "working" || (activity === "idle" && !run?.completedAt),
  );
  const offset = threadRef ? toServerClock(threadRef.environmentId, 0) : 0;
  const nowMs =
    useNowAfter(run?.completedAt ? Date.parse(run.completedAt) + 8000 - offset : null) + offset;
  const state =
    liveFace ??
    ((activity === "idle" || activity === "failed") && run?.completedAt
      ? liveAvatarState(
          {
            settledAtMs: Date.parse(run.completedAt),
            outcome:
              run.status === "completed"
                ? "success"
                : run.status === "failed"
                  ? "error"
                  : "cancelled",
          },
          nowMs,
        )
      : matterBotAvatarState(activity));
  const tooltipText = [status?.text, meta].filter(Boolean).join(" · ");
  const pillContent = (
    <>
      {bot ? (
        <MatterBotAvatar avatar={bot.avatar} identity={bot.id} state={state} size={22} />
      ) : null}
      <span className="truncate" data-matter-bot-name="">
        {name}
      </span>
      {status ? (
        <span
          className="sr-only"
          data-matter-bot-status=""
          data-tone={status.tone}
          data-matter-bot-state={state}
          aria-live="polite"
        >
          {status.text}
        </span>
      ) : null}
      <span data-matter-bot-chevron="" aria-hidden="true">
        <ChevronRightIcon size={14} />
      </span>
    </>
  );
  const triggerClass =
    "flex min-w-0 cursor-pointer items-center focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  if (optionsMenu) {
    return (
      <Menu>
        <Tooltip>
          <TooltipTrigger
            render={
              <MenuTrigger
                render={
                  <button
                    type="button"
                    data-matter-bot-header=""
                    className={triggerClass}
                    disabled={!bot}
                  />
                }
              />
            }
          >
            {pillContent}
          </TooltipTrigger>
          {tooltipText ? <TooltipPopup side="bottom">{tooltipText}</TooltipPopup> : null}
        </Tooltip>
        <BotOptionsMenuPopup {...optionsMenu} align="center" showAllSegments />
      </Menu>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            data-matter-bot-header=""
            data-right-panel-toggle=""
            className={triggerClass}
            aria-expanded={stageOpen}
            disabled={!bot}
            onClick={onToggleStage}
          />
        }
      >
        {pillContent}
      </TooltipTrigger>
      {tooltipText ? <TooltipPopup side="bottom">{tooltipText}</TooltipPopup> : null}
    </Tooltip>
  );
}

/** A header chip that opens the stage on one segment, or closes it when that segment shows. */
export function BotStageButton({
  segment,
  active,
  panel = false,
  onToggle,
}: {
  segment: BotStageSegment;
  active: boolean;
  panel?: boolean;
  onToggle: () => void;
}) {
  const gt = useGT();
  const label =
    segment === "computer"
      ? gt({ context: "bot stage segment" })`Computer`
      : segment === "activity"
        ? gt({ context: "bot stage segment" })`Activity`
        : gt({ context: "bot stage segment" })`Library`;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            variant="ghost"
            size={panel ? "compact" : "sm"}
            aria-label={label}
            pressed={active}
            data-active-tab={panel ? active : undefined}
            data-matter-bot-stage-toggle={segment}
            onPressedChange={onToggle}
          />
        }
      >
        {segment === "computer" ? (
          <MonitorIcon />
        ) : segment === "activity" ? (
          <ActivityIcon />
        ) : (
          <LibraryBigIcon />
        )}
        {panel ? (
          <span className={active ? "truncate" : "truncate @max-[34rem]/bot-toolbar:hidden"}>
            {label}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="bottom">
        {segment === "activity"
          ? label
          : segment === "computer"
            ? active
              ? gt`Hide the computer`
              : gt`Watch the bot's computer`
            : active
              ? gt`Hide the library`
              : gt`Artifacts and files`}
      </TooltipPopup>
    </Tooltip>
  );
}

/** `BotStageButton` for one of the bot's sections. */
export function BotSectionButton({
  section,
  active,
  panel = false,
  onToggle,
}: {
  section: BotPageSection;
  active: boolean;
  panel?: boolean;
  onToggle: () => void;
}) {
  const label = useBotSectionLabels()[section];
  const Icon = BOT_SECTION_ICONS[section];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            variant="ghost"
            size={panel ? "compact" : "sm"}
            aria-label={label}
            pressed={active}
            data-active-tab={panel ? active : undefined}
            data-matter-bot-section-tab={section}
            onPressedChange={onToggle}
          />
        }
      >
        <Icon />
        {panel ? (
          <span className={active ? "truncate" : "truncate @max-[34rem]/bot-toolbar:hidden"}>
            {label}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  );
}
