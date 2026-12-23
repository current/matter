import { CloudMachineIcon } from "../components/EnvironmentMachineIcon";
import type { AddonManifest, AddonRuntimeStatusKind } from "@t3tools/contracts";
import {
  BotIcon,
  GlobeIcon,
  MailIcon,
  MessageCircleIcon,
  MessageSquareIcon,
  SendIcon,
  MicIcon,
  PaletteIcon,
  PhoneIcon,
  PuzzleIcon,
} from "lucide-react";
import { msg } from "gt-react";
import type { ComponentType } from "react";

/** Translated copy and icons for add-ons; the manifest's English is the fallback. */
interface AddonPresentation {
  readonly title: string;
  readonly description: string;
  readonly Icon: ComponentType<{ className?: string }>;
  /** Shown beside the name, in place of the manifest's Experimental. */
  readonly tag?: string;
  /** Status wording specific to this add-on, over the generic labels. */
  readonly statusLabels?: Readonly<Partial<Record<AddonRuntimeStatusKind, string>>>;
}

const ADDON_PRESENTATION: Readonly<Record<string, AddonPresentation>> = {
  "grok-bot": {
    title: msg("Grok Bot"),
    description: msg("Talk to your existing Grok Bot teammates from the Matter sidebar."),
    Icon: BotIcon,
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
    Icon: BotIcon,
  },
  "matter-email": {
    title: msg("Bot Email"),
    description: msg(
      "Give Matter Bots their own AgentMail inbox: mail arrives in the bot's chat, and nothing is sent without your approval.",
    ),
    Icon: MailIcon,
    statusLabels: { connected: msg("On") },
  },
  "matter-slack": {
    title: msg("Bot Slack"),
    description: msg(
      "Talk to Matter Bots from Slack: mention the Slack app in a channel or DM it, and the bot answers in the thread or the DM.",
    ),
    Icon: MessageSquareIcon,
    statusLabels: { connected: msg("On") },
  },
  "matter-telegram": {
    title: msg("Bot Telegram"),
    description: msg(
      "Talk to Matter Bots from Telegram: on this machine, open one of its bots in Crew → Settings → Telegram, connect its token, and choose the senders it may answer.",
    ),
    Icon: SendIcon,
    statusLabels: { connected: msg("On") },
  },
  "matter-discord": {
    title: msg("Bot Discord"),
    description: msg(
      "Talk to Matter Bots from Discord: on this machine, open one of its bots in Crew → Settings → Discord, connect its token, and choose the senders it may answer.",
    ),
    Icon: MessageCircleIcon,
    statusLabels: { connected: msg("On") },
  },
  "devin-bot": {
    title: msg("Devin Bot"),
    description: msg("Talk to your Devin Bots and answer what they need from the Matter sidebar."),
    Icon: BotIcon,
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
    Icon: MicIcon,
  },
  "claude-cloud": {
    title: msg("Claude Cloud"),
    description: msg(
      "Offload heavy work to Claude Cloud VMs on your Claude subscription, send follow-ups, and pull sessions back into local worktree threads.",
    ),
    Icon: CloudMachineIcon,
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
    Icon: GlobeIcon,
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
    Icon: PaletteIcon,
  },
  "matter-phone": {
    title: msg("Phone Calls"),
    description: msg(
      "Agents call businesses for you: menus, hold music and the conversation. Each call asks you first.",
    ),
    Icon: PhoneIcon,
    statusLabels: { connecting: msg("Checking") },
  },
};

export function addonPresentation(manifest: AddonManifest): AddonPresentation {
  return (
    ADDON_PRESENTATION[manifest.id] ?? {
      title: manifest.displayName,
      description: manifest.description,
      Icon: PuzzleIcon,
    }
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
