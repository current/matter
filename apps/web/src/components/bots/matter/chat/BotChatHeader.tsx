import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { liveAvatarState, matterBotAvatarState } from "@t3tools/client-runtime/matter/bot-avatar";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { MatterBot, MatterBotActivity, ScopedThreadRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { ActivityIcon, ChevronRightIcon, LibraryBigIcon, MonitorIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useNowAfter } from "../../../../hooks/useDeadline";
import { useNowMinute } from "../../../../hooks/useNowMinute";
import { deriveIslandThreadActivity } from "../../../../island/islandThreadActivity";
import { environmentThreadDetails } from "../../../../state/threads";
import { formatRelativeTime, formatRelativeTimeLabel } from "../../../../timestampFormat";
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
import type { BotStageSegment } from "./botStageState";

const inactiveThread = Atom.make(null);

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
    const elapsed = since ? formatRelativeTime(since, now, m) : null;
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
  const when = last ? formatRelativeTimeLabel(last, now, m) : "";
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
  const phase = useAtomValue(
    threadRef && activity === "working"
      ? environmentThreadDetails.threadAtom(threadRef)
      : inactiveThread,
    (thread) =>
      thread
        ? deriveIslandThreadActivity(thread.projection, {
            awaitingUser: false,
            preparingWorktree: false,
          }).phase
        : undefined,
  );
  const offset = threadRef ? toServerClock(threadRef.environmentId, 0) : 0;
  const nowMs =
    useNowAfter(run?.completedAt ? Date.parse(run.completedAt) + 8000 - offset : null) + offset;
  const state =
    (activity === "idle" || activity === "failed") && run?.completedAt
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
      : matterBotAvatarState(activity, phase);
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
          <span className={active ? "truncate" : "truncate @max-[30rem]/bot-toolbar:hidden"}>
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
          <span className={active ? "truncate" : "truncate @max-[30rem]/bot-toolbar:hidden"}>
            {label}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="bottom">{label}</TooltipPopup>
    </Tooltip>
  );
}
