import { msg, type Msg } from "gt-react-native";

import { MatterTile } from "../ui/tokens";
import type { MRowIcon } from "../ui/MList";
import type { MatterSettingsStackParamList } from "./MatterSettingsTab";

/** Pages that open without params, which a row or a search result can lead to. */
export type SettingsPageRoute = {
  [Name in keyof MatterSettingsStackParamList]: MatterSettingsStackParamList[Name] extends undefined
    ? Name
    : never;
}[keyof MatterSettingsStackParamList];

export interface SettingsPage {
  readonly route: SettingsPageRoute;
  /** The Mac's name for the page, in iOS's title case. */
  readonly label: string | Msg;
  readonly icon: MRowIcon;
  /** The page whose row opens this one, as on the Mac; none for the seven sections. */
  readonly parent?: SettingsPageRoute;
  /** The classic page whose search words also find this one. */
  readonly classicId?: string;
  readonly terms?: readonly (string | Msg)[];
}

/**
 * Settings as the Mac orders it (matterSettingsSections.ts): seven sections, and every other page
 * behind a row in one of them. A page the phone alone has sits where the Mac keeps its nearest
 * relative. A new page needs an entry here and a row on its parent.
 */
export const SETTINGS_PAGES: readonly SettingsPage[] = [
  {
    route: "General",
    label: msg("General"),
    icon: { glyph: "general", tile: MatterTile.gray },
  },
  {
    route: "Appearance",
    label: msg("Appearance"),
    icon: { glyph: "appearance", tile: MatterTile.violet },
    terms: [
      msg({ context: "settings search keyword" })`dark mode`,
      msg({ context: "settings search keyword" })`light mode`,
      msg({ context: "settings search keyword" })`font size`,
      msg({ context: "settings search keyword" })`text size`,
    ],
  },
  {
    route: "Providers",
    label: msg("Agents and Accounts"),
    icon: { glyph: "agents", tile: MatterTile.violet },
    classicId: "SettingsProviderAccounts",
    terms: [msg("Providers")],
  },
  {
    route: "ChatBehavior",
    label: msg("Chat"),
    icon: { glyph: "messages", tile: MatterTile.green },
    terms: [
      msg({ context: "settings search keyword" })`follow-ups`,
      msg({ context: "settings search keyword" })`queue`,
      msg({ context: "settings search keyword" })`steer`,
      msg({ context: "settings search keyword" })`hide tool calls`,
      msg({ context: "settings search keyword" })`work log`,
      msg({ context: "settings search keyword" })`return key`,
      msg({ context: "settings search keyword" })`send message`,
      msg({ context: "settings search keyword" })`new line`,
      msg({ context: "settings search keyword" })`hardware keyboard`,
    ],
  },
  {
    route: "Addons",
    label: msg("Bots and Add-ons"),
    icon: { glyph: "addons", tile: MatterTile.amber },
    terms: [
      "Matter Bots",
      "Bot Email",
      "Bot Slack",
      "Bot Telegram",
      "Bot Discord",
      "Claude Cloud",
      "Matter Design",
    ],
  },
  {
    route: "Machines",
    label: msg("Machines"),
    icon: { glyph: "server", tile: MatterTile.blue },
    classicId: "SettingsEnvironments",
  },
  {
    route: "Advanced",
    label: msg("Advanced"),
    icon: { glyph: "general", tile: MatterTile.gray },
  },

  {
    route: "About",
    label: msg("About"),
    icon: { glyph: "info" },
    parent: "General",
    terms: [
      msg({ context: "settings search keyword" })`version`,
      msg({ context: "settings search keyword" })`legal`,
      msg({ context: "settings search keyword" })`privacy`,
      msg({ context: "settings search keyword" })`terms`,
      msg({ context: "settings search keyword" })`open source licenses`,
    ],
  },
  {
    route: "Notifications",
    label: msg("Notifications"),
    icon: { glyph: "notifications" },
    parent: "General",
    classicId: "SettingsNotifications",
  },
  {
    route: "Voice",
    label: msg("Voice & Dictation"),
    icon: { glyph: "microphone" },
    parent: "General",
    classicId: "SettingsVoice",
  },
  {
    route: "Language",
    label: msg("Language"),
    icon: { name: "globe" },
    parent: "General",
    classicId: "SettingsOrganization",
  },

  {
    route: "Theme",
    label: msg("Theme"),
    icon: { glyph: "appearance" },
    parent: "Appearance",
    terms: [msg({ context: "settings search keyword" })`colors`],
  },
  {
    route: "InterfaceFont",
    label: msg("Interface Font"),
    icon: { name: "textformat" },
    parent: "Appearance",
  },
  {
    route: "AppIcon",
    label: msg("App Icon"),
    icon: { name: "app" },
    parent: "Appearance",
  },
  {
    route: "Sidebar",
    label: msg("Sidebar"),
    icon: { name: "sidebar.left" },
    parent: "Appearance",
    terms: [
      msg({ context: "settings search keyword" })`navigation`,
      msg({ context: "settings search keyword" })`tabs`,
      msg({ context: "settings search keyword" })`project grouping`,
      msg({ context: "settings search keyword" })`group projects`,
      msg("Swipe actions"),
    ],
  },
  {
    route: "AppearanceAdvanced",
    label: msg("Advanced"),
    icon: { glyph: "general" },
    parent: "Appearance",
    terms: [
      msg({ context: "settings search keyword" })`code`,
      msg({ context: "settings search keyword" })`diffs`,
      msg({ context: "settings search keyword" })`word break`,
      msg({ context: "settings search keyword" })`math`,
    ],
  },

  {
    route: "UsageLimits",
    label: msg("Usage Limits"),
    icon: { glyph: "usageLimits" },
    parent: "Providers",
    terms: [
      msg({ context: "settings search keyword" })`usage limits`,
      msg({ context: "settings search keyword" })`auto-resume`,
      msg({ context: "settings search keyword" })`show usage consumed`,
      msg({ context: "settings search keyword" })`usage bars`,
      msg({ context: "settings search keyword" })`quota`,
    ],
  },
  {
    route: "Usage",
    label: msg("Usage"),
    icon: { glyph: "usage" },
    parent: "Providers",
  },

  {
    route: "Threads",
    label: msg("New Chats & Auto-Settle"),
    icon: { glyph: "chat" },
    parent: "ChatBehavior",
    classicId: "SettingsThreads",
  },
  {
    route: "Delegation",
    label: msg("Multi-Provider Delegation"),
    icon: { glyph: "subagent" },
    parent: "Threads",
    terms: [msg({ context: "settings search keyword" })`subagents`],
  },
  {
    route: "Hidden",
    // Upstream's word; the build reads it as Hidden.
    label: msg({ context: "page title, hidden chats" })`Archived`,
    icon: { glyph: "hide" },
    parent: "Threads",
  },

  {
    route: "ScheduledTasks",
    label: msg("Scheduled Tasks"),
    icon: { glyph: "automations" },
    parent: "Addons",
    classicId: "SettingsScheduledTasks",
  },

  {
    route: "Browser",
    label: msg("Browser"),
    icon: { glyph: "web" },
    parent: "Machines",
    terms: [
      msg({ context: "settings search keyword" })`preview browser`,
      msg({ context: "settings search keyword" })`browser access`,
    ],
  },

  {
    route: "Projects",
    label: msg("Projects"),
    icon: { glyph: "project" },
    parent: "Advanced",
    classicId: "SettingsProjectOverview",
  },
  {
    route: "Worktrees",
    label: msg("Worktrees"),
    icon: { glyph: "worktree" },
    parent: "Advanced",
    classicId: "SettingsWorktrees",
  },
  {
    route: "SourceControl",
    label: msg("Source Control & Issues"),
    icon: { glyph: "branch" },
    parent: "Advanced",
    classicId: "SettingsEnvironmentSourceControl",
  },
  {
    route: "Maintenance",
    label: msg("Maintenance"),
    icon: { glyph: "tool" },
    parent: "Advanced",
    classicId: "SettingsEnvironmentMaintenance",
  },
  {
    route: "Labs",
    label: msg("Labs"),
    icon: { glyph: "labs" },
    parent: "Advanced",
    terms: [
      msg({ context: "settings search keyword" })`beta`,
      msg({ context: "settings search keyword" })`background compaction`,
      msg({ context: "settings search keyword" })`orchestrate`,
      msg({ context: "settings search keyword" })`fast worktree checkout`,
      msg({ context: "settings search keyword" })`zen mode`,
      msg({ context: "settings search keyword" })`glass bar`,
    ],
  },
  {
    route: "Storage",
    label: msg("Storage"),
    icon: { glyph: "storage" },
    parent: "Maintenance",
    terms: [
      msg({ context: "settings search keyword" })`client storage`,
      msg({ context: "settings search keyword" })`cache`,
    ],
  },
  {
    route: "Diagnostics",
    label: msg("Diagnostics"),
    icon: { glyph: "tool" },
    parent: "Maintenance",
  },
];

const BY_ROUTE = new Map(SETTINGS_PAGES.map((page) => [page.route, page]));

export function settingsPage(route: SettingsPageRoute): SettingsPage {
  const page = BY_ROUTE.get(route);
  if (page === undefined) throw new Error(`No Settings page ${route}`);
  return page;
}

/** The pages above one, outermost first, as a search result names its place. */
export function settingsPageTrail(page: SettingsPage): readonly SettingsPage[] {
  if (page.parent === undefined) return [];
  const parent = settingsPage(page.parent);
  return [...settingsPageTrail(parent), parent];
}
