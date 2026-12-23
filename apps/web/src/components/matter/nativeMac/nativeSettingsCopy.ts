import {
  BellIcon,
  PanelLeftIcon,
  ShieldQuestionIcon,
  BotIcon,
  CalendarClockIcon,
  EyeOffIcon,
  FileDiffIcon,
  FlaskConicalIcon,
  FolderTreeIcon,
  GaugeIcon,
  GitBranchIcon,
  GlobeIcon,
  InfoIcon,
  KeyboardIcon,
  KeyRoundIcon,
  MessageSquareTextIcon,
  MessagesSquareIcon,
  MicIcon,
  PaletteIcon,
  PanelsTopLeftIcon,
  PuzzleIcon,
  ScanIcon,
  PlugIcon,
  ServerIcon,
  Settings2Icon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  SmartphoneIcon,
  WrenchIcon,
} from "lucide-react";
import { msg } from "gt-react";
import type { ComponentType } from "react";

import type { SettingsPath } from "../../settings/settingsSearch";

export const NATIVE_SECTION_ICONS: Readonly<
  Record<SettingsPath, ComponentType<{ className?: string }>>
> = {
  "/settings/notifications": BellIcon,
  "/settings/sidebar": PanelLeftIcon,
  "/settings/confirmations": ShieldQuestionIcon,
  "/settings/general": Settings2Icon,
  "/settings/diagnostics": WrenchIcon,
  "/settings/voice": MicIcon,
  "/settings/addons": PuzzleIcon,
  "/settings/appearance": PaletteIcon,
  "/settings/chat": MessageSquareTextIcon,
  "/settings/diffs": FileDiffIcon,
  "/settings/projects": PanelsTopLeftIcon,
  "/settings/keybindings": KeyboardIcon,
  "/settings/snap-shot": ScanIcon,
  "/settings/providers": BotIcon,
  "/settings/threads": MessagesSquareIcon,
  "/settings/browser": GlobeIcon,
  "/settings/devices": SmartphoneIcon,
  "/settings/scheduled-tasks": CalendarClockIcon,
  "/settings/source-control": GitBranchIcon,
  "/settings/worktrees": FolderTreeIcon,
  "/settings/connections": ServerIcon,
  "/settings/access": ShieldCheckIcon,
  "/settings/secrets": KeyRoundIcon,
  "/settings/tools": PlugIcon,
  "/settings/maintenance": WrenchIcon,
  "/settings/labs": FlaskConicalIcon,
  "/settings/about": InfoIcon,
  "/settings/archived": EyeOffIcon,
  "/settings/advanced": SlidersHorizontalIcon,
  "/settings/usage-limits": GaugeIcon,
};

/** Drill-in pages that are not sections of their own (Diagnostics is one), titled like one. */
export const NATIVE_DETAIL_PAGE_COPY: Readonly<
  Record<string, { readonly title: string; readonly subtitle: string }>
> = {
  "/settings/open-source-licenses": {
    title: msg("Open source licenses"),
    subtitle: msg("Notices for dependencies, assets, and optional tools used by Matter."),
  },
};

/** One line under each page title, saying what the page is for. */
export const NATIVE_SECTION_SUBTITLES: Readonly<Record<SettingsPath, string>> = {
  "/settings/notifications": msg("Notifications"),
  "/settings/sidebar": msg("Sidebar"),
  "/settings/confirmations": msg("Confirmations"),
  "/settings/general": msg("Display"),
  "/settings/diagnostics": msg("Logs, traces, and health checks for this environment."),
  "/settings/voice": msg("Dictation, spoken replies, and Voice Mode."),
  "/settings/addons": msg("Optional features you can turn on and off."),
  "/settings/appearance": msg("Theme, window material, type, and the shape of the chat."),
  "/settings/chat": msg("How messages, follow-ups, and replies behave."),
  "/settings/diffs": msg("How changes and pull requests are shown and created."),
  "/settings/projects": msg("Folders, scripts, and defaults for each project."),
  "/settings/keybindings": msg("Every shortcut, and the keys bound to it."),
  "/settings/snap-shot": msg("Capture windows and regions straight into a chat."),
  "/settings/providers": msg("The agents you sign in to, their models, and their limits."),
  "/settings/threads": msg("How threads start, run, and get settled."),
  "/settings/browser": msg("The built-in browser that agents and previews use."),
  "/settings/devices": msg("Simulators, emulators, and the hosts that run them."),
  "/settings/scheduled-tasks": msg("Prompts that run on their own, on a schedule."),
  "/settings/source-control": msg("Git hosts, accounts, and issue trackers."),
  "/settings/worktrees": msg("Where worktrees live and how they are set up."),
  "/settings/connections": msg("The machines this app can reach."),
  "/settings/access": msg("Who can reach this machine, and how."),
  "/settings/secrets": msg("Keys and tokens that agents can use."),
  "/settings/tools": msg("MCP servers that agents reach through this app."),
  "/settings/maintenance": msg("Storage, cleanup, and diagnostics."),
  "/settings/labs": msg("Experiments that may change or go away."),
  "/settings/about": msg("Version, updates, and licenses."),
  "/settings/archived": msg("Threads you put away, and how to bring them back."),
  "/settings/advanced": msg("Projects, code hosts, maintenance and experiments."),
  "/settings/usage-limits": msg("What happens when an account runs out, and which meters show."),
};
