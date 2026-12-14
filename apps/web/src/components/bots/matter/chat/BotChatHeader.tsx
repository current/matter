import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { matterBotAvatarState } from "@t3tools/client-runtime/matter/bot-avatar";
import type { MatterBot, MatterBotActivity } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ActivityIcon, LibraryBigIcon, MonitorIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useNowMinute } from "../../../../hooks/useNowMinute";
import { formatRelativeTime, formatRelativeTimeLabel } from "../../../../timestampFormat";
import { Button } from "../../../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../ui/tooltip";
import { WorkspaceBreadcrumbText } from "../../../WorkspaceBreadcrumb";
import { MatterBotAvatar } from "../MatterBotAvatar";
import type { BotStageSegment } from "./botStageState";

type StatusTone = "success" | "accent" | "warning" | "danger";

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
}): { text: string; tone?: StatusTone } {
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
  return { text: when ? gt`Last active ${{ when }}` : gt({ context: "bot state" })`Ready` };
}

/** The page header's leading side: the bot's live face, its name and what it is doing. */
export function BotChatHeaderLead({
  bot,
  name,
  activity,
  status,
  topicTitle,
  meta,
  switcher,
}: {
  bot: Pick<MatterBot, "id" | "avatar"> | null;
  name: string;
  activity: MatterBotActivity;
  status: { text: string; tone?: StatusTone } | null;
  /** The open chat's title, shown where the switcher has no room for it. */
  topicTitle: string | null;
  /** Handle, computer and model: kept out of the row, shown on hover. */
  meta: string;
  switcher: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2" data-matter-bot-header="">
      {bot ? (
        <MatterBotAvatar avatar={bot.avatar} identity={bot.id} activity={activity} size={28} />
      ) : null}
      <Tooltip>
        <TooltipTrigger
          render={<div className="min-w-0 max-w-[min(15rem,60%)]" data-matter-bot-title="" />}
        >
          {status ? (
            <span className="block truncate font-medium" data-matter-bot-name="">
              {name}
            </span>
          ) : (
            <WorkspaceBreadcrumbText className="font-medium">{name}</WorkspaceBreadcrumbText>
          )}
          {status ? (
            <span
              className="block truncate text-muted-foreground"
              data-matter-bot-status=""
              data-tone={status.tone}
              data-matter-bot-state={matterBotAvatarState(activity)}
              aria-live="polite"
            >
              {topicTitle ? (
                <span className="hidden @max-[22rem]/bot-toolbar:inline">{topicTitle} · </span>
              ) : null}
              {status.text}
            </span>
          ) : null}
        </TooltipTrigger>
        {meta ? <TooltipPopup side="bottom">{meta}</TooltipPopup> : null}
      </Tooltip>
      {switcher}
    </div>
  );
}

/** A header chip that opens the stage on one segment, or closes it when that segment shows. */
export function BotStageButton({
  segment,
  active,
  onToggle,
}: {
  segment: BotStageSegment;
  active: boolean;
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
          <Button
            variant="ghost"
            aria-label={label}
            aria-pressed={active}
            data-matter-bot-stage-toggle={segment}
            onClick={onToggle}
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
        <span className="@max-[44rem]/bot-toolbar:hidden">{label}</span>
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
