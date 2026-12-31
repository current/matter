import {
  MATTER_HELD_BACK_ADDON_IDS,
  type AddonCategory,
  type AddonEntry,
  type AddonManifest,
  type AddonRuntimeStatusKind,
} from "@t3tools/contracts/matterAddons";
import { msg } from "gt-i18n";

/** Translated copy for an add-on; the manifest's English is the fallback. */
export interface AddonCopy {
  readonly title: string;
  readonly description: string;
  /** Shown beside the name, in place of the manifest's Experimental. */
  readonly tag?: string;
  /** Status wording specific to this add-on, over the generic labels. */
  readonly statusLabels?: Readonly<Partial<Record<AddonRuntimeStatusKind, string>>>;
}

const ADDON_COPY: Readonly<Record<string, AddonCopy>> = {
  "grok-bot": {
    title: msg("Grok Bot"),
    description: msg("Talk to your existing Grok Bot teammates from the Matter sidebar."),
    statusLabels: {
      connected: msg("Connected"),
      enabled_unconfigured: msg("Needs debug port"),
      app_unavailable: msg("Grok Bot app not installed"),
    },
  },
  "matter-bots": {
    title: msg("Matter Bots"),
    description: msg(
      "Run persistent teammates on this environment with their own memory and automations.",
    ),
  },
  "matter-email": {
    title: msg("Bot Email"),
    description: msg(
      "Give Matter Bots their own AgentMail inbox: mail arrives in the bot's chat, and nothing is sent without your approval.",
    ),
    statusLabels: { connected: msg("On") },
  },
  "matter-slack": {
    title: msg("Bot Slack"),
    description: msg(
      "Talk to Matter Bots from Slack: mention the Slack app in a channel or DM it, and the bot answers in the thread or the DM.",
    ),
    statusLabels: { connected: msg("On") },
  },
  "matter-telegram": {
    title: msg("Bot Telegram"),
    description: msg(
      "Talk to Matter Bots from Telegram: on this machine, open one of its bots, then Settings → Telegram, connect its token, and choose the senders it may answer.",
    ),
    statusLabels: { connected: msg("On") },
  },
  "matter-discord": {
    title: msg("Bot Discord"),
    description: msg(
      "Talk to Matter Bots from Discord: on this machine, open one of its bots, then Settings → Discord, connect its token, and choose the senders it may answer.",
    ),
    statusLabels: { connected: msg("On") },
  },
  "devin-bot": {
    title: msg("Devin Bot"),
    description: msg("Talk to your Devin Bots and answer what they need from the Matter sidebar."),
    statusLabels: {
      connected: msg("Connected"),
      enabled_unconfigured: msg("Needs debug port"),
      app_unavailable: msg("Devin app not installed"),
    },
  },
  "voice-assistant": {
    title: msg("Voice Assistant"),
    description: msg(
      "A hands-free assistant that can summarize threads, report progress and steer your agents.",
    ),
  },
  "claude-cloud": {
    title: msg("Claude Cloud"),
    description: msg(
      "Run chats and subagents on Claude Cloud's machines with your Claude subscription. They work like any other chat.",
    ),
    statusLabels: {
      connecting: msg("Checking"),
      enabled_unconfigured: msg("Check accounts"),
      auth_required: msg("Needs a claude.ai login"),
    },
  },
  aside: {
    title: msg("Aside"),
    description: msg(
      "Your Aside browser chats in Matter: read them live, start new ones and send follow-ups from any device.",
    ),
    statusLabels: {
      connecting: msg("Checking"),
    },
  },
  "matter-design": {
    title: msg("Matter Design"),
    description: msg(
      "A design canvas beside your chats: agents draw layouts you can edit, comment on and export. Works best in the Mac app.",
    ),
    tag: msg("Beta"),
  },
  "matter-phone": {
    title: msg("Phone Calls"),
    description: msg(
      "Agents call businesses for you: menus, hold music and the conversation. Each call asks you first.",
    ),
    statusLabels: { connecting: msg("Checking") },
  },
};

export function addonCopy(manifest: AddonManifest): AddonCopy {
  return (
    ADDON_COPY[manifest.id] ?? { title: manifest.displayName, description: manifest.description }
  );
}

export const ADDON_STATUS_LABELS: Readonly<Record<AddonRuntimeStatusKind, string>> = {
  disabled: msg("Off"),
  enabled_unconfigured: msg("Needs setup"),
  app_unavailable: msg("App not running"),
  connecting: msg("Connecting"),
  connected: msg("Ready"),
  disconnected: msg("Disconnected"),
  auth_required: msg("Sign-in required"),
  incompatible_version: msg("Update required"),
  error: msg("Error"),
};

export function addonStatusLabel(manifest: AddonManifest, kind: AddonRuntimeStatusKind): string {
  return addonCopy(manifest).statusLabels?.[kind] ?? ADDON_STATUS_LABELS[kind];
}

/**
 * The add-ons Settings lists. A held-back one shows only while it is on, once someone has used it
 * (so turning it off is never final), or when Labs asks for all of them.
 */
export function offeredAddonEntries(
  {
    entries,
    source,
  }: { readonly entries: ReadonlyArray<AddonEntry>; readonly source: "local" | "server" },
  showHeldBack: boolean,
): ReadonlyArray<AddonEntry> {
  return entries.filter(
    ({ manifest, state: addon }) =>
      showHeldBack ||
      addon.enabled ||
      !MATTER_HELD_BACK_ADDON_IDS.includes(manifest.id) ||
      // Until the server answers, a client's cache can't tell a choice from a default.
      (source === "server" && addon.enablementSource !== "default"),
  );
}

const GROUP_TITLES = { bots: msg("Bots"), cloud: msg("Cloud"), tools: msg("Tools") };

// Exhaustive, so a new category fails to compile instead of hiding its add-ons.
const GROUP_OF_CATEGORY: Record<AddonCategory, keyof typeof GROUP_TITLES> = {
  bots: "bots",
  cloud: "cloud",
  assistant: "tools",
  design: "tools",
};

/** Offered add-ons as Settings groups them: Bots, Cloud, then Tools, leaving out empty groups. */
export function addonGroups(offered: ReadonlyArray<AddonEntry>) {
  return Object.entries(GROUP_TITLES)
    .map(([id, title]) => ({
      id,
      title,
      entries: offered.filter((entry) => GROUP_OF_CATEGORY[entry.manifest.category] === id),
    }))
    .filter((group) => group.entries.length > 0);
}
