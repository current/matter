import { useGT } from "gt-react";
import {
  ActivityIcon,
  BlocksIcon,
  BrainIcon,
  CalendarClockIcon,
  CheckIcon,
  EllipsisIcon,
  FileOutputIcon,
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

/** Decluttered top-level Bot Options sections; Overview, Health, Files, Email and Calls stay reachable via URL or Settings/Library. */
export const BOT_MENU_SECTIONS: readonly BotPageSection[] = ["settings", "memory", "routines"];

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

export interface BotOptionsMenuProps {
  readonly name: string;
  readonly meta: string;
  readonly segments: ReadonlyArray<BotStageSegment>;
  readonly sections: ReadonlyArray<BotPageSection>;
  readonly activeSection?: BotPageSection | null;
  readonly onSegment: (segment: BotStageSegment) => void;
  readonly onSection: (section: BotPageSection) => void;
  /** Opens the unified Integrations modal over the bot chat. */
  readonly onOpenIntegrations?: (() => void) | null;
  /** Exports the bot's chat transcript as Markdown. */
  readonly onExportChat?: (() => void) | null;
  /** Opens the bot's chat as a full coding thread. */
  readonly onOpenThread: (() => void) | null;
}

/** Shared Bot Options menu content used by both the centered floating title pill and the `…` trigger. */
export function BotOptionsMenuPopup({
  name,
  meta,
  segments,
  sections,
  activeSection = null,
  onSegment,
  onSection,
  onOpenIntegrations = null,
  onExportChat = null,
  onOpenThread,
  align = "end",
  showAllSegments = false,
}: BotOptionsMenuProps & {
  readonly align?: "start" | "center" | "end";
  /** The centered title pill always lists Computer, Activity, and Library on every viewport. */
  readonly showAllSegments?: boolean;
}) {
  const gt = useGT();
  const labels = useBotSectionLabels();
  const segmentLabels: Record<BotStageSegment, string> = {
    computer: gt({ context: "bot stage segment" })`Computer`,
    activity: gt({ context: "bot stage segment" })`Activity`,
    library: gt({ context: "bot stage segment" })`Library`,
  };
  // The header or the panel's tabs show these beside the … menu on wide screens.
  const chip = showAllSegments ? undefined : "";
  const item = (section: BotPageSection) => {
    const Icon = BOT_SECTION_ICONS[section];
    const active = activeSection === section;
    return (
      <MenuItem
        key={section}
        aria-current={active ? "page" : undefined}
        data-matter-bot-more-chip={section === "settings" ? chip : undefined}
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
  const integrationsItem = onOpenIntegrations ? (
    <MenuItem key="integrations" onClick={onOpenIntegrations}>
      <BlocksIcon />
      {gt({ context: "bot options menu item, opens app integrations modal" })`Integrations`}
    </MenuItem>
  ) : null;
  const hasSettings = sections.includes("settings");
  return (
    <MenuPopup align={align} data-matter-bot-more="">
      <MenuGroup>
        <MenuGroupLabel>
          <span className="block truncate text-foreground">{name}</span>
          {meta ? <span className="block truncate font-normal">{meta}</span> : null}
        </MenuGroupLabel>
      </MenuGroup>
      {sections.length > 0 || integrationsItem ? <MenuSeparator /> : null}
      {sections.map((section) =>
        section === "settings" ? [item(section), integrationsItem] : item(section),
      )}
      {!hasSettings ? integrationsItem : null}
      {segments.length > 0 ? <MenuSeparator data-matter-bot-more-chip={chip} /> : null}
      {segments.map((segment) => {
        const Icon = SEGMENT_ICONS[segment];
        return (
          <MenuItem
            key={segment}
            data-matter-bot-more-chip={chip}
            onClick={() => onSegment(segment)}
          >
            <Icon />
            {segmentLabels[segment]}
          </MenuItem>
        );
      })}
      {onOpenThread || onExportChat ? (
        <>
          <MenuSeparator />
          {onOpenThread ? (
            <MenuItem onClick={onOpenThread}>
              <SquareArrowOutUpRightIcon />
              {gt`Open as full thread`}
            </MenuItem>
          ) : null}
          {onExportChat ? (
            <MenuItem onClick={onExportChat}>
              <FileOutputIcon />
              {gt`Export chat`}
            </MenuItem>
          ) : null}
        </>
      ) : null}
    </MenuPopup>
  );
}

/** Everything about a bot that isn't the conversation: its options, its stage and its transcript. */
export function BotMoreMenu(props: BotOptionsMenuProps) {
  const gt = useGT();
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
      <BotOptionsMenuPopup {...props} align="end" />
    </Menu>
  );
}
