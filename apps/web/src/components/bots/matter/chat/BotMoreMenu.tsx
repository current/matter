import { useGT } from "gt-react";
import {
  ActivityIcon,
  BrainIcon,
  CalendarClockIcon,
  CheckIcon,
  CpuIcon,
  EllipsisIcon,
  FolderIcon,
  HeartPulseIcon,
  LayoutDashboardIcon,
  LibraryBigIcon,
  MailIcon,
  MonitorIcon,
  PhoneIcon,
  SettingsIcon,
  SquareArrowOutUpRightIcon,
  type LucideIcon,
} from "lucide-react";

import { Button } from "../../../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../../../ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../../ui/tooltip";
import type { BotStageSegment } from "./botStageState";

export const BOT_PAGE_SECTIONS = [
  "overview",
  "memory",
  "routines",
  "email",
  "calls",
  "files",
  "health",
  "settings",
] as const;
/** A part of the bot that opens in its right panel. */
export type BotPageSection = (typeof BOT_PAGE_SECTIONS)[number];

export const BOT_SECTION_ICONS: Record<BotPageSection, LucideIcon> = {
  overview: LayoutDashboardIcon,
  memory: BrainIcon,
  routines: CalendarClockIcon,
  email: MailIcon,
  calls: PhoneIcon,
  files: FolderIcon,
  health: HeartPulseIcon,
  settings: SettingsIcon,
};

const SEGMENT_ICONS: Record<BotStageSegment, LucideIcon> = {
  computer: MonitorIcon,
  activity: ActivityIcon,
  library: LibraryBigIcon,
};

export function useBotSectionLabels(): Record<BotPageSection, string> {
  const gt = useGT();
  return {
    overview: gt({ context: "bot page section" })`Overview`,
    memory: gt({ context: "bot page section" })`Memory`,
    routines: gt({ context: "bot page section" })`Routines`,
    email: gt({ context: "bot page section" })`Email`,
    calls: gt({ context: "bot page section" })`Calls`,
    files: gt({ context: "bot page section" })`Files`,
    health: gt({ context: "bot page section" })`Health`,
    settings: gt({ context: "bot page section" })`Settings`,
  };
}

/** Everything about a bot that isn't the conversation: its stage, its sections and the full thread. */
export function BotMoreMenu({
  name,
  meta,
  segments,
  sections,
  activeSection = null,
  canPickModel,
  onSegment,
  onSection,
  onOpenThread,
}: {
  name: string;
  meta: string;
  segments: ReadonlyArray<BotStageSegment>;
  sections: ReadonlyArray<BotPageSection>;
  activeSection?: BotPageSection | null;
  canPickModel: boolean;
  onSegment: (segment: BotStageSegment) => void;
  onSection: (section: BotPageSection) => void;
  /** Opens the bot's chat as a full coding thread. */
  onOpenThread: (() => void) | null;
}) {
  const gt = useGT();
  const labels = useBotSectionLabels();
  const segmentLabels: Record<BotStageSegment, string> = {
    computer: gt({ context: "bot stage segment" })`Computer`,
    activity: gt({ context: "bot stage segment" })`Activity`,
    library: gt({ context: "bot stage segment" })`Library`,
  };
  const item = (section: BotPageSection) => {
    const Icon = BOT_SECTION_ICONS[section];
    const active = activeSection === section;
    return (
      <MenuItem
        key={section}
        aria-current={active ? "page" : undefined}
        onClick={() => onSection(section)}
      >
        <Icon />
        {labels[section]}
        {active ? (
          <CheckIcon className="ms-auto size-3.5 text-muted-foreground" aria-hidden="true" />
        ) : null}
      </MenuItem>
    );
  };
  // Settings and the model close the list, apart from what the bot does and keeps.
  const about = sections.filter((section) => section !== "settings" && section !== "health");
  const upkeep = sections.filter((section) => section === "settings" || section === "health");
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button variant="ghost" size="icon-sm" aria-label={gt`More about this bot`} />
              }
            />
          }
        >
          <EllipsisIcon />
        </TooltipTrigger>
        <TooltipPopup side="bottom">{gt`More`}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="end" data-matter-bot-more="">
        <MenuGroup>
          <MenuGroupLabel>
            <span className="block truncate text-foreground">{name}</span>
            {meta ? <span className="block truncate font-normal">{meta}</span> : null}
          </MenuGroupLabel>
        </MenuGroup>
        <MenuSeparator />
        {/* The stage's segments are header chips; phones fold those chips in here instead. */}
        {segments.map((segment) => {
          const Icon = SEGMENT_ICONS[segment];
          return (
            <MenuItem key={segment} data-matter-bot-more-chip="" onClick={() => onSegment(segment)}>
              <Icon />
              {segmentLabels[segment]}
            </MenuItem>
          );
        })}
        {about.length > 0 ? <MenuSeparator /> : null}
        {about.map(item)}
        {upkeep.length > 0 ? <MenuSeparator /> : null}
        {upkeep.map(item)}
        {canPickModel ? (
          <MenuItem onClick={() => onSection("settings")}>
            <CpuIcon />
            {gt`Model…`}
          </MenuItem>
        ) : null}
        {onOpenThread ? (
          <>
            <MenuSeparator />
            <MenuItem onClick={onOpenThread}>
              <SquareArrowOutUpRightIcon />
              {gt`Open as thread`}
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
