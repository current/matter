import type { AddonManifest } from "@t3tools/contracts/matterAddons";
import { addonCopy, type AddonCopy } from "@t3tools/client-runtime/matter/addon-catalog";
import {
  BotIcon,
  GlobeIcon,
  MailIcon,
  MessageCircleIcon,
  MessageSquareIcon,
  MicIcon,
  PaletteIcon,
  PhoneIcon,
  PuzzleIcon,
  SendIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import { CloudMachineIcon } from "../components/EnvironmentMachineIcon";

interface AddonPresentation extends AddonCopy {
  readonly Icon: ComponentType<{ className?: string }>;
}

const ADDON_ICONS: Readonly<Record<string, AddonPresentation["Icon"]>> = {
  "grok-bot": BotIcon,
  "matter-bots": BotIcon,
  "matter-email": MailIcon,
  "matter-slack": MessageSquareIcon,
  "matter-telegram": SendIcon,
  "matter-discord": MessageCircleIcon,
  "devin-bot": BotIcon,
  "voice-assistant": MicIcon,
  "claude-cloud": CloudMachineIcon,
  aside: GlobeIcon,
  "matter-design": PaletteIcon,
  "matter-phone": PhoneIcon,
};

export function addonPresentation(manifest: AddonManifest): AddonPresentation {
  return { ...addonCopy(manifest), Icon: ADDON_ICONS[manifest.id] ?? PuzzleIcon };
}
