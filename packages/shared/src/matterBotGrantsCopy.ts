import type { AddonId, AddonListResponse, MatterBotGrants } from "@t3tools/contracts";
import { msg, type Msg } from "gt-i18n";

export const matterBotGrants: ReadonlyArray<{
  key: keyof MatterBotGrants;
  title: string | Msg;
  description: string | Msg;
  /** Required before the user can turn this on. Revoking access always remains available. */
  addon?: AddonId;
}> = [
  {
    key: "delegate",
    title: msg({ context: "bot permission" })`Delegate work`,
    description: msg`Start subagents and delegated tasks on other accounts.`,
  },
  {
    key: "messageBots",
    title: msg({ context: "bot permission" })`Message other bots`,
    description: msg`Send messages to the other bots on this computer.`,
  },
  {
    key: "browser",
    title: msg({ context: "bot permission" })`Use the browser`,
    description: msg`Open and control tabs in a private browser on the bot’s machine.`,
  },
  {
    key: "desktopApps",
    title: msg({ context: "bot permission" })`Use desktop apps`,
    description: msg`Open offline apps and work in this bot’s Documents folder. Requires browser access.`,
  },
  {
    key: "createBots",
    title: msg({ context: "bot permission" })`Hatch teammates`,
    description: msg`Propose new bots. You approve each one before it exists.`,
  },
  {
    key: "email",
    addon: "matter-email",
    title: msg({ context: "bot permission" })`Use email`,
    description: msg`Read its inbox and draft mail. You approve every email before it is sent.`,
  },
  {
    key: "phoneCalls",
    title: msg({ context: "bot permission" })`Place phone calls`,
    description: msg`Call businesses for you. You approve each call before it dials.`,
    addon: "matter-phone",
  },
  {
    key: "slack",
    title: msg({ context: "bot permission" })`Post in Slack`,
    description: msg`Post in Slack on its own. You approve every message first. Replies to Slack messages need no approval.`,
    addon: "matter-slack",
  },
  {
    key: "telegram",
    title: msg({ context: "bot permission" })`Post in Telegram`,
    description: msg`Post in Telegram on its own. You approve every message first. Replies to Telegram messages need no approval.`,
    addon: "matter-telegram",
  },
  {
    key: "discord",
    title: msg({ context: "bot permission" })`Post in Discord`,
    description: msg`Post in Discord on its own. You approve every message first. Replies to Discord messages need no approval.`,
    addon: "matter-discord",
  },
];

/** An unavailable capability stays visible until revoked, including when the host has changed. */
export function visibleBotGrants(
  grants: MatterBotGrants,
  addons: AddonListResponse | null,
  desktopApps: boolean,
) {
  return matterBotGrants.filter(({ key, addon }) => {
    if (grants[key]) return true;
    if (key === "desktopApps") return desktopApps;
    return (
      !addon || addons?.addons.some((item) => item.manifest.id === addon && item.state.enabled)
    );
  });
}
